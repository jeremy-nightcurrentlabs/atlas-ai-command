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
    return [dict(loss=float(means[i::4].mean()), exact=int(exact[i::4].sum())) for i in range(4)]


def round_fit(mm, head, valid, batch, start, dest, seed, rate):
    tx, ty, _ = unpack(batch)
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
    active = np.unique(np.concatenate([ty, vy, np.flatnonzero(np.any(b0 != 0, axis=1))]))
    frozen = ~np.isin(active, ty)
    b = b0[active].astype('f')
    x = np.concatenate([tx, vx])
    y = np.searchsorted(active, np.concatenate([ty, vy]))
    base, outside_max = project(mm, head, x, active)
    x /= scale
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
            p[target] -= 1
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
    initial = score(np.arange(train)).mean()
    order = rng.permutation(train)
    for i in range(0, train, 96):
        loss(order[i:i+96], update=True)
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
    final = score(np.arange(train)).mean()
    differences = np.add.reduceat(stock - candidate, np.cumsum([0] + lengths[:-1])) / lengths
    emit(before=stock.mean(), previous=previous.mean(), after=candidate.mean(), initial=initial, final=final,
         subjects=dict(base=subject_scores(lengths, stock, np.concatenate(stock_hits)),
                       previous=subject_scores(lengths, previous, np.concatenate(previous_hits)),
                       candidate=subject_scores(lengths, candidate, np.concatenate(candidate_hits))),
         tokens=train, heldTokens=len(test), sha256=hashlib.sha256(blob).hexdigest(),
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
        if valid is None or len(valid[2]) != 32 or len(msg['batch']) != 64:
            raise ValueError('Incomplete round')
        round_fit(mm, head, valid, msg['batch'], msg['start'], Path(dest), msg['seed'], msg['rate'])


if __name__ == '__main__':
    main()
