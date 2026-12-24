// Graphics cards on Windows, with stand-ins for what the helper program says and for the helper itself.
// Not tried here on a real Windows PC: the helper's own source (tools/card/AtlasCard.cs) is not run by these tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseAdapters, parseUsage, chooseCard, notACard, isBuiltIn, readingOf, findWindowsCard, CardHelper, HELPER_SOURCE, type WinAdapter } from '../src/core/gpu-windows.ts';
import { tmpDir, sleep } from './helpers.ts';

const GB = 1024 ** 3, MB = 1024 ** 2;
const card = (luid: string, vendor: string, device: string, flags: number, dedicated: number, shared: number, type: string, uma: string, name: string) =>
  ['card', luid, vendor, device, flags, dedicated, 0, shared, type, uma, name].join('\t');
const RX = card('00000000_0000c5d3', '1002', '744c', 0, 24 * GB, 16 * GB, '3', '0', 'AMD Radeon RX 7900 XTX');
const ARC = card('00000000_0000d111', '8086', '56a0', 0, 16 * GB - 128 * MB, 16 * GB, '3', '0', 'Intel(R) Arc(TM) A770 Graphics');
const UHD = card('00000000_0000a001', '8086', '9a49', 0, 128 * MB, 8 * GB, '11', '1', 'Intel(R) Iris(R) Xe Graphics');
const RYZEN = card('00000000_0000a002', '1002', '164e', 0, 2 * GB, 14 * GB, '11', '1', 'AMD Radeon(TM) Graphics');
const BASIC = card('00000000_0000b001', '1414', '008c', 2, 0, 16 * GB, '5', '-', 'Microsoft Basic Render Driver');
const one = (line: string): WinAdapter => parseAdapters(line + '\nend\n')[0];

test('a card of any maker is found by name and number, with all of its memory past four gigabytes', () => {
  const all = parseAdapters([UHD, RX, BASIC, 'card\tnonsense', 'something else', 'end'].join('\r\n') + '\r\n');
  assert.equal(all.length, 3);
  const c = chooseCard(all)!;
  assert.deepEqual([c.name, c.vendor, c.device, c.builtIn, c.totalMb, c.luid], ['AMD Radeon RX 7900 XTX', 0x1002, 0x744c, false, 24576, '00000000_0000c5d3']);
  assert.equal(chooseCard(parseAdapters([ARC, UHD].join('\n')))!.name, 'Intel(R) Arc(TM) A770 Graphics');
  assert.equal(chooseCard(parseAdapters([ARC, RX, UHD].join('\n')))!.totalMb, 24576);
  assert.equal(chooseCard(parseAdapters([RX, RX].join('\n')))!.totalMb, 24576);
});

test('remote desktop, virtual and software adapters never count as cards', () => {
  assert.equal(notACard(one(RX)), null);
  for (const no of [BASIC,
    card('00000000_00000001', '10de', '2684', 1, 24 * GB, 16 * GB, '-', '-', 'NVIDIA GeForce RTX 4090'),          // seen through a remote desktop
    card('00000000_00000002', '1414', '008c', 0, 0, 8 * GB, '-', '-', 'Microsoft Remote Display Adapter'),
    card('00000000_00000003', '1414', '5353', 0, 8 * MB, 4 * GB, '3', '-', 'Microsoft Hyper-V Video'),
    card('00000000_00000004', '15ad', '0405', 0, GB, 4 * GB, '3', '0', 'VMware SVGA 3D'),
    card('00000000_00000005', '10de', '2684', 0, 24 * GB, 16 * GB, '129', '0', 'NVIDIA GeForce RTX 4090'),        // lent to a virtual machine
    card('00000000_00000006', 'abcd', '0001', 0, GB, 4 * GB, '-', '-', 'Parsec Virtual Display Adapter'),
    card('00000000_00000007', 'abcd', '0001', 0, GB, 4 * GB, '67', '-', 'USB Screen'),
    card('00000000_00000008', 'abcd', '0001', 0, 0, 0, '-', '-', 'Empty')]) {
    assert.ok(notACard(one(no)), no);
  }
  assert.equal(chooseCard(parseAdapters([BASIC, 'end'].join('\n'))), null);
  assert.equal(chooseCard(parseAdapters('end\n')), null);
});

