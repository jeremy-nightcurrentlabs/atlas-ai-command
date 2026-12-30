"""Isolated RTX output-LoRA trainer. Only consumes local teacher-forced features."""
import base64
import ctypes
import hashlib
import json
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from train import Matrix, WIDTH, VOCAB, RANK, encode, reload_adapter, emit, np


def load_head(model, offset):
    # Atlas verified the base SHA-256, tensor dimensions and Q8_0 directory.
    dtype = np.dtype([('scale', '<f2'), ('bits', 'i1', (32,))])
    # Keep the Q8_0 weights file-backed. Expanding the whole head to FP32
    # would hold another 1.89 GiB throughout feature extraction and grading.
    return np.memmap(model, dtype=dtype, mode='r', offset=offset, shape=(VOCAB, WIDTH // 32))


def unpack(rows):
    labels, data, lengths = [], [], []
    for row in rows:
        y = row['labels']
        x = np.frombuffer(base64.b64decode(row['x'], validate=True), '<f4').reshape(len(y), WIDTH)
        if not len(y) or not np.isfinite(x).all() or min(y) < 0 or max(y) >= VOCAB:
            raise ValueError('Invalid teacher features')
        labels.extend(y)
        lengths.append(len(y))
        data.append(x)
    return np.concatenate(data), np.asarray(labels), lengths


def project(mm, head, x, active, tile=4096, chunk=1024):
    # Expand one Q8_0 tile at a time in host RAM. Reuse it across batches.
    # Largest CUDA upload: 4096 x 2048 floats (32 MiB). The active logits
    # stay separate; combine the other tiles by a stable streaming log-sum-exp.
    out = np.empty((len(x), len(active)+1), 'f')
    out[:, -1] = -np.inf
    outside_max = np.full(len(x), -np.inf, 'f')
    for j in range(0, len(head), tile):
        part = head[j:j+tile]
        if part.dtype.fields:
            weights = np.multiply(part['bits'], part['scale'][..., None],
                                  dtype='f').reshape(len(part), -1)
        else:
            weights = part  # Dense reference fixtures.
        lo, hi = np.searchsorted(active, [j, j+len(part)])
        columns = active[lo:hi] - j
        for i in range(0, len(x), chunk):
            h = x[i:i+chunk]
            ix = slice(i, i+len(h))
            z = mm.mul(weights, h.T).T
            out[ix, lo:hi] = z[:, columns]
            if len(columns) == len(part):
                continue
            z[:, columns] = -np.inf
            top = z.max(axis=1)
            outside_max[ix] = np.maximum(outside_max[ix], top)
            z -= top[:, None]
            np.exp(z, out=z)
            out[ix, -1] = np.logaddexp(out[ix, -1], top + np.log(z.sum(axis=1)))
        del weights
    return out, outside_max


def subject_scores(lengths, losses, correct):
    """Weight exercises equally within each subject, including short SQL answers."""
    starts = np.cumsum([0] + lengths[:-1])
    means = np.add.reduceat(losses, starts) / lengths
    exact = np.logical_and.reduceat(correct, starts)
    groups = [slice(i,32,4) for i in range(4)]
    groups.extend(slice(i,i+4) for i in range(32,len(lengths),4))
    return [dict(loss=float(means[g].mean()), exact=int(exact[g].sum())) for g in groups]


def example_weights(lengths):
    # Every exercise receives the same total weight, regardless of how many
    # tokens are needed to express its answer. Keep the average weight at one.
    sizes = np.asarray(lengths, dtype=np.int64)
    if not len(sizes) or np.any(sizes <= 0):
        raise ValueError('Empty exercise')
    return np.repeat(sizes.mean() / sizes, sizes).astype('f')


def contrast_targets(batch):
    """Only training rows can supply an alternative token at a shared prefix."""
    targets = np.full(sum(len(r['labels']) for r in batch), -1, dtype=np.int64)
    offset = 0
    for row in batch:
        for key in ('choice', 'second'):
            pair = row.get(key)
            if pair is None:
                continue
            i, wrong = pair['index'], pair['rejected']
            if (type(i) is not int or not 0 <= i < len(row['labels']) or
                    type(wrong) is not int or not 0 <= wrong < VOCAB or wrong == row['labels'][i]):
                raise ValueError('Invalid repair preference')
            if targets[offset + i] >= 0:
                raise ValueError('Duplicate comparison')
            targets[offset + i] = wrong
        offset += len(row['labels'])
    return targets


def calibrate_pair(logits, good, bad, gap):
    """Replace only the odds within this pair, preserving joint probability."""
    if (type(gap) not in (float, int) or not np.isfinite(gap) or abs(gap) > 80
            or not 0 <= bad < len(logits)-1 or good == bad):
        raise ValueError('Invalid measured repair odds')
    joint = np.logaddexp(logits[good], logits[bad])
    logits[good] = joint - np.logaddexp(0., -gap)
    logits[bad] = joint - np.logaddexp(0., gap)


def decision_weights(lengths, reference_loss):
    """Emphasize uncertain decisions without letting a long file dominate.

    The stock probabilities are constants. A token near 50% receives up to
    six times the relative weight of an obvious token in the same exercise.
    Preserve a floor for hard targets and keep each example's total equal.
    """
    p = np.exp(-reference_loss)
    importance = .2 + 4 * p * (1 - p)
    totals = np.add.reduceat(importance, np.cumsum([0] + lengths[:-1]))
    return (importance * np.repeat(np.mean(lengths) / totals, lengths)).astype('f')


def add_preference_gradient(gradient, logits, positive, negative, weight):
    """Derivative of weight * softplus(wrong - correct) on labelled pairs."""
    rows = np.flatnonzero(negative >= 0)
    good, bad = positive[rows], negative[rows]
    diff = logits[rows, bad] - logits[rows, good]
    amount = (weight if np.isscalar(weight) else weight[rows]) * np.exp(-np.logaddexp(0, -diff))
    gradient[rows, good] -= amount
    gradient[rows, bad] += amount


def validation_average(values, sizes):
    per_example = np.add.reduceat(values, np.cumsum([0] + sizes[:-1])) / sizes
    # Training splits each batch evenly between general and specialist work.
    if len(sizes) > 32:
        return .5 * (per_example[:32].mean() + per_example[32:].mean())
    return per_example.mean()


def guarded_step(base_scores, previous_scores, scores, previous_loss, loss, transfer=False):
    if not loss + 1e-5 < previous_loss:
        return False
    if transfer and len(scores) > 4:
        for group in (slice(0, 4), slice(4, None)):
            if sum(s['loss'] for s in scores[group]) > sum(s['loss'] for s in previous_scores[group]):
                return False
    return all(s['exact'] >= ref['exact'] and s['loss'] <= ref['loss'] + .005
               for baseline in (base_scores, previous_scores)
               for s, ref in zip(scores, baseline))


def round_fit(mm, head, valid, batch, start, dest, seed, rate, balanced=False, contrast=False):
    tx, ty, train_lengths = unpack(batch)
    weights = example_weights(train_lengths) if balanced else None
    vx, vy, lengths = valid
    train = len(tx)
    scale = float(np.median(np.linalg.norm(tx, axis=1)))
    if not (0 < scale < 1e6):
        raise ValueError('Invalid features')
    rng = np.random.default_rng(seed)
    if start:
        a0, b0 = reload_adapter(Path(start))
        a = a0.astype('f') * scale
    else:
        a = rng.normal(0, .05, (RANK, WIDTH)).astype('f')
        b0 = np.zeros((VOCAB, RANK), '<f2')
    negative = contrast_targets(batch) if contrast else np.full(train, -1, dtype=np.int64)
    paired = negative >= 0
    pair_weight = np.repeat([.125 if r.get('second') else .25 for r in batch], train_lengths)
    pair_weight *= train / len(train_lengths)
    trained = np.concatenate([ty, negative[paired]])
    active = np.unique(np.concatenate([trained, vy, np.flatnonzero(np.any(b0 != 0, axis=1))]))
    frozen = ~np.isin(active, trained)
    negative[paired] = np.searchsorted(active, negative[paired])
    b = b0[active].astype('f')
    x = np.concatenate([tx, vx])
    y = np.searchsorted(active, np.concatenate([ty, vy]))
    base, outside_max = project(mm, head, x, active)
    calibrated = 0
    if contrast:
        # Use engine measurements only on the matching one-token review
        # plus end marker. Never calibrate validation rows or exam scores.
        for i, row in zip(np.cumsum([0] + train_lengths[:-1]), batch):
            if 'baselineGap' in row:
                if len(row['labels']) != 2 or not paired[i]:
                    raise ValueError('Expected single-decision review')
                calibrate_pair(base[i], y[i], negative[i], row['baselineGap'])
                calibrated += 1
    x /= scale
    if balanced:
        origin_a, origin_b = a.copy(), b.copy()
    moments = [(np.zeros_like(t), np.zeros_like(t)) for t in (a, b)]
    step = 0

    def loss(ix, update=False, stock=False, hits=None):
        nonlocal step
        h = x[ix]
        z = base[ix].copy()
        if not stock:
            hidden = mm.mul(h, a.T)
            z[:, :-1] += mm.mul(hidden, b.T)
        if hits is not None:
            # The collapsed log-sum-exp column is for probability only. Compare
            # the target to the actual best frozen logit for greedy decoding.
            hits.append((z[:, :-1].argmax(axis=1) == y[ix]) &
                        (z[np.arange(len(ix)), y[ix]] > outside_max[ix]))
        z -= z.max(axis=1, keepdims=True)
        p = np.exp(z)
        total = p.sum(axis=1)
        target = (np.arange(len(ix)), y[ix])
        value = np.log(total) - z[target]
        if update:
            step += 1
            p /= total[:, None]
            if balanced:
                # A small KL(stock || adapter) penalty limits drift on the
                # current inputs. Frozen tokens share one log-sum-exp bucket.
                reference = base[ix].copy()
                reference -= reference.max(axis=1, keepdims=True)
                np.exp(reference, out=reference)
                reference /= reference.sum(axis=1, keepdims=True)
                p += .1 * (p - reference)
            p[target] -= 1
            if balanced:
                p *= weights[ix, None]
                if contrast:
                    add_preference_gradient(p, z, y[ix], negative[ix], pair_weight[ix])
            g = p[:, :-1] / len(ix)
            da = mm.mul(mm.mul(g, b).T, h)
            db = mm.mul(g.T, hidden)
            db[frozen] = 0
            for t, d, (m, v) in zip((a, b), (da, db), moments):
                m *= .9
                m += .1 * d
                v *= .999
                v += .001 * d * d
                t -= rate * (m / (1 - .9**step)) / (np.sqrt(v / (1 - .999**step)) + 1e-8)
        return value

    def score(ids, stock=False, hits=None):
        return np.concatenate([loss(ids[i:i+128], stock=stock, hits=hits) for i in range(0, len(ids), 128)]).astype('d')

    test = np.arange(train, len(x))
    stock_hits, previous_hits, candidate_hits = [], [], []
    stock = score(test, True, stock_hits)
    previous = score(test, hits=previous_hits)
    train_ids = np.arange(train)
    if contrast:
        if not balanced:
            raise ValueError('Repair preferences require balanced training')
        weights = decision_weights(train_lengths, score(train_ids, stock=True))

    def average(values, sizes):
        return validation_average(values, sizes) if contrast else values.mean()

    initial = average(score(train_ids), train_lengths)
    order = rng.permutation(train)
    for i in range(0, train, 96):
        loss(order[i:i+96], update=True)
    fraction = 1.0
    if balanced:
        # Try smaller steps using cached logits and the exact F16 precision
        # of the saved file. No extra model loads or final exam queries.
        before_scores = subject_scores(lengths, stock, np.concatenate(stock_hits))
        prior_scores = subject_scores(lengths, previous, np.concatenate(previous_hits))
        delta_a, delta_b = a - origin_a, b - origin_b
        for fraction in (1.0, .5, .25):
            proposed_a = origin_a + fraction * delta_a
            proposed_b = origin_b + fraction * delta_b
            a = (proposed_a / scale).astype('<f2').astype('f') * scale
            b = proposed_b.astype('<f2').astype('f')
            trial_hits = []
            trial = score(test, hits=trial_hits)
            scores = subject_scores(lengths, trial, np.concatenate(trial_hits))
            if guarded_step(before_scores, prior_scores, scores, average(previous, lengths), average(trial, lengths), contrast):
                break
        a, b = proposed_a, proposed_b
    af = (a / scale).astype('<f2')
    bf = b0.copy()
    bf[active] = b
    blob = encode(af, bf)
    with dest.open('xb') as file:
        file.write(blob)
    sa, sb = reload_adapter(dest)
    if not np.array_equal(sa, af) or not np.array_equal(sb, bf):
        raise ValueError('Export mismatch')
    a, b = sa.astype('f') * scale, sb[active].astype('f')
    candidate = score(test, hits=candidate_hits)
    final = average(score(train_ids), train_lengths)
    differences = np.add.reduceat(stock - candidate, np.cumsum([0] + lengths[:-1])) / lengths
    # Preserve the existing 32-example adapter history counters.
    goal_changes = differences[32:]
    differences = differences[:32]
    emit(before=average(stock, lengths), previous=average(previous, lengths), after=average(candidate, lengths),
         initial=initial, final=final, preferences=int(paired.sum()), calibrated=calibrated,
         subjects=dict(base=subject_scores(lengths, stock, np.concatenate(stock_hits)),
                       previous=subject_scores(lengths, previous, np.concatenate(previous_hits)),
                       candidate=subject_scores(lengths, candidate, np.concatenate(candidate_hits))),
         goalWins=int((goal_changes > 1e-6).sum()), goalRegressions=int((goal_changes < -1e-6).sum()),
         stepFraction=fraction, tokens=train, heldTokens=len(test), sha256=hashlib.sha256(blob).hexdigest(),
         wins=int((differences > 1e-6).sum()), regressions=int((differences < -1e-6).sum()), **mm.report())


def main():
    engine, model, offset, dest = sys.argv[1:]
    # Windows keeps the PC awake for this process lifetime. The display may turn off.
    if not ctypes.windll.kernel32.SetThreadExecutionState(ctypes.c_uint(0x80000001)):
        raise RuntimeError('Could not request wake time')
    mm = Matrix('rtx', Path(engine), 32)
    head = load_head(model, int(offset))
    emit(ready=True, **mm.report())
    valid = None
    for line in sys.stdin:
        msg = json.loads(line)
        if 'validation' in msg:
            valid = unpack(msg['validation'])
        topics = msg.get('topicCount', 0)
        if not isinstance(topics, int) or not 0 <= topics <= 5 or valid is None or len(valid[2]) != 32 + 4 * topics or len(msg['batch']) != 64:
            raise ValueError('Incomplete round')
        round_fit(mm, head, valid, msg['batch'], msg['start'], Path(dest), msg['seed'], msg['rate'],
                  msg.get('balanced') is True, msg.get('contrast') is True)


if __name__ == '__main__':
    main()
