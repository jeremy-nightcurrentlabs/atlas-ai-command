// Which other programs hold the graphics card (src/core/gpu-programs.ts), from what Windows, nvidia-smi and the drivers of Linux say.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { holders } from '../src/core/gpu-programs.ts';
import { makeRig, tmpDir } from './helpers.ts';

const MB = 1048576, card = (more: object = {}) => ({ kind: 'nvidia', name: 'Card', totalMb: 16_000, freeMb: 9000, usedMb: 7000, exact: true, at: 0, ...more }) as any;

test('Windows: the card Atlas uses, one line for each program, without the engines of Atlas', async () => {
  const line = (pid: number, luid: string, mb: number, name: string) => [pid, luid, mb * MB, 5 * MB, name].join('\t'), A = '0x00000000_0x0000AAAA', B = '0x00000000_0x0000BBBB';
  const out = [line(10, B, 300, 'Somewhere else'), line(11, A, 5000, 'llama-server'), line(12, A, 900, 'A game\u202e'), line(13, A, 400, 'Google Chrome'), line(14, A, 200, 'Google Chrome'), line(15, A, 0, 'Idle'), 'nonsense', ''].join('\r\n');
  let asked = ''; const r = await holders(card(), new Set([11]), { platform: 'win32', run: async (c, a) => { asked = c + a.join(' '); return out; } });
  assert.match(asked, /powershell\.exe.*-NoProfile.*GPUProcessMemory/s);
  assert.equal(r.known, true); assert.deepEqual(r.programs.map(p => [p.mb, p.count]), [[900, 1], [600, 2]]); assert.ok(!r.programs[0].name.includes('\u202e')); assert.equal(r.programs[1].name, 'Google Chrome');
  // As on a real PC: a second card with eight programs that hold nothing, and a card whose programs share memory, so that they hold more together than it does.
  const many = [3000, 100, 5].map((mb, i) => line(30 + i, A, mb, `Program ${i}`)), idle = Array.from({ length: 8 }, (_, i) => line(40 + i, '0x00000000_0x0001264E', 0, `Idle ${i}`)), names = async (rows: string[]) => (await holders(card({ usedMb: 1318 }), new Set(), { platform: 'win32', run: async () => rows.join('\r\n') })).programs.map(p => p.name);
  assert.deepEqual(await names([...idle, ...many]), ['Program 0', 'Program 1', 'Program 2']);
  const says = (luid: string, mb: number) => ['card', luid, mb * MB, 0].join('\t'), small = line(50, B, 900, 'On the small card');
  assert.deepEqual(await names([says(A, 1290), says(B, 850), small, ...many]), ['Program 0', 'Program 1', 'Program 2'], 'what a card says about itself counts for more');
  assert.deepEqual(await names([says(A, 20), says(B, 1300), small, ...many]), ['On the small card']);
  assert.deepEqual(await holders(card(), new Set(), { platform: 'win32', run: async () => { throw new Error('no counters'); } }), { known: false, programs: [] }, 'never a guess');
});

test('Linux: nvidia-smi for the first card', async () => {
  const p = (pid: number, name: string, mem: string) => `<process_info><pid>${pid}</pid><type>G</type><process_name>${name}</process_name><used_memory>${mem}</used_memory></process_info>`;
  const xml = `<nvidia_smi_log><gpu id="1"><processes>${p(5, '/usr/lib/xorg/Xorg', '310 MiB')}${p(6, '/opt/a&amp;b/blender --x', '2000 MiB')}${p(7, '/x/llama-server', '4000 MiB')}${p(8, 'quiet', 'N/A')}</processes></gpu><gpu id="2"><processes>${p(9, 'other', '99 MiB')}</processes></gpu></nvidia_smi_log>`;
  assert.deepEqual((await holders(card(), new Set([7]), { platform: 'linux', run: async () => xml })).programs, [{ name: 'blender', mb: 2000, count: 1 }, { name: 'Xorg', mb: 310, count: 1 }, { name: 'quiet', mb: null, count: 1 }]);
});

test('Linux: the drivers of AMD and Intel', { skip: process.platform === 'win32' && 'Windows writes links in another way, and has no /proc' }, async () => {
  const proc = tmpDir('proc'), put = (pid: string, name: string, fds: [string, string][]) => { const d = path.join(proc, pid); fs.mkdirSync(path.join(d, 'fd'), { recursive: true }); fs.mkdirSync(path.join(d, 'fdinfo')); fs.writeFileSync(path.join(d, 'comm'), name + '\n'); fds.forEach(([to, t], i) => { fs.symlinkSync(to, path.join(d, 'fd', String(i))); fs.writeFileSync(path.join(d, 'fdinfo', String(i)), t); }); };
  const info = (id: number, kb: number, key = 'drm-memory-vram') => `pos:\t0\ndrm-pdev:\t0000:03:00.0\ndrm-client-id:\t${id}\n${key}:\t${kb} KiB\n`;
  put('20', 'game', [['/dev/dri/renderD128', info(1, 512_000)], ['/dev/dri/renderD128', info(1, 512_000)], ['/dev/dri/card0', info(2, 102_400, 'drm-resident-vram0')], ['/tmp/x', info(3, 999_999)]]); put('21', 'text', [['/dev/null', '']]);
  assert.deepEqual(await holders(card({ kind: 'amd' }), new Set(), { platform: 'linux', proc }), { known: true, own: true, programs: [{ name: 'game', mb: 600, count: 1 }] });
  assert.equal((await holders(card({ kind: 'system' }), new Set(), { platform: 'linux' })).known, false);
});

test('only the owner\'s own screens can ask', async () => {
  const rig = await makeRig();
  try {
    assert.equal((await fetch(rig.core.url + '/api/gpu/programs')).status, 401);
    const r = await fetch(rig.core.url + '/api/gpu/programs', { headers: { Authorization: 'Bearer ' + rig.core.token } }); assert.equal(r.status, 200); assert.ok(Array.isArray((await r.json() as any).programs));
  } finally { await rig.close(); }
});
