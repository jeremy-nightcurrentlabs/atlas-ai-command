"""Private worker. One job, fixed local inputs, no network or model server."""
import os
for name in ('OPENBLAS_NUM_THREADS', 'MKL_NUM_THREADS', 'OMP_NUM_THREADS'):
    os.environ[name] = '4'
import base64
import ctypes as c
import hashlib
import io
import json
from pathlib import Path
import struct
import sys
import numpy as np

MODEL = 'e460b427a02773d2efb8f7c267460763333991ef46fb7e6db632894f7a2da3e7'
MANIFEST = '6c42f2c5289134823a4dc9a3dd88a6019de37105e133a20dfe6a0d5647c91848'
PROJECTION = '902e58b02104617c71709baf9585290bb4da61953dcf8d6bbf1ff2eb11b1fea2'
WIDTH, VOCAB, RANK = 2048, 248320, 8


def emit(**data):
    print(json.dumps(data, allow_nan=False), flush=True)


def advance(step):
    emit(step=step)
    if sys.stdin.readline().strip() != 'next':
        raise SystemExit(0)


def check(status):
    if status:
        raise RuntimeError('CUDA error %d' % status)


class Matrix:
    """GEMM on CPU, CUDA, or both. Hybrid splits output rows before each multiply."""
    def __init__(self, mode, engine, buffer_mb=4):
        self.mode = mode
        self.capacity = buffer_mb * 1024 ** 2
        self.cpu = self.gpu = 0
        if mode == 'cpu':
            return
        with os.add_dll_directory(engine):
            self.rt = c.WinDLL(str(engine / 'cudart64_12.dll'))
            self.blas = c.WinDLL(str(engine / 'cublas64_12.dll'))
        # Only select an actual RTX device. CUDA device names come from the driver.
        driver = c.WinDLL('nvcuda.dll', winmode=0x800)
        check(driver.cuInit(0))
        count, name = c.c_int(), c.create_string_buffer(256)
        check(driver.cuDeviceGetCount(c.byref(count)))
        for device in range(count.value):
            check(driver.cuDeviceGetName(name, 256, device))
            if b'RTX' in name.value:
                check(self.rt.cudaSetDevice(device))
                self.name = name.value.decode('ascii', 'replace')
                break
        else:
            raise RuntimeError('No RTX')
        self.handle = c.c_void_p()
        check(self.blas.cublasCreate_v2(c.byref(self.handle)))
        self.buffers = [c.c_void_p() for _ in range(3)]
        for buf in self.buffers:
            check(self.rt.cudaMalloc(c.byref(buf), self.capacity))

    def mul(self, x, y):
        if self.mode == 'cpu':
            self.cpu += 1
            return x @ y
        m, k = x.shape
        n = y.shape[1]
        rows = m if self.mode == 'rtx' else m - m // 4
        a, b = np.ascontiguousarray(x[:rows]), np.ascontiguousarray(y)
        out = np.empty((m, n), dtype=x.dtype)
        if (k != b.shape[0] or a.dtype != b.dtype or a.dtype not in (np.float32, np.float64)
                or max(a.nbytes, b.nbytes, out.nbytes) > self.capacity):
            raise ValueError('Bad matrix')
        dx, dy, dz = self.buffers
        for buf, src in ((dx, a), (dy, b)):
            check(self.rt.cudaMemcpy(buf, c.c_void_p(src.ctypes.data), src.nbytes, 1))
        scalar, gemm = ((c.c_float, self.blas.cublasSgemm_v2) if a.dtype == np.float32
                        else (c.c_double, self.blas.cublasDgemm_v2))
        # cuBLAS is column-major. Compute the transpose by swapping operands.
        check(gemm(self.handle, 0, 0, n, rows, k, c.byref(scalar(1)), dy, n, dx, k,
                   c.byref(scalar(0)), dz, n))
        self.gpu += 1
        if rows < m:
            out[rows:] = x[rows:] @ y
            self.cpu += 1
        check(self.rt.cudaMemcpy(c.c_void_p(out.ctypes.data), dz, out[:rows].nbytes, 2))
        return out

    def report(self):
        return dict(cpu=self.cpu, gpu=self.gpu, card=getattr(self, 'name', ''))


