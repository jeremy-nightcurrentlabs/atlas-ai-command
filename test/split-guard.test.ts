// The guard on a lent graphics card: what runs a model passes unchanged, and everything that does not add up is stopped (split-guard.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canConfine } from '../src/core/confine.ts';
import { lendBox, lendBoxArgs } from '../src/core/split-box.ts';
import { GUARDS_BUILD, kindOf, OPS, Refused, SplitGuard } from '../src/core/split-guard.ts';
import { LLAMA_BUILD } from '../src/core/engines/manifest.ts';

const BASE = 0x7f0000000000n, BUF = 0x5500n, SIZE = 1_000_000;
const u32 = (...n: number[]) => { const b = Buffer.alloc(n.length * 4); n.forEach((x, i) => b.writeUInt32LE(x % 2 ** 32, i * 4)); return b; };
const u64 = (...n: (number | bigint)[]) => { const b = Buffer.alloc(n.length * 8); n.forEach((x, i) => b.writeBigUInt64LE(BigInt(x), i * 8)); return b; };
const msg = (cmd: number, ...body: Buffer[]) => { const b = Buffer.concat(body); return Buffer.concat([Buffer.from([cmd]), u64(b.length), b]); };
const ans = (...body: Buffer[]) => { const b = Buffer.concat(body); return Buffer.concat([u64(b.length), b]); };
type P = { id?: number; type?: number; ne?: number[]; nb?: number[]; op?: string | number; params?: number[]; src?: number[]; buffer?: bigint; data?: bigint; view?: number; offs?: number; end?: number };
/** One described piece. Left alone it is 10 x 10 numbers of 4 bytes, packed, at the start of the memory. */
function piece(p: P = {}): Buffer {
  const b = Buffer.alloc(296), type = p.type ?? 0, [per, each] = kindOf(type) ?? [1, 4], ne = [...(p.ne ?? [10, 10]), 1, 1, 1].slice(0, 4);
  const nb = p.nb ?? [each, ne[0] / per * each, ne[0] / per * each * ne[1], ne[0] / per * each * ne[1] * ne[2]];
  u64(p.id ?? 1).copy(b, 0); b.writeUInt32LE(type, 8); u64(p.buffer ?? BUF).copy(b, 12); u32(...ne).copy(b, 20); u32(...nb).copy(b, 36);
  b.writeUInt32LE(typeof p.op === 'number' ? p.op : OPS.indexOf(p.op ?? 'NONE'), 52); (p.params ?? []).forEach((x, i) => b.writeInt32LE(x, 56 + i * 4));
  (p.src ?? []).forEach((x, i) => u64(x).copy(b, 124 + i * 8)); u64(p.view ?? 0, p.offs ?? 0, p.data ?? BASE).copy(b, 204); b[291] = p.end ?? 0; return b;
}
const graph = (nodes: number[], all: P[], n = nodes.length, many = all.length) => msg(10, u32(0), u64(7), u32(n), u64(...nodes), u32(many), ...all.map(piece));
const hello = (caps = 9) => msg(14, Buffer.alloc(24, caps));
/** A guard after the greeting, with one memory of a million bytes. */
function open(o = {}) {
  const g = new SplitGuard(o); g.ask(hello()); g.answer(ans(Buffer.from([12, 0, 0, 0]), Buffer.alloc(24)));
  g.ask(msg(0, u32(0), u64(SIZE))); g.answer(ans(u64(BUF, SIZE))); g.ask(msg(3, u64(BUF))); g.answer(ans(u64(BASE))); return g;
}
const passes = (m: Buffer, g = open()) => assert.deepEqual(Buffer.concat(g.ask(Buffer.from(m))), m);
const stopped = (m: Buffer, why?: RegExp, g = open()) => assert.throws(() => g.ask(Buffer.from(m)), e => e instanceof Refused && (!why || why.test(e.message)));

test('the rules were read from the engine that Atlas uses', () => {
  assert.equal(GUARDS_BUILD, LLAMA_BUILD, 'The engine is a newer one. Compare ggml-rpc.cpp and ggml.h with split-guard.ts (commands, lengths, kinds, operations), and only then change GUARDS_BUILD.');
  assert.equal(OPS.length, 101);
});

