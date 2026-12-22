// Files a brain hands over: their names, how much is kept and for how long, the zip, and who can fetch them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeRig, finished, tmpDir } from './helpers.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import { Handed, LIMITS, attachment, cleanName, makeZip } from '../src/core/handed.ts';
import type { NetAddress } from '../src/core/door.ts';

const MB = 1024 * 1024;
const TS: NetAddress = { address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'test' };
async function withHanded(run: (h: Handed, clock: { t: number }) => void) { const clock = { t: 1_800_000_000_000 }; const h = new Handed(() => clock.t); try { run(h, clock); } finally { h.close(); } }

test('a name from a brain can hold folders, and can never point anywhere else', () => {
  const cases: [string, string][] = [
    ['index.html', 'index.html'], ['site/css/style.css', 'site/css/style.css'], ['site\\index.html', 'site/index.html'], ['./a.txt', 'a.txt'],
    ['../../etc/passwd', 'etc/passwd'], ['a/../b.txt', 'a/b.txt'], ['/etc/passwd', 'etc/passwd'], ['C:\\Windows\\x.txt', 'Windows/x.txt'], ['c:x.txt', 'x.txt'], ['\\\\server\\share\\x.txt', 'server/share/x.txt'],
    ['.\u200b./x.txt', 'x.txt'], ['.. /x.txt', 'x.txt'], ['photo\u202egnp.exe', 'photognp.exe'], ['a\u0000b\n.txt', 'ab.txt'], ['a<b>:"|?*.txt', 'a-b------.txt'], ['x.txt:hidden', 'x.txt-hidden'],
    ['con', '_con'], ['NUL.txt', '_NUL.txt'], ['a/com1.log', 'a/_com1.log'], ['LPT¹', '_LPT¹'], ['console.txt', 'console.txt'], ['name. . .', 'name'], ['.gitignore', '.gitignore'], ['...x', '.x'], ['Übung 日本.txt', 'Übung 日本.txt'],
  ];
  for (const [raw, want] of cases) { assert.equal(cleanName(raw), want, JSON.stringify(raw)); assert.equal(cleanName(want), want, 'cleaning twice changes nothing'); }
  for (const bad of ['', '   ', '..', '../..', '/', 'C:\\', '\u202e', 5, null, 'a/'.repeat(20) + 'b.txt']) assert.throws(() => cleanName(bad), Error, String(bad));
  const long = cleanName('é'.repeat(500) + '.html');
  assert.ok(Buffer.byteLength(long) <= 120 && long.endsWith('.html') && !long.includes('\ufffd'));
  const h = attachment('naïve "x"; y\\é\'.txt');
  assert.match(h, /^attachment; filename="[^"\\]*"; filename\*=UTF-8''[\w.%-]+$/); assert.match(h, /%C3%A9%27\.txt$/);
});

test('files are limited per answer, per person and together, and nobody pushes out somebody else\'s', async () => {
  await withHanded((h, clock) => {
    const first = h.give('j', 'ann', 'a.txt', 'one');
    const again = h.give('j', 'ann', 'A.txt', 'corrected');
    assert.equal(again.id, first.id); assert.equal(again.replaced, true);
    assert.deepEqual(h.list('j', 'ann'), [{ id: first.id, name: 'A.txt', size: 9 }], 'the corrected version takes the place of the first');
    assert.throws(() => h.give('j', 'ann', 'a.txt/b.txt', 'x'), /already a file or a folder/);
    for (let i = 1; i < LIMITS.files; i++) h.give('j', 'ann', `f${i}.txt`, 'x');
    assert.throws(() => h.give('j', 'ann', 'one-more.txt', 'x'), /20 files/);
    h.give('j', 'ann', 'f1.txt', 'still replaced when full');
    assert.throws(() => h.give('big', 'ann', 'a.txt', 'x'.repeat(5 * MB + 1)), /5 MB/);
    assert.throws(() => h.give('big', 'ann', 'a.txt', { not: 'text' }), /must be text/);
  });
  await withHanded((h, clock) => {
    const big = 'x'.repeat(5 * MB);
    const give = (who: string, job: string) => { clock.t++; return h.give(who + job, who, 'big.txt', big); };
    give('bob', '1');
    for (const j of ['1', '2', '3', '4', '5']) give('ann', j);
    assert.deepEqual(['1', '2', '5'].map(j => h.list('ann' + j, 'ann').length), [0, 1, 1], 'over her own share, Ann loses her own oldest');
    assert.equal(h.list('bob1', 'bob').length, 1, 'and Bob loses nothing');
    for (const who of ['bob', 'cat', 'dan', 'eve']) for (const j of ['1', '2', '3', '4']) give(who, j);       // 100 MB in all
    assert.throws(() => give('fay', '1'), /no room/i);
    give('ann', '6');
    assert.equal(h.list('ann2', 'ann').length, 0); assert.equal(h.list('bob1', 'bob').length, 1);
    give('owner', '1');
    assert.equal(h.list('ann3', 'ann').length, 0, 'the owner\'s own file makes room by letting the oldest go');
    clock.t += LIMITS.keepMs + 1;
    assert.equal(h.list('eve4', 'eve').length, 0, 'gone after an hour'); give('fay', '1');
  });
  await withHanded((h, clock) => {
    h.give('j', 'ann', 'a.txt', 'x'); clock.t += LIMITS.keepMs - 10; h.finished('j'); clock.t += 1000;
    assert.equal(h.list('j', 'ann').length, 1, 'the hour starts when the answer is finished');
    h.forget('ann'); assert.equal(h.list('j', 'ann').length, 0);
  });
});