def selector(mm):
    samples = np.frombuffer(base64.b64decode(sys.stdin.readline().strip(), validate=True),
                            dtype='<f8').reshape(21418, 18)
    weights = np.zeros((18, 1))
    for step in range(60):
        advance(step)
        p = 1 / (1 + np.exp(mm.mul(samples, weights)))
        grad = mm.mul(samples.T, p)
        weights += .35 * (grad / len(samples) - .01 * weights)
    emit(weights=weights.ravel().tolist(), **mm.report())


def verified(path, digest, size):
    if path.stat().st_size != size:
        raise ValueError('Size mismatch')
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError('Cache mismatch')
    return raw


def dataset(cache):
    manifest = json.loads(verified(cache / 'train.json', MANIFEST, 235286))
    if manifest['split'] != 'train' or manifest['model'] != MODEL:
        raise ValueError('Wrong base')
    raw = verified(cache / 'train-projection.npz', PROJECTION, 52857544)
    with np.load(io.BytesIO(raw), allow_pickle=False) as saved:
        if saved['stamp'].item() != MANIFEST:
            raise ValueError('Wrong projection')
        z, active = saved['logits'], saved['active']
    blocks, labels, hold = [], [], []
    for i, r in enumerate(manifest['records']):
        raw = verified(cache / (r['key'] + '.bin'), r['sha256'], len(r['labels']) * WIDTH * 4)
        blocks.append(np.frombuffer(raw, '<f4').reshape(-1, WIDTH))
        labels.extend(r['labels'])
        hold.extend([i % 8 == 7] * len(r['labels']))
    x, y, held = np.concatenate(blocks), np.searchsorted(active, labels), np.array(hold)
    if not (np.array_equal(active[y], labels) and np.isfinite(z).all() and np.isfinite(x).all()):
        raise ValueError('Invalid cache')
    # Held-out labels must not decide which vocabulary rows are trainable.
    lengths = [len(r['labels']) for r in manifest['records'][7::8]]
    return x, y, z, active, held, lengths


def encode(a, b):
    return encode_pairs([('output.weight', a, b)])


def encode_pairs(pairs):
    """llama.cpp rank-8 LoRA adapter, F16 pairs in GGUF v3, no base tensors."""
    if not pairs or len({name for name, _, _ in pairs}) != len(pairs):
        raise ValueError('Invalid LoRA targets')
    u32 = lambda i: struct.pack('<I', i)
    u64 = lambda i: struct.pack('<Q', i)
    string = lambda s: u64(len(s)) + s.encode('ascii')
    meta = {'general.type': 'adapter', 'general.architecture': 'qwen4exp',
            'general.name': 'Atlas Academy trial', 'adapter.type': 'lora',
            'codeforge.base_sha256': MODEL}
    header = b'GGUF' + u32(3) + u64(2 * len(pairs)) + u64(len(meta) + 1)
    for key, value in meta.items():
        header += string(key) + u32(8) + string(value)
    header += string('adapter.lora.alpha') + u32(6) + struct.pack('<f', RANK)
    body = bytearray()
    for target, a, b in pairs:
        if a.ndim != 2 or b.ndim != 2 or a.shape[0] != RANK or b.shape[1] != RANK:
            raise ValueError('Wrong adapter rank')
        for name, values in [('lora_a', a), ('lora_b', b)]:
            values = values.astype('<f2', copy=False)
            if not (np.isfinite(values).all() and np.any(values)):
                raise ValueError('Invalid tensor')
            body.extend(bytes((-len(body)) % 32))
            header += (string(target + '.' + name) + u32(2) + u64(values.shape[1])
                       + u64(values.shape[0]) + u32(1) + u64(len(body)))
            body.extend(values.tobytes())
    return header + bytes((-len(header)) % 32) + body