test('what running a model needs passes unchanged, in whatever bites it comes', () => {
  const data = Buffer.alloc(400, 5);
  const all = Buffer.concat([
    msg(15), msg(1, u32(0)), msg(2, u32(0)), msg(11, u32(0)), msg(5, u64(BUF), Buffer.from([0])), msg(12, piece()), msg(6, piece(), Buffer.from([0]), u64(0), data), msg(6, piece(), Buffer.from([1]), u64(390), Buffer.alloc(10)),
    msg(7, piece(), u64(0), u64(123)), msg(8, piece(), u64(4), u64(396)), msg(9, piece(), piece({ id: 2, data: BASE + 400n })), msg(17, piece(), u64(0), u64(400), Buffer.from([1])),
    msg(18, piece(), u64(0, 4, 10, 40), Buffer.alloc(40)), msg(19, piece(), u64(0, 4, 10, 40)),
    graph([3, 4, 5], [{ id: 1 }, { id: 2, ne: [10, 3], data: BASE + 400n }, { id: 3, op: 'MUL_MAT', ne: [10, 3], src: [1, 2], data: BASE + 800n }, { id: 4, op: 'VIEW', ne: [5, 3], nb: [4, 40, 120, 120], src: [3], view: 3, offs: 20, data: BASE + 820n }, { id: 5, op: 'UNARY', params: [21], ne: [5, 3], src: [4], data: BASE + 1200n }]),
    msg(16, u32(0), u64(7)), msg(4, u64(BUF)),
  ]);
  for (const step of [all.length, 1, 7, 297]) {
    const g = open(), out: Buffer[] = []; for (let i = 0; i < all.length; i += step) out.push(...g.ask(Buffer.from(all.subarray(i, i + step))));
    assert.ok(Buffer.concat(out).equals(all), `in bites of ${step}`);
    const back = Buffer.concat([ans(u32(1)), ans(u64(64)), ans(u64(1e9)), ans(u64(1, 2)), ans(Buffer.from([1])), ans(Buffer.alloc(396)), ans(Buffer.from([1])), ans(Buffer.alloc(40))]), got: Buffer[] = [];
    for (let i = 0; i < back.length; i += step) got.push(...g.answer(Buffer.from(back.subarray(i, i + step)))); assert.ok(Buffer.concat(got).equals(back));
  }
});

test('the greeting comes first and once, and offers no way around the guard', () => {
  const g = new SplitGuard(); assert.ok(g.ask(hello(255))[1].every(x => x === 0));
  const back = Buffer.concat(g.answer(ans(Buffer.from([12, 0, 3, 0]), Buffer.alloc(24, 255)))); assert.deepEqual([...back.subarray(8, 12)], [12, 0, 3, 0]); assert.ok(back.subarray(12).every(x => x === 0));
  stopped(hello(), /begin/, g); stopped(msg(15), /begin/, new SplitGuard());
  const old = new SplitGuard(); old.ask(hello()); assert.throws(() => old.answer(ans(Buffer.from([11, 0, 0, 0]), Buffer.alloc(24))), /protocol/);
});

test('commands that reach into the network, unknown ones, and wrong lengths are stopped', () => {
  stopped(msg(20, u32(0, 0, 2, 9000), Buffer.alloc(64)), /does not need/); stopped(msg(21, u32(0), piece())); stopped(msg(22, u32(0))); stopped(msg(25)); stopped(msg(99));
  stopped(msg(0, u32(0))); stopped(msg(8, piece())); stopped(msg(6, piece())); stopped(msg(18, piece(), u64(0, 4))); stopped(msg(10, u32(0)));
  for (const long of [2n ** 64n - 1n, 2n ** 62n, 2n ** 40n]) for (const cmd of [0, 6, 10, 14, 18, 23]) stopped(Buffer.concat([Buffer.from([cmd]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64LE(long); return b; })(), piece(), Buffer.alloc(40)]));
  stopped(msg(1, u32(1)), /not lent/); stopped(msg(0, u32(0), u64(2 ** 50))); stopped(msg(4, u64(1)), /not given/); stopped(msg(3, u64(1))); stopped(msg(5, u64(1), Buffer.from([0])));
});