test('graphics inside the processor are told from a card, also where Windows does not say', () => {
  assert.equal(isBuiltIn(one(UHD)), true);
  assert.equal(isBuiltIn(one(RYZEN)), true);                                    // two gigabytes of its own, and still built in
  assert.equal(isBuiltIn(one(RX)), false);
  assert.equal(isBuiltIn(one(UHD.replace('\t11\t1\t', '\t-\t-\t'))), true);     // small memory of its own
  assert.equal(isBuiltIn(one(RX.replace('\t3\t0\t', '\t-\t-\t'))), false);
  assert.equal(isBuiltIn(one(RYZEN.replace('\t11\t1\t', '\t35\t-\t'))), true);  // a laptop says which of its two it is
  assert.equal(isBuiltIn(one(RX.replace('\t3\t0\t', '\t19\t-\t'))), false);
  const c = chooseCard(parseAdapters(UHD))!;
  assert.deepEqual([c.builtIn, c.totalMb], [true, 8320]);
});

const USAGE = ['dedicated\tluid_0x00000000_0x0000C5D3_phys_0\t2147483648', 'dedicated\tluid_0x00000000_0x0000A001_phys_0\t104857600',
  'shared\tluid_0x00000000_0x0000C5D3_phys_0\t524288000', 'shared\tluid_0x00000000_0x0000A001_phys_0\t1073741824', 'temp\t475', 'end', ''].join('\n');

test('memory in use by all programs is read for the right card among several', () => {
  assert.deepEqual(parseUsage(USAGE, '00000000_0000c5d3'), { dedicated: 2 * GB, shared: 500 * MB, tempC: 47.5 });
  assert.deepEqual(parseUsage(USAGE, '00000000_0000a001'), { dedicated: 100 * MB, shared: GB, tempC: 47.5 });
  assert.equal(parseUsage(USAGE.replace('temp\t475', 'temp\t0'), '00000000_0000c5d3').tempC, null);
  assert.equal(parseUsage(USAGE.replace('temp\t475\n', ''), '00000000_0000c5d3').tempC, null);
  const g = readingOf(chooseCard(parseAdapters(RX))!, parseUsage(USAGE, '00000000_0000c5d3'), 8000);
  assert.deepEqual([g.kind, g.name, g.totalMb, g.usedMb, g.freeMb, g.exact, g.builtIn, g.tempC], ['amd', 'AMD Radeon RX 7900 XTX', 24576, 2048, 22528, true, undefined, 47.5]);
  assert.equal(readingOf(chooseCard(parseAdapters(ARC))!, { dedicated: 0, shared: 0, tempC: null }, 8000).kind, 'intel');
  assert.equal(readingOf(chooseCard(parseAdapters(RX.replace('1002', '10de')))!, { dedicated: 0, shared: 0, tempC: null }, 8000).kind, 'other');
});

test('a card that Windows no longer lists, or a helper that failed, is never answered with a guess', () => {
  assert.throws(() => parseUsage(USAGE, '00000000_0000ffff'), /no longer lists/);
  assert.throws(() => parseUsage('end\n', '00000000_0000c5d3'), /no longer lists/);
  assert.throws(() => parseUsage('error\tException counter c0000bb8\nend\n', '00000000_0000c5d3'), /helper said/);
  assert.throws(() => parseAdapters('error\tDllNotFoundException dxgi.dll\nend\n'), /helper said/);
  assert.throws(() => parseUsage('dedicated\tluid_0x00000000_0x0000C5D3_phys_0\tmany\nend\n', '00000000_0000c5d3'), /no longer lists/);
});