def reload_adapter(path):
    """Read back the emitted GGUF directory, metadata and both F16 matrices."""
    stream = io.BytesIO(path.read_bytes())

    def number(fmt):
        return struct.unpack(fmt, stream.read(struct.calcsize(fmt)))[0]

    def string():
        return stream.read(number('<Q')).decode('ascii')

    if stream.read(4) != b'GGUF' or number('<I') != 3 or number('<Q') != 2:
        raise ValueError('Wrong file type')
    metadata = {}
    for _ in range(number('<Q')):
        name, kind = string(), number('<I')
        metadata[name] = string() if kind == 8 else number('<f')
    if (metadata['codeforge.base_sha256'] != MODEL or metadata['general.architecture'] != 'qwen4exp'
            or metadata['adapter.lora.alpha'] != RANK or metadata['adapter.type'] != 'lora'):
        raise ValueError('Wrong adapter')
    tensors = []
    for suffix, rows, cols in [('a', RANK, WIDTH), ('b', VOCAB, RANK)]:
        if (string() != 'output.weight.lora_' + suffix or number('<I') != 2
                or number('<Q') != cols or number('<Q') != rows or number('<I') != 1):
            raise ValueError('Bad tensor directory')
        tensors.append((rows, cols, number('<Q')))
    start = (stream.tell() + 31) // 32 * 32
    return [np.frombuffer(stream.getbuffer(), '<f2', rows * cols, start + offset).reshape(rows, cols)
            for rows, cols, offset in tensors]


def adapter(mm, cache, destination):
    advance(0)
    x, y, base, active, held, lengths = dataset(cache)
    train, test = np.flatnonzero(~held), np.flatnonzero(held)
    scale = np.median(np.linalg.norm(x[train], axis=1))
    x /= scale
    rng = np.random.default_rng(4201)
    a = rng.normal(0, .05, (RANK, WIDTH)).astype('f')
    b = np.zeros((len(active), RANK), 'f')
    frozen = np.ones(len(active), bool)
    frozen[y[train]] = False
    moments = [(np.zeros_like(t), np.zeros_like(t)) for t in (a, b)]
    step = 0

    def loss(ix, update=False):
        nonlocal step
        h = x[ix]
        hidden = mm.mul(h, a.T)
        z = base[ix].copy()
        z[:, :-1] += mm.mul(hidden, b.T)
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
                t -= .006 * (m / (1 - .9**step)) / (np.sqrt(v / (1 - .999**step)) + 1e-8)
        return value

    def score(ids):
        return np.concatenate([loss(ids[i:i+128]) for i in range(0, len(ids), 128)]).astype('d')

    advance(1)
    stock, initial = score(test), score(train).mean()
    for epoch in range(2):
        order = rng.permutation(train)
        for part, batch in enumerate(np.array_split(order, 20)):
            advance(2 + epoch * 20 + part)
            for i in range(0, len(batch), 128):
                loss(batch[i:i+128], True)
    advance(42)
    af = (a / scale).astype('<f2')
    bf = np.zeros((VOCAB, RANK), '<f2')
    bf[active] = b
    blob = encode(af, bf)
    with destination.open('xb') as output:
        output.write(blob)
    saved_a, saved_b = reload_adapter(destination)
    if not np.array_equal(saved_a, af) or not np.array_equal(saved_b, bf):
        raise ValueError('Export mismatch')
    a, b = saved_a.astype('f') * scale, saved_b[active].astype('f')
    candidate, final = score(test), score(train).mean()
    before, after = stock.mean(), candidate.mean()
    if not np.isfinite([before, after, initial, final]).all() or final >= initial:
        raise ValueError('No training gain')
    differences = np.add.reduceat(stock - candidate, np.cumsum([0] + lengths[:-1])) / lengths
    emit(before=before, after=after, initial=initial, final=final, tokens=len(train),
         wins=int((differences > 1e-6).sum()), regressions=int((differences < -1e-6).sum()),
         heldTokens=len(test), sha256=hashlib.sha256(blob).hexdigest(), **mm.report())


if __name__ == '__main__':
    mode, task, engine, folder, dest = sys.argv[1:]
    matrix = Matrix(mode, Path(engine))
    if task == 'selector':
        selector(matrix)
    elif task == 'adapter':
        adapter(matrix, Path(folder), Path(dest))