test('a piece must lie whole in memory of this line, as its steps say and as if it were packed', () => {
  const set = (p: P, off: number | bigint, n: number) => msg(6, piece(p), Buffer.from([0]), u64(off), Buffer.alloc(n));
  passes(set({ ne: [250_000], data: BASE }, 0, 1000)); stopped(set({ ne: [250_001] }, 0, 4), /past its memory/); stopped(set({ data: BASE - 1n }, 0, 4)); stopped(set({ data: BASE + 999_601n }, 0, 4)); passes(set({ data: BASE + 999_600n }, 0, 4));
  // The hole that was found in the engine: no steps, or small ones, and a big piece.
  for (const nb of [[0, 0, 0, 0], [4, 0, 0, 0], [4, 4, 4, 4], [4, 4000, 0, 0]]) { stopped(set({ ne: [1000, 1000], nb }, 0, 4), /past its memory/); stopped(graph([2], [{ id: 1, ne: [1000, 1000], nb }, { id: 2, op: 'SQR', ne: [1000, 1000], nb, src: [1] }]), /past its memory/); }
  stopped(set({ ne: [2 ** 32 - 1, 2 ** 32 - 1, 2 ** 32 - 1, 2 ** 32 - 1] }, 0, 4)); stopped(set({ buffer: 9n }, 0, 4), /not given/); stopped(set({ buffer: 0n }, 0, 4));
  stopped(set({}, 1, 400)); stopped(set({}, 401, 0)); stopped(set({}, 2n ** 64n - 4n, 8)); stopped(msg(8, piece(), u64(0, 401))); stopped(msg(8, piece(), u64(2n ** 64n - 4n, 8))); stopped(msg(17, piece(), u64(396, 8), Buffer.from([0])));
  stopped(msg(9, piece(), piece({ ne: [9, 10] }))); stopped(msg(18, piece(), u64(0, 4, 11, 40), Buffer.alloc(44))); stopped(msg(18, piece(), u64(0, 4, 2, 2), Buffer.alloc(8))); stopped(msg(18, piece(), u64(0, 4, 2, 40), Buffer.alloc(7))); stopped(msg(19, piece(), u64(0, 2 ** 40, 2 ** 40, 0)));
  stopped(set({ type: 4 }, 0, 4), /does not exist/); stopped(set({ type: 50 }, 0, 4)); stopped(set({ type: 2, ne: [33, 1] }, 0, 4), /block/); stopped(set({ op: 101 }, 0, 4)); stopped(set({ end: 65 }, 0, 4), /name/);
  const g = open(); g.ask(msg(4, u64(BUF))); stopped(set({}, 0, 4), /not given/, g);
  const two = open(); two.ask(msg(0, u32(0), u64(100))); two.answer(ans(u64(0x66n, 100))); stopped(set({ buffer: 0x66n, ne: [1] }, 0, 4), /never asked/, two);
});