test('the zip opens with the system\'s own program, and its names stay inside', () => {
  const at = new Date(2026, 4, 6, 7, 8, 10).getTime();
  const zip = makeZip([{ name: 'site/index.html', bytes: Buffer.from('<h1>hé</h1>'), at }, { name: 'site/日本.txt', bytes: Buffer.from('two'), at }, { name: '../../up.txt', bytes: Buffer.alloc(0), at }]);
  const dir = tmpDir('zip'), file = path.join(dir, 'a.zip'), out = path.join(dir, 'out');
  try {
    fs.writeFileSync(file, zip); fs.mkdirSync(out);
    if (process.platform === 'win32') execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $env:ZIP_IN -DestinationPath $env:ZIP_OUT'], { env: { ...process.env, ZIP_IN: file, ZIP_OUT: out }, windowsHide: true });
    else if (process.platform === 'darwin') execFileSync('ditto', ['-x', '-k', file, out]);
    else execFileSync('python3', ['-m', 'zipfile', '-e', file, out]);
    assert.equal(fs.readFileSync(path.join(out, 'site', 'index.html'), 'utf8'), '<h1>hé</h1>');
    assert.equal(fs.readFileSync(path.join(out, 'site', '日本.txt'), 'utf8'), 'two');
    assert.equal(fs.readFileSync(path.join(out, 'up.txt'), 'utf8'), '');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an invited person gets files through the door, and nobody else can fetch them', async () => {
  const rig = await makeRig(); const port = await freePort();
  try {
    rig.core.door.nets = () => [TS];
    const link = (await rig.core.door.set({ mode: 'tailscale', port })).link;
    const join = async (name: string, pc = false) => {
      const inv = rig.core.people.invite({ name, pc });
      const r = await fetch(link + 'api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: inv.code, pool: pc }) });
      const key = (await r.json() as any).key; assert.ok(key);
      return (p: string, body?: unknown) => fetch(link + p, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + key, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    };
    const ann = await join('Ann'), bob = await join('Bob'), pc = await join('Other PC', true);
    const ask = async (as: typeof ann, content: string) => { const j = await (await as('api/chat', { brainId: rig.text2, messages: [{ role: 'user', content }] })).json() as any; assert.ok(j.id, JSON.stringify(j)); await finished(rig.core, j.id); return (await as('api/jobs/' + j.id)).json() as any; };

    const j = await ask(ann, 'use give_file {"name":"../site/größe.html","content":"<script>1</script>"} then use give_file {"name":"site/a.txt","content":"hi"}');
    assert.equal(j.result, 'ok');
    assert.deepEqual(j.files.map((f: any) => [f.name, f.size]), [['site/größe.html', 18], ['site/a.txt', 2]]);
    assert.match(rig.core.jobs.get(j.id)!.messages![0].content, /give_file/, 'the brain is told it can hand files over');
    const url = `api/jobs/${j.id}/files/${j.files[0].id}`, zipUrl = `api/jobs/${j.id}/files.zip`;
    const got = await ann(url);
    assert.equal(got.status, 200); assert.equal(await got.text(), '<script>1</script>');
    assert.equal(got.headers.get('content-disposition'), 'attachment; filename="gr__e.html"; filename*=UTF-8\'\'gr%C3%B6%C3%9Fe.html');
    assert.equal(got.headers.get('content-type'), 'application/octet-stream'); assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(got.headers.get('cache-control'), 'no-store'); assert.match(got.headers.get('content-security-policy') ?? '', /^sandbox/);
    const zip = await ann(zipUrl);
    assert.match(zip.headers.get('content-disposition') ?? '', /filename="site\.zip"/); assert.equal(Buffer.from(await zip.arrayBuffer()).readUInt32LE(0), 0x04034b50);

    for (const p of [url, zipUrl]) { assert.equal((await bob(p)).status, 404); assert.equal((await fetch(link + p)).status, 401); }
    const mine = (p: string) => fetch(rig.core.url + '/' + p, { headers: { Authorization: 'Bearer ' + rig.core.token } });
    assert.equal((await mine(url)).status, 404, 'what a guest was given is the guest\'s'); assert.deepEqual((await (await mine('api/jobs/' + j.id)).json() as any).files, []);
    assert.equal((await ann(`api/jobs/${j.id}/files/0000000000000000`)).status, 404);

    // Another PC is not offered the tool: its own Atlas writes files there.
    const p = await ask(pc, 'use give_file {"name":"a.txt","content":"hi"}');
    assert.deepEqual(p.files, []); assert.ok(!rig.core.jobs.get(p.id)!.messages!.some(m => m.role === 'system'));

    // The owner's own screens, and where no download can be shown.
    const own = await (await fetch(rig.core.url + '/api/chat', { method: 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ brainId: rig.text2, tools: true, messages: [{ role: 'user', content: 'use give_file {"name":"a.txt","content":"hi"}' }] }) })).json() as any;
    await finished(rig.core, own.id);
    const view = await (await mine('api/jobs/' + own.id)).json() as any;
    assert.equal(view.files[0].name, 'a.txt'); assert.equal(await (await mine(`api/jobs/${own.id}/files/${view.files[0].id}`)).text(), 'hi'); assert.equal((await mine(`api/jobs/${own.id}/files.zip`)).status, 200);
    const names = (space: string, workspaceId?: string) => rig.core.tools.offer({ userId: 'owner', isOwner: true, space, workspaceId, signal: new AbortController().signal }).map(t => t.name);
    assert.ok(names('dashboard').includes('give_file')); assert.ok(!names('chat:room').includes('give_file')); assert.ok(!names('dashboard', 'w').includes('give_file'));

    // Removing a person lets their files go.
    rig.core.people.remove(rig.core.jobs.get(j.id)!.userId);
    assert.equal(rig.core.handed.list(j.id, rig.core.jobs.get(j.id)!.userId).length, 0);
  } finally { await rig.close(); }
});
