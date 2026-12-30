"""Prepare low-rank internal directions in host RAM. Never materialize the whole model."""
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from train import np, encode_pairs, reload_adapter, RANK, emit
import hashlib
import json

# Coordinates are absolute byte offsets in the one SHA-verified Academy model.
TARGETS = [(31, 31826506528), (35, 33906149408), (39, 35985792288)]
ROWS, COLS = 2048, 4096


def direction(w, seed):
    # Randomized truncated SVD using thin QR. Only the small projected
    # matrix needs a dense SVD. Balance both LoRA factors for F16 storage.
    rng = np.random.default_rng(seed)
    sketch = rng.standard_normal((w.shape[1], RANK + 8), dtype='f')
    q = np.linalg.qr(w @ sketch, mode='reduced')[0]
    for _ in range(3):
        q = np.linalg.qr(w @ (w.T @ q), mode='reduced')[0]
    u, s, vt = np.linalg.svd(q.T @ w, full_matrices=False)
    scale = np.sqrt(s[:RANK])
    return (vt[:RANK] * scale[:, None]).astype('<f2'), ((q @ u[:, :RANK]) * scale).astype('<f2')


def prepare(model, directory):
    dtype = np.dtype([('d', '<f2'), ('qs', 'i1', (32,))])
    files = []
    for layer, offset in TARGETS:
        blocks = np.memmap(model, dtype=dtype, mode='r', offset=offset, shape=(ROWS, COLS // 32))
        w = np.multiply(blocks['qs'], blocks['d'][..., None], dtype='f').reshape(ROWS, COLS)
        a, b = direction(w, 2026 + layer)
        del w, blocks
        blob = encode_pairs([(f'blk.{layer}.attn_output.weight', a, b)])
        with (directory / f'{layer}.gguf').open('xb') as file:
            file.write(blob)
        files.append(hashlib.sha256(blob).hexdigest())
    emit(hashes=files)


def pack(head, directory, weights):
    if len(weights) != len(TARGETS) or not any(weights):
        raise ValueError('Expected learned weights')
    pairs = [('output.weight', *reload_adapter(head))]
    for (layer, _), scale in zip(TARGETS, weights):
        if scale not in (0, -.125, .125, -.25, .25):
            raise ValueError('Invalid strength')
        if not scale:
            continue
        name = f'blk.{layer}.attn_output.weight'
        blob = (directory / f'{layer}.gguf').read_bytes()
        start = len(blob) - 2 * RANK * (ROWS + COLS)
        a = np.frombuffer(blob, '<f2', RANK * COLS, start).reshape(RANK, COLS)
        b = np.frombuffer(blob, '<f2', ROWS * RANK, start + RANK * COLS * 2).reshape(ROWS, RANK)
        if encode_pairs([(name, a, b)]) != blob:
            raise ValueError('Corrupt direction')
        pairs.append((name, a, (b.astype('f') * scale).astype('<f2')))
    blob = encode_pairs(pairs)
    with (directory / 'selected.gguf').open('xb') as file:
        file.write(blob)
    emit(sha256=hashlib.sha256(blob).hexdigest())


if __name__ == '__main__':
    action, source, folder = sys.argv[1:]
    if action == 'prepare':
        prepare(Path(source), Path(folder))
    elif action == 'pack':
        pack(Path(source), Path(folder), json.loads(sys.stdin.readline()))
    else:
        raise ValueError('Unknown stage')