test('a list of work that lies about itself is stopped', () => {
  const a = { id: 1 }, b = { id: 2, op: 'SQR', src: [1], data: BASE + 400n };
  passes(graph([2], [a, b])); passes(graph([2], [a, { ...b, op: 'CPY', src: [1, 2], type: 1 }])); stopped(graph([2], [a, { ...b, op: 'ADD', src: [1, 2] }]), /not sent/);
  stopped(graph([2], [a, b], 2)); stopped(graph([2], [a, b], 1, 3)); stopped(graph([2], [a, b], 2 ** 32 - 1)); stopped(graph([2], [a, b], 1, 2 ** 32 - 1)); stopped(graph([], [a])); stopped(graph([3], [a, b]), /not described/); stopped(graph([2, 2], [a, b]), /twice/);
  stopped(graph([2], [b, a]), /not sent/); stopped(graph([2], [a, { ...b, src: [2] }]), /not sent/); stopped(graph([2], [a, { ...b, id: 1 }]), /one name/); stopped(graph([2], [{ id: 0 }, b]));
  stopped(graph([2], [a, { ...b, view: 1, offs: 999_999 }]), /past its memory/); stopped(graph([2], [a, { ...b, view: 9 }]), /not sent/);
  stopped(graph([2], [a, { ...b, buffer: 0n, data: 1n }])); stopped(graph([2], [{ ...a, buffer: 0n, data: 0n }, b]), /without memory/);
  stopped(graph([2], [a, { ...b, op: 'CONV_3D', src: [1, 1] }]), /steps/);
  // A place in the memory of the other PC never arrives, whether the operation is asked about or only named.
  const far = Array(16).fill(0x41414141);
  for (const op of ['CUSTOM', 'MAP_CUSTOM1']) for (const [cmd, ...x] of [[24, piece({ op, src: [1], params: far }), piece(), Buffer.alloc(20 * 296)], [24, piece({ op: 'SQR', src: [1] }), piece({ op, params: far }), Buffer.alloc(20 * 296)], [13, piece({ op, params: far }), Buffer.alloc(2960)]] as [number, ...Buffer[]][]) assert.ok(!Buffer.concat(open().ask(msg(cmd, u32(0), ...x))).includes(u32(0x41414141)));
  assert.ok(!Buffer.concat(open().ask(msg(23, graph([2], [a, { ...b, op: 'CUSTOM', params: far }]).subarray(9)))).includes(u32(0x41414141)));
  for (const op of ['CUSTOM', 'MAP_CUSTOM1', 'OPT_STEP_ADAMW', 'SLEEP']) stopped(graph([2], [a, { ...b, op }]), /never run/);
  stopped(graph([2], [a, { ...b, src: [] }]), /needs/); stopped(graph([2], [a, { ...b, op: 'MUL_MAT' }]), /needs/); stopped(graph([2], [a, { ...b, op: 'CONCAT', src: [1, 1], params: [4] }]), /side/); stopped(graph([2], [a, { ...b, op: 'CONCAT', src: [1, 1], params: [-1] }]), /side/); stopped(graph([2], [a, { ...b, op: 'UNARY', params: [-3] }]));
  stopped(graph([2], [a, { ...b, ne: [20, 20] }]), /shape/); stopped(graph([2], [a, { ...b, op: 'MUL_MAT', src: [1, 1], ne: [20, 20] }]), /fit/); stopped(graph([2], [a, { ...b, op: 'CPY', src: [1, 1], ne: [20, 20] }]), /size/);
});

test('answers are checked too, and the disk is not filled without end', () => {
  const ask = (g = open()) => { g.ask(msg(8, piece(), u64(0, 400))); return g; };
  ask().answer(ans(Buffer.alloc(400))); for (const n of [0, 399, 401, 2 ** 31]) assert.throws(() => ask().answer(u64(n)), Refused); assert.throws(() => open().answer(u64(0)), /nobody asked/);
  const near = new SplitGuard({ onlyAnswers: true }); assert.ok(near.ask(hello(255))[1].every(x => x === 0)); near.answer(ans(Buffer.from([12, 0, 0, 0]), Buffer.alloc(24))); near.ask(msg(8, piece(), u64(0, 400))); assert.throws(() => near.answer(u64(4000)), Refused);
  let left = 500; const g = open({ mayKeep: (n: number) => (left -= n) >= 0 }), keep = () => Buffer.concat(g.ask(msg(6, piece(), Buffer.from([1]), u64(0), Buffer.alloc(400))))[9 + 296];
  assert.equal(keep(), 1); assert.equal(keep(), 0);
});

test('whatever bytes come, they pass or they are refused: nothing else happens', () => {
  const good = [msg(12, piece()), msg(8, piece(), u64(0, 400)), graph([2], [{ id: 1 }, { id: 2, op: 'SQR', src: [1] }]), msg(0, u32(0), u64(5)), msg(13, u32(0), piece({ op: 'MUL_MAT' }), Buffer.alloc(2960)), msg(24, u32(0), piece({ op: 'MUL_MAT' }), Buffer.alloc(21 * 296))];
  let seed = 7; const dice = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n; let refused = 0;
  for (let i = 0; i < 4000; i++) {
    const m = Buffer.from(good[dice(good.length)]); for (let k = 0; k <= dice(4); k++) { const at = 9 + dice(m.length - 9); if (dice(3)) m[at] = dice(256); else if (at + 4 <= m.length) m.writeUInt32LE(0xffffffff, at); }
    try { open().ask(m); } catch (e) { if (!(e instanceof Refused)) throw e; refused++; }
  }
  assert.ok(refused > 1000);
});