test('built-in graphics never promise more than other programs leave, and are never called exact', () => {
  const c = chooseCard(parseAdapters(UHD))!;
  const g = readingOf(c, parseUsage(USAGE, c.luid), 3000);
  assert.deepEqual([g.kind, g.builtIn, g.exact, g.totalMb, g.freeMb, g.usedMb], ['intel', true, false, 8320, 3028, 5292]);
  assert.match(g.name, /built in/);
  assert.equal(readingOf(c, parseUsage(USAGE, c.luid), 60000).freeMb, 28 + 7168);
});

// A stand-in for the helper program, with the same lines in and out. What it does is steered through a small file.
function standIn() {
  const dir = tmpDir('wincard'), script = path.join(dir, 'helper.mjs'), how = path.join(dir, 'how'), starts = path.join(dir, 'starts');
  fs.writeFileSync(how, 'fine');
  fs.writeFileSync(script, `
import fs from 'node:fs';
import readline from 'node:readline';
const how = () => fs.readFileSync(${JSON.stringify(how)}, 'utf8').trim();
fs.appendFileSync(${JSON.stringify(starts)}, process.argv.slice(2).join(' ') + '\\n');
for await (const line of readline.createInterface({ input: process.stdin })) {
  const h = how();
  if (h === 'silent') continue;
  if (h === 'die' || (h === 'die-unless-plain' && !process.argv.includes('--plain'))) process.exit(3);
  if (h === 'error') { process.stdout.write('error\\tException dxgi 80004005\\nend\\n'); continue; }
  if (line === 'find') process.stdout.write((h === 'moved' ? ${JSON.stringify(RX.replace('c5d3', 'eeee') + '\n')} : ${JSON.stringify(RX + '\n' + BASIC + '\n')}) + 'end\\n');
  else if (h === 'unlisted') process.stdout.write('dedicated\\tluid_0x00000000_0x00000001_phys_0\\t5\\nend\\n');
  else process.stdout.write('dedicated\\tluid_0x00000000_0x0000' + (h === 'moved' ? 'EEEE' : 'C5D3') + '_phys_0\\t' + (h === 'full' ? 3 : 2) * 1024 ** 3 + '\\n' + (line.endsWith(' temp') ? 'temp\\t612\\n' : '') + 'end\\n');
}
`);
  const helper = new CardHelper(async plain => ({ cmd: process.execPath, args: [script, ...(plain ? ['--plain'] : [])] }));
  return { helper, set: (h: string) => fs.writeFileSync(how, h), starts: () => fs.readFileSync(starts, 'utf8').split('\n').slice(0, -1) };
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('one helper answers many questions, and is gone when it is closed', async () => {
  const s = standIn();
  try {
    const c = (await s.helper.find())!;
    assert.equal(c.name, 'AMD Radeon RX 7900 XTX');
    const pid = s.helper.pid!;
    const [a, b] = await Promise.all([s.helper.measure(c), s.helper.measure(c)]);
    assert.deepEqual([a.usedMb, a.freeMb, a.tempC, a.exact], [2048, 22528, 61.2, true]);
    assert.equal(b.usedMb, 2048);
    s.set('full');
    assert.equal((await s.helper.measure(c)).usedMb, 3072);
    assert.equal(s.helper.pid, pid);
    assert.equal(s.starts().length, 1);
    s.helper.close();
    for (let i = 0; i < 50 && alive(pid); i++) await sleep(50);
    assert.equal(alive(pid), false);
    await assert.rejects(s.helper.measure(c), /could not be measured/);
  } finally { s.helper.close(); }
});

test('a helper that dies is started again, and while it gives no answer a found card throws', async () => {
  const s = standIn();
  try {
    const c = (await s.helper.find())!;
    const first = s.helper.pid!;
    s.set('die');
    await assert.rejects(s.helper.measure(c), /could not be measured/);
    s.set('fine');
    assert.equal((await s.helper.measure(c)).usedMb, 2048);
    assert.notEqual(s.helper.pid, first);
    process.kill(s.helper.pid!);
    for (let i = 0; i < 50 && s.helper.pid; i++) await sleep(20);
    assert.equal((await s.helper.measure(c)).usedMb, 2048);
    s.set('error');
    await assert.rejects(s.helper.measure(c), /could not be measured/);
    assert.equal(await s.helper.find(), null);
    s.set('unlisted');
    assert.equal(await s.helper.find(), null);            // listed, but Windows does not count its memory: not a card to plan with
    await assert.rejects(s.helper.measure(c), /could not be measured/);
    // Its driver was replaced and Windows gave the card a new number: the same card is found again.
    s.set('moved');
    assert.equal((await s.helper.measure(c)).usedMb, 2048);
    assert.equal(c.luid, '00000000_0000eeee');
  } finally { s.helper.close(); }
});

test('a helper that does not answer is stopped when its time is up', async () => {
  const s = standIn();
  try {
    await s.helper.ask('find', 5000);
    const pid = s.helper.pid!;
    s.set('silent');
    const t = Date.now();
    await assert.rejects(s.helper.ask('read 00000000_0000c5d3', 300), /in time/);
    assert.ok(Date.now() - t < 2000);
    for (let i = 0; i < 50 && alive(pid); i++) await sleep(50);
    assert.equal(alive(pid), false);
    s.set('fine');
    assert.match(await s.helper.ask('read 00000000_0000c5d3', 5000), /dedicated/);
  } finally { s.helper.close(); }
});

test('the end of a helper that was too slow does not fail the question a new helper already has', async () => {
  const s = standIn();
  try {
    await s.helper.ask('find', 5000);
    const slow = s.helper.pid!;
    s.set('silent');
    const late = s.helper.ask('read 00000000_0000c5d3', 300), next = s.helper.ask('read 00000000_0000c5d3', 5000);
    await assert.rejects(late, /in time/);
    s.set('fine');
    assert.match(await next, /dedicated/);
    assert.notEqual(s.helper.pid, slow);
  } finally { s.helper.close(); }
});

test('a helper that dies over the less usual questions is asked again without them', async () => {
  const s = standIn();
  try {
    s.set('die-unless-plain');
    assert.equal((await s.helper.find())!.name, 'AMD Radeon RX 7900 XTX');
    assert.deepEqual(s.starts(), ['', '--plain']);
  } finally { s.helper.close(); }
});

test('where the helper cannot be made or started there is no card, and soon no more trying', async () => {
  let tries = 0;
  const none = new CardHelper(async () => { tries++; throw new Error('the .NET Framework 4 compiler is missing'); });
  for (let i = 0; i < 6; i++) assert.equal(await none.find(), null);
  assert.equal(tries, 3);
  const blocked = new CardHelper(async () => ({ cmd: path.join(tmpDir('wincard'), 'not-there.exe'), args: [] }));
  assert.equal(await blocked.find(), null);
  assert.equal(blocked.pid, null);
  if (process.platform !== 'win32') assert.equal(await findWindowsCard(), null);
});

test('the helper\'s source is where Atlas looks for it, and never keeps Atlas open', async () => {
  assert.ok(fs.readFileSync(HELPER_SOURCE, 'utf8').includes('GPU Adapter Memory'));
  // A program that asks once and then just ends, with the helper still waiting: it must end by itself.
  const dir = tmpDir('wincard'), script = path.join(dir, 'ends.mjs'), helperScript = path.join(dir, 'h.mjs');
  fs.writeFileSync(helperScript, `import readline from 'node:readline';\nfor await (const l of readline.createInterface({ input: process.stdin })) process.stdout.write('end\\n');\n`);
  fs.writeFileSync(script, `import { CardHelper } from ${JSON.stringify(pathToFileURL(path.resolve('src/core/gpu-windows.ts')).href)};\nconst h = new CardHelper(async () => ({ cmd: process.execPath, args: [${JSON.stringify(helperScript)}] }));\nawait h.ask('find', 5000);\nconsole.log(h.pid);\n`);
  const { execFileSync } = await import('node:child_process');
  const pid = Number(execFileSync(process.execPath, [script], { timeout: 20000, encoding: 'utf8' }).trim());
  assert.ok(pid > 0);
  for (let i = 0; i < 60 && alive(pid); i++) await sleep(50);
  assert.equal(alive(pid), false);
});