test('the box shows the lending program the system, the engines, the card, and one folder it may change', { skip: process.platform === 'win32' }, () => {
  const a = lendBoxArgs({ cmd: '/d/engines/x/ggml-rpc-server', args: ['-p', '1'], env: {}, look: ['/d/engines', '/none'], change: '/d/split-cache', hide: '/d' }, { exists: p => ['/usr', '/etc', '/home', '/d/engines'].includes(p), devices: ['dri', 'nvidia0', 'nvidia-uvm', 'sda', 'mem', 'input', 'video0'] });
  const pairs = (k: string) => a.flatMap((x, i) => (x === k ? [a[i + 1]] : []));
  assert.deepEqual(pairs('--ro-bind'), ['/usr', '/etc', '/d/engines']); assert.deepEqual(pairs('--tmpfs'), ['/tmp', '/d']); assert.deepEqual(pairs('--bind'), ['/d/split-cache']); assert.deepEqual(pairs('--dev-bind'), ['/dev/dri', '/dev/nvidia0', '/dev/nvidia-uvm']);
  for (const k of ['--unshare-pid', '--unshare-ipc', '--die-with-parent', '--new-session']) assert.ok(a.includes(k)); assert.deepEqual(a.slice(a.indexOf('--')), ['--', '/d/engines/x/ggml-rpc-server', '-p', '1']);
});

test('a real program in the box: it can keep parts of models, and sees or changes nothing else of the owner', { skip: canConfine().how !== 'bubblewrap' || !canConfine().can }, async () => {
  const dir = fs.mkdtempSync(path.join(os.homedir(), '.atlas-box-')), look = path.join(dir, 'engines'), change = path.join(dir, 'split-cache');
  try {
    fs.mkdirSync(look); fs.mkdirSync(change); fs.writeFileSync(path.join(dir, 'keys.json'), 'secret'); fs.writeFileSync(path.join(look, 'e'), 'e');
    const box = (await lendBox(null as any, [look], change, dir, 'bubblewrap'))!; fs.symlinkSync('/nowhere', path.join(change, 'driver'));
    const b = await box({ cmd: '/bin/sh', args: ['-c', `cat ${dir}/keys.json; cat ${look}/e; echo x > ${look}/new; echo x > ${dir}/new; echo x > /etc/new; echo kept > ${change}/part; kill -0 ${process.pid} && echo sees; ls ${os.homedir()}`], env: { PATH: process.env.PATH! } });
    const r = spawnSync(b.cmd, b.args, { env: b.env, encoding: 'utf8' });
    assert.ok(r.stdout.startsWith('e'), r.stderr); assert.doesNotMatch(r.stdout, /secret|sees/); assert.equal(fs.readFileSync(path.join(change, 'part'), 'utf8'), 'kept\n'); assert.deepEqual(fs.readdirSync(dir).sort(), ['engines', 'keys.json', 'split-cache']); assert.deepEqual(fs.readdirSync(look), ['e']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('on Windows the program starts at low integrity, and when no box can be made nothing is pretended', { skip: process.platform === 'win32' }, async () => {
  const change = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-box-')), asked: string[][] = [];
  const b = await (await lendBox({ lowProgram: async (...x: string[]) => { asked.push(x); return { launcher: 'L.exe', outside: 'S-1' }; } } as any, [os.tmpdir(), 'C:\\e'], change, 'C:\\', 'windows-low'))!({ cmd: 'C:\\e\\a b\\rpc.exe', args: ['-p', '1'], env: { LLAMA_CACHE: change } });
  assert.deepEqual(asked as any, [[[os.tmpdir()], change]]); assert.equal(b.cmd, 'L.exe'); assert.equal(b.env.ATLAS_LOW_OUTSIDE, 'S-1'); assert.deepEqual(b.args, []); assert.equal(b.env.ATLAS_LOW_LINE, '"C:\\e\\a b\\rpc.exe" -p 1');
  await assert.rejects(lendBox({ lowProgram: async () => { throw new Error('no launcher'); } } as any, [], change, 'C:\\', 'windows-low'), /no launcher/);
  assert.equal(await lendBox(null as any, [], 'b', 'c', 'flatpak'), undefined); assert.equal(await lendBox(null as any, [], 'b', 'c', null), undefined); fs.rmSync(change, { recursive: true, force: true });
});
