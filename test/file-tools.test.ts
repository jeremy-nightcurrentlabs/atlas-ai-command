// File tools: what a brain uses to look at and change files in the owner's workspaces.
import test from 'node:test';
import { LEFT } from '../src/core/toolbox.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeRig, tmpDir, until, type Rig } from './helpers.ts';

const hasGit = (() => { try { execFileSync('git', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
Object.assign(process.env, { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid' });

const LOOK = ['list_workspaces', 'list_files', 'read_file', 'search_files', 'file_history', 'show_changes'];
const CHANGE = ['write_file', 'edit_file', 'make_folder', 'rename_file', 'delete_file', 'save_version'];
const owner = (workspaceId?: string) => ({ userId: 'owner', isOwner: true, space: 'test', signal: new AbortController().signal, workspaceId });
let n = 0;
const use = (rig: Rig, name: string, args: Record<string, unknown> = {}, ctx = owner()) => rig.core.tools.call({ id: String(++n), name, args }, ctx);

function project() {
  const dir = tmpDir('files');
  fs.mkdirSync(path.join(dir, 'src')); fs.mkdirSync(path.join(dir, 'notes'));
  fs.writeFileSync(path.join(dir, 'README.md'), '# Garden club\n\nA small site about tulips.\n');
  fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'const flower = "tulip";\nconsole.log(flower);\nconsole.log("done");\n');
  fs.writeFileSync(path.join(dir, 'notes', 'windows.txt'), 'first line\r\nsecond line\r\nthird line\r\n');
  fs.writeFileSync(path.join(dir, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]));
  fs.writeFileSync(path.join(dir, 'data.bin'), Buffer.from([1, 2, 0, 0, 3]));
  fs.writeFileSync(path.join(dir, '.env'), 'PASSWORD=tulip-secret\n');
  fs.writeFileSync(path.join(dir, 'secrets.json'), '{"key":"tulip-secret"}\n');
  return dir;
}
/** A rig with one workspace called garden-club-site. With `allow`, the change tools run without asking. */
async function setup(o: { write?: boolean; allow?: boolean } = {}) {
  const rig = await makeRig();
  const dir = project();
  const w = rig.core.workspaces.add(dir, o.write !== false, 'garden-club-site');
  if (o.allow !== false) for (const t of CHANGE) rig.core.tools.setPolicy(t, 'allow');
  return { rig, dir, w };
}

test('the file tools are offered to the owner\'s brain only, and changes are asked about unless the owner chose otherwise', async () => {
  const { rig, dir } = await setup({ allow: false });
  try {
    const tools = rig.core.tools;
    const offered = tools.offer(owner()).map(t => t.name);
    for (const name of [...LOOK, ...CHANGE]) assert.ok(offered.includes(name), `${name} is offered to the owner`);
    for (const name of [...LOOK, ...CHANGE]) { const d = tools.get(name)!; assert.equal(d.group, 'Files'); assert.equal(d.risk, LOOK.includes(name) ? 'look' : 'change'); assert.ok(d.description.length > 60, `${name} says when to use it`); }
    const guest = { ...owner(), userId: 'sam', isOwner: false };
    assert.deepEqual(tools.offer(guest).filter(t => t.group === 'Files'), [], 'a person who is not the owner is offered none of them');
    assert.equal((await use(rig, 'read_file', { workspace: 'garden-club-site', path: 'README.md' }, guest)).ok, false);

    // Looking needs no approval. A change waits for the owner, who is told exactly what it is.
    assert.equal((await use(rig, 'read_file', { workspace: 'garden-club-site', path: 'README.md' })).ok, true);
    const asked = use(rig, 'write_file', { workspace: 'garden-club-site', path: 'notes/plan.md', content: 'one\ntwo\n' });
    await until(() => tools.approvals().length === 1, 5000, 'the owner to be asked');
    assert.equal(tools.approvals()[0].summary, 'Write the file "notes/plan.md" in "garden-club-site" (2 lines). This creates a new file.');
    assert.ok(!fs.existsSync(path.join(dir, 'notes', 'plan.md')), 'nothing is written before the answer');
    tools.answer(tools.approvals()[0].id, false);
    assert.match((await asked).text, /did not approve/);
    assert.ok(!fs.existsSync(path.join(dir, 'notes', 'plan.md')));
    const again = use(rig, 'write_file', { workspace: 'garden-club-site', path: 'README.md', content: 'new\n' });
    await until(() => tools.approvals().length === 1, 5000, 'the owner to be asked');
    assert.equal(tools.approvals()[0].summary, 'Write the file "README.md" in "garden-club-site" (1 line). This replaces the file that is there now. A copy of it is kept.');
    tools.answer(tools.approvals()[0].id, true);
    assert.equal((await again).ok, true);
    assert.equal(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), 'new\n');

    // What the owner is shown for the other changes.
    const sum = (name: string, args: Record<string, unknown>) => tools.get(name)!.summary!({ workspace: 'garden-club-site', ...args }, owner());
    assert.match(sum('edit_file', { path: 'src/app.js', find: 'a\nb', replace: 'c' }), /^Change the file "src\/app\.js" in "garden-club-site": replace 2 lines of text with 1 line\./);
    assert.equal(sum('make_folder', { path: 'notes/old' }), 'Make the folder "notes/old" in "garden-club-site".');
    assert.equal(sum('rename_file', { from: 'README.md', to: 'docs/README.md' }), 'Rename "README.md" to "docs/README.md" in "garden-club-site".');
    assert.equal(sum('delete_file', { path: 'src/app.js' }), 'Delete the file "src/app.js" from "garden-club-site". A copy is kept, so it can be put back.');
    assert.equal(sum('delete_file', { path: 'src' }), 'Delete the folder "src" and everything in it from "garden-club-site". A copy is kept, so it can be put back.');
    assert.equal(sum('save_version', { message: 'Add the plan' }), 'Save a version of everything changed in "garden-club-site", with the note: "Add the plan".');
  } finally { await rig.close(); }
});

test('a brain can find its way around: workspaces, folders, files and a search', async () => {
  const { rig, dir, w } = await setup();
  try {
    const none = await makeRig();
    try { assert.match((await use(none, 'list_workspaces')).text, /No workspace has been added yet/); } finally { await none.close(); }
    const look = rig.core.workspaces.add(tmpDir('reference'), false, 'reference-notes');
    const list = await use(rig, 'list_workspaces');
    assert.match(list.text, /"garden-club-site" \(id \w+\): files may be looked at and changed/);
    assert.match(list.text, /"reference-notes" \(id \w+\): look only/);
    assert.ok(!list.text.includes(dir), 'where the folder is on the PC is not told');

    // The workspace may be named by its name in any capitals, by its id, or left out when the request is about one.
    const top = await use(rig, 'list_files', { workspace: 'Garden-Club-Site' });
    assert.equal(top.ok, true, top.text);
    assert.match(top.text, /^The top folder of "garden-club-site" holds 7 items:/);
    const rows = top.text.split('\n').slice(1);
    assert.deepEqual(rows.slice(0, 2), ['folder  notes/', 'folder  src/'], 'folders come first');
    assert.ok(rows.includes(`file    README.md  (${fs.statSync(path.join(dir, 'README.md')).size} bytes)`), top.text);
    assert.ok(rows.some(r => /^file {4}\.env .*private: cannot be read/.test(r)));
    assert.equal((await use(rig, 'list_files', { workspace: w.id, path: 'src' })).text, `The folder src of "garden-club-site" holds 1 item:\nfile    src/app.js  (${fs.statSync(path.join(dir, 'src', 'app.js')).size} bytes)`);
    assert.match((await use(rig, 'list_files', {}, owner(w.id))).text, /^The top folder of "garden-club-site"/);
    const unknown = await use(rig, 'list_files', { workspace: 'allotment' });
    assert.equal(unknown.ok, false); assert.match(unknown.text, /no workspace called "allotment".*The workspaces are: "garden-club-site", "reference-notes"\./);
    const unnamed = await use(rig, 'list_files');
    assert.equal(unnamed.ok, false); assert.match(unnamed.text, /Say which workspace\. The workspaces are/);
    assert.match((await use(rig, 'list_files', { workspace: look.id })).text, /holds 0 items\./);

    // A folder with a great many files is cut at 500, and says so.
    fs.mkdirSync(path.join(dir, 'many'));
    for (let i = 0; i < 520; i++) fs.writeFileSync(path.join(dir, 'many', `f${String(i).padStart(3, '0')}.txt`), '');
    const many = await use(rig, 'list_files', { workspace: w.id, path: 'many' });
    assert.equal(many.text.split('\n').filter(l => l.startsWith('file')).length, 500);
    assert.match(many.text, /Only the first 500 are shown/);

    const found = await use(rig, 'search_files', { workspace: w.id, query: 'TULIP' });
    assert.match(found.text, /src\/app\.js:1: const flower = "tulip";/);
    assert.match(found.text, /README\.md:3: A small site about tulips\./);
    assert.ok(!found.text.includes('tulip-secret'), 'private files are not searched');
    assert.match((await use(rig, 'search_files', { workspace: w.id, query: 'app.js' })).text, /Files with it in their name:\n- src\/app\.js/);
    assert.match((await use(rig, 'search_files', { workspace: w.id, query: 'daffodil' })).text, /Nothing in "garden-club-site" matches "daffodil"/);
    assert.equal((await use(rig, 'search_files', { workspace: w.id, query: 'x' })).ok, false);
  } finally { await rig.close(); }
});

test('a file is read as numbered lines, in parts when it is long, and private or non-text files are refused', async () => {
  const { rig, dir, w } = await setup();
  try {
    const read = (args: Record<string, unknown>) => use(rig, 'read_file', { workspace: w.id, ...args });
    assert.equal((await read({ path: 'src/app.js' })).text, 'src/app.js in "garden-club-site", lines 1 to 3 of 3:\n1: const flower = "tulip";\n2: console.log(flower);\n3: console.log("done");');
    assert.equal((await read({ path: 'src/app.js', fromLine: 2, toLine: 2 })).text, 'src/app.js in "garden-club-site", line 2 of 3:\n2: console.log(flower);');
    assert.match((await read({ path: 'notes/windows.txt', fromLine: 2 })).text, /lines 2 to 3 of 3:\n2: second line\n3: third line$/);
    assert.match((await read({ path: 'src/app.js', fromLine: 9 })).text, /has only 3 lines/);
    assert.equal((await read({ path: 'src/app.js', fromLine: 0 })).ok, false);
    assert.equal((await read({ path: 'src/app.js', fromLine: 3, toLine: 2 })).ok, false);
    assert.equal((await read({ path: 'src/app.js', fromLine: 'two' })).ok, false);

    // Files that usually hold passwords are never handed over, whatever way the name is written.
    for (const p of ['.env', './.env', '.ENV', '.env/', 'secrets.json', 'src/../.env']) {
      const r = await read({ path: p });
      assert.equal(r.ok, false, p); assert.ok(!r.text.includes('tulip-secret'), p);
    }
    assert.match((await read({ path: '.env' })).text, /usually holds passwords or keys\. Files like that are never handed to a brain/);
    // A link with a harmless name that points at a private file is the private file.
    let linked = true; try { fs.symlinkSync(path.join(dir, '.env'), path.join(dir, 'settings.txt'), 'file'); } catch { linked = false; }
    if (linked) { const r = await read({ path: 'settings.txt' }); assert.equal(r.ok, false); assert.match(r.text, /never handed to a brain/); fs.rmSync(path.join(dir, 'settings.txt')); }

    // On Windows a file also answers to a shortened name. That is still the private file.
    const short = 'SECRET~1.JSO';
    if (process.platform === 'win32' && fs.existsSync(path.join(dir, short))) { const r = await read({ path: short }); assert.equal(r.ok, false); assert.ok(!r.text.includes('tulip-secret')); assert.match(r.text, /never handed to a brain/); }

    // Pictures and other files that are not text.
    const pic = await read({ path: 'logo.png' });
    assert.equal(pic.ok, false); assert.match(pic.text, /is a picture, not text/);
    const bin = await read({ path: 'data.bin' });
    assert.equal(bin.ok, false); assert.match(bin.text, /not a text file/);
    assert.equal((await read({ path: 'src' })).ok, false);
    assert.match((await read({ path: 'missing.txt' })).text, /not found/);

    // Nothing outside the workspace can be reached.
    const outside = tmpDir('outside'); fs.writeFileSync(path.join(outside, 'private.txt'), 'not yours');
    for (const p of ['../' + path.basename(outside) + '/private.txt', path.join(outside, 'private.txt'), 'src/../../private.txt']) {
      const r = await read({ path: p });
      assert.equal(r.ok, false, p); assert.match(r.text, /outside the workspace|not found/, p);   /* on Linux and macOS a path starting with "/" is read as inside the workspace, where it does not exist */ assert.ok(!r.text.includes('not yours'));
    }
    let junction = true; try { fs.symlinkSync(outside, path.join(dir, 'way-out'), 'junction'); } catch { junction = false; }
    if (junction) {
      const r = await read({ path: 'way-out/private.txt' });
      assert.equal(r.ok, false); assert.match(r.text, /leads outside the workspace/);
      const wr = await use(rig, 'write_file', { workspace: w.id, path: 'way-out/new.txt', content: 'x' });
      assert.equal(wr.ok, false); assert.ok(!fs.existsSync(path.join(outside, 'new.txt')));
    }
    // the note that stands for left out text is never written into a file
    for (const [tool, args] of [['write_file', { path: 'copied.txt', content: `x\n${LEFT}` }], ['edit_file', { path: 'README.md', find: 'x', replace: LEFT }]] as const) assert.match((await use(rig, tool, { workspace: w.id, ...args })).text, /Nothing was written, because the text has the note/);
    for (const [tool, args] of [['write_file', { path: '../escape.txt', content: 'x' }], ['delete_file', { path: '../' + path.basename(outside) }], ['rename_file', { from: 'README.md', to: '../README.md' }], ['make_folder', { path: '../made' }], ['list_files', { path: '..' }]] as const) {
      const r = await use(rig, tool, { workspace: w.id, ...args });
      assert.equal(r.ok, false, tool); assert.match(r.text, /outside the workspace/, tool);
    }
    assert.ok(fs.existsSync(path.join(outside, 'private.txt')) && fs.existsSync(path.join(dir, 'README.md')));

    // A long file is cut, with the line to continue from.
    fs.writeFileSync(path.join(dir, 'long.txt'), Array.from({ length: 9000 }, (_, i) => `r${i + 1}`).join('\n') + '\n');
    const long = await read({ path: 'long.txt' });
    assert.match(long.text, /lines 1 to 4000 of 9000:/);
    assert.match(long.text, /\n4000: r4000\n\[Cut here because it is long\. Lines 4001 to 9000 were left out: ask again with "fromLine" set to 4001\.\]$/);
    assert.match((await read({ path: 'long.txt', fromLine: 8999 })).text, /lines 8999 to 9000 of 9000:\n8999: r8999\n9000: r9000$/);
    fs.writeFileSync(path.join(dir, 'wide.txt'), Array.from({ length: 2000 }, () => 'w'.repeat(99)).join('\n') + '\n');
    const wide = await read({ path: 'wide.txt' });
    assert.ok(wide.text.length < 60_000, 'the whole answer, with its note, fits in what a brain is handed');
    const m = /Lines (\d+) to 2000 were left out: ask again with "fromLine" set to (\d+)\.\]$/.exec(wide.text);
    assert.ok(m && m[1] === m[2] && Number(m[1]) > 400);
  } finally { await rig.close(); }
});

test('files can be written, changed, renamed and deleted, and an earlier version is always kept', async () => {
  const { rig, dir, w } = await setup();
  try {
    const at = (p: string) => path.join(dir, p);
    const made = await use(rig, 'write_file', { workspace: w.id, path: 'notes/2025/plan.md', content: 'Plant bulbs\nWater them\n' });
    assert.equal(made.text, 'Created the file notes/2025/plan.md in "garden-club-site" (2 lines).');
    assert.equal(fs.readFileSync(at('notes/2025/plan.md'), 'utf8'), 'Plant bulbs\nWater them\n');
    const replaced = await use(rig, 'write_file', { path: 'notes/2025/plan.md', content: 'Plant more bulbs\n' }, owner(w.id));
    assert.equal(replaced.text, 'Replaced the file notes/2025/plan.md in "garden-club-site" (1 line). A copy of the earlier version is kept.');
    assert.equal(rig.core.workspaces.kept(w.id).length, 1);
    assert.equal((await use(rig, 'write_file', { workspace: w.id, path: 'x.txt', content: 5 })).ok, false);
    assert.equal((await use(rig, 'write_file', { workspace: w.id, path: 'a/'.repeat(80) + 'x.txt', content: 'x' })).ok, false, 'a path too long to show the owner whole is refused');

    // edit_file: the text to find must be there exactly once.
    const edit = (args: Record<string, unknown>) => use(rig, 'edit_file', { workspace: w.id, path: 'src/app.js', ...args });
    const before = fs.readFileSync(at('src/app.js'), 'utf8');
    const zero = await edit({ find: 'daffodil', replace: 'rose' });
    assert.equal(zero.ok, false); assert.match(zero.text, /is not in src\/app\.js\. Nothing was changed/);
    const twice = await edit({ find: 'console.log', replace: 'print' });
    assert.equal(twice.ok, false); assert.match(twice.text, /is in src\/app\.js 2 times/);
    assert.equal(fs.readFileSync(at('src/app.js'), 'utf8'), before);
    const once = await edit({ find: 'console.log(flower);', replace: 'console.log("$& a " + flower);' });
    assert.equal(once.text, 'Changed src/app.js in "garden-club-site" at line 2. A copy of the earlier version is kept.');
    assert.equal(fs.readFileSync(at('src/app.js'), 'utf8'), 'const flower = "tulip";\nconsole.log("$& a " + flower);\nconsole.log("done");\n');
    assert.equal((await edit({ find: '', replace: 'x' })).ok, false);
    // A file with Windows line endings keeps them, though the brain writes plain line ends.
    const win = await use(rig, 'edit_file', { workspace: w.id, path: 'notes/windows.txt', find: 'first line\nsecond line', replace: 'line one\nline two' });
    assert.equal(win.ok, true, win.text);
    assert.equal(fs.readFileSync(at('notes/windows.txt'), 'utf8'), 'line one\r\nline two\r\nthird line\r\n');
    // What is in a private file is not even answered with a count.
    const priv = await use(rig, 'edit_file', { workspace: w.id, path: '.env', find: 'tulip-secret', replace: 'x' });
    assert.equal(priv.ok, false); assert.match(priv.text, /never handed to a brain/);
    assert.equal(fs.readFileSync(at('.env'), 'utf8'), 'PASSWORD=tulip-secret\n');
    assert.equal((await use(rig, 'edit_file', { workspace: w.id, path: 'data.bin', find: 'a', replace: 'b' })).ok, false);

    assert.equal((await use(rig, 'make_folder', { workspace: w.id, path: 'pictures/spring' })).text, 'Made the folder pictures/spring in "garden-club-site".');
    assert.ok(fs.statSync(at('pictures/spring')).isDirectory());
    assert.equal((await use(rig, 'make_folder', { workspace: w.id, path: 'pictures/spring' })).ok, false);

    assert.equal((await use(rig, 'rename_file', { workspace: w.id, from: 'README.md', to: 'docs/about.md' })).text, 'Renamed README.md to docs/about.md in "garden-club-site".');
    assert.ok(!fs.existsSync(at('README.md')) && fs.existsSync(at('docs/about.md')));
    assert.equal((await use(rig, 'rename_file', { workspace: w.id, from: 'docs/about.md', to: 'src/app.js' })).ok, false, 'nothing is overwritten by a rename');
    // A private file is not given a harmless name, which would let it be read.
    const sly = await use(rig, 'rename_file', { workspace: w.id, from: '.env', to: 'env.txt' });
    assert.equal(sly.ok, false); assert.match(sly.text, /not renamed by a brain/); assert.ok(fs.existsSync(at('.env')));

    const kept = rig.core.workspaces.kept(w.id).length;
    assert.equal((await use(rig, 'delete_file', { workspace: w.id, path: 'docs/about.md' })).text, 'Deleted docs/about.md from "garden-club-site". A copy is kept, so the owner can put it back.');
    assert.ok(!fs.existsSync(at('docs/about.md')));
    const copies: any[] = rig.core.workspaces.kept(w.id);
    assert.equal(copies.length, kept + 1); assert.equal(copies[0].path, 'docs/about.md'); assert.equal(copies[0].why, 'deleted');
    assert.equal((await use(rig, 'delete_file', { workspace: w.id, path: 'docs/about.md' })).ok, false);

    // A setting the tool does not have, or one of the wrong kind, is refused before anything happens.
    assert.equal((await use(rig, 'delete_file', { workspace: w.id, path: 'src', force: true })).ok, false);
    assert.ok(fs.existsSync(at('src/app.js')));
  } finally { await rig.close(); }
});

test('nothing is changed in a look-only workspace, and the owner is not asked about it', async () => {
  const { rig, dir, w } = await setup({ write: false, allow: false });
  try {
    const tools = rig.core.tools;
    // While no workspace allows changes, the change tools are not offered at all.
    const offered = tools.offer(owner()).map(t => t.name);
    for (const name of CHANGE) assert.ok(!offered.includes(name), `${name} is not offered`);
    for (const name of LOOK) assert.ok(offered.includes(name), `${name} is still offered`);
    const tries: [string, Record<string, unknown>][] = [['write_file', { path: 'new.txt', content: 'x' }], ['edit_file', { path: 'src/app.js', find: 'tulip', replace: 'rose' }], ['make_folder', { path: 'made' }],
      ['rename_file', { from: 'README.md', to: 'ABOUT.md' }], ['delete_file', { path: 'README.md' }], ['save_version', { message: 'x' }]];
    for (const [name, args] of tries) {
      const r = await use(rig, name, { workspace: w.id, ...args });
      assert.equal(r.ok, false, name); assert.equal(tools.approvals().length, 0, `${name} did not ask the owner`);
    }
    // With another workspace that does allow changes, the tools are there, and still refuse for the look-only one.
    rig.core.workspaces.add(tmpDir('other'), true, 'other-project');
    for (const name of CHANGE) tools.setPolicy(name, 'allow');
    for (const [name, args] of tries) {
      const r = await use(rig, name, { workspace: w.id, ...args });
      assert.equal(r.ok, false, name); assert.match(r.text, /look only/, name);
    }
    assert.match(tools.get('write_file')!.summary!({ workspace: w.id, path: 'new.txt', content: 'x' }, owner()), /"garden-club-site" is set to look only, so this will be refused/);
    assert.ok(!fs.existsSync(path.join(dir, 'new.txt')) && !fs.existsSync(path.join(dir, 'made')) && fs.existsSync(path.join(dir, 'README.md')));
    assert.match(fs.readFileSync(path.join(dir, 'src', 'app.js'), 'utf8'), /tulip/);
    assert.equal((await use(rig, 'read_file', { workspace: w.id, path: 'README.md' })).ok, true, 'looking still works');
  } finally { await rig.close(); }
});

test('a brain can see what changed since the last saved version, and save a new one', { skip: !hasGit && 'git is not installed here' }, async () => {
  const { rig, dir, w } = await setup();
  try {
    const none = await use(rig, 'file_history', { workspace: w.id });
    assert.match(none.text, /no version history yet/);
    assert.match((await use(rig, 'show_changes', { workspace: w.id, path: 'README.md' })).text, /no version history yet/);
    const inside = (id: string) => rig.core.tools.offer({ userId: 'owner', isOwner: true, jobId: 'x', space: 'workspace', signal: new AbortController().signal, workspaceId: id } as any).filter((t: any) => ['file_history', 'show_changes', 'save_version'].includes(t.name)).length;
    assert.equal(inside(w.id), 0, 'nothing is offered, and the owner is not asked, where it can only fail');
    const early = await use(rig, 'save_version', { workspace: w.id, message: 'First' });
    assert.equal(early.ok, false); assert.match(early.text, /no version history yet/);

    await rig.core.workspaces.gitDo(w.id, { action: 'start' });
    fs.writeFileSync(path.join(dir, '.gitignore'), '.env\nsecrets.json\n');
    assert.equal(inside(w.id), 3);
    const first = await use(rig, 'file_history', { workspace: w.id });
    assert.match(first.text, /^"garden-club-site" is on the branch main\.\n\d+ files changed since the last saved version:/);
    assert.match(first.text, /- new: README\.md/); assert.match(first.text, /- new: src\/app\.js/);

    const saved = await use(rig, 'save_version', { workspace: w.id, message: 'Start the garden club site' });
    assert.equal(saved.ok, true, saved.text);
    assert.match(saved.text, /^Saved a version of \d+ changed files in "garden-club-site" with the note "Start the garden club site"\.$/);
    assert.equal((await rig.core.workspaces.gitLog(w.id))[0].subject, 'Start the garden club site');
    assert.match((await use(rig, 'file_history', { workspace: w.id })).text, /Nothing has changed since the last saved version/);
    assert.match((await use(rig, 'save_version', { workspace: w.id, message: 'Again' })).text, /there was nothing to save/);
    assert.match((await use(rig, 'show_changes', { workspace: w.id, path: 'README.md' })).text, /has not changed since the last saved version/);

    await use(rig, 'edit_file', { workspace: w.id, path: 'src/app.js', find: '"tulip"', replace: '"rose"' });
    await use(rig, 'delete_file', { workspace: w.id, path: 'README.md' });
    await use(rig, 'write_file', { workspace: w.id, path: 'notes/plan.md', content: 'Plant bulbs\n' });
    const now = await use(rig, 'file_history', { workspace: w.id });
    assert.match(now.text, /3 files changed/); assert.match(now.text, /- changed: src\/app\.js/); assert.match(now.text, /- deleted: README\.md/); assert.match(now.text, /- new: notes\/plan\.md/);
    const diff = await use(rig, 'show_changes', { workspace: w.id, path: 'src/app.js' });
    assert.match(diff.text, /^Changes in src\/app\.js in "garden-club-site" since the last saved version:/);
    assert.match(diff.text, /\n-const flower = "tulip";/); assert.match(diff.text, /\n\+const flower = "rose";/);
    assert.match((await use(rig, 'show_changes', { workspace: w.id, path: 'notes/plan.md' })).text, /\n\+Plant bulbs/);

    // The changes in a private file are not shown either.
    fs.writeFileSync(path.join(dir, '.gitignore'), '');
    const priv = await use(rig, 'show_changes', { workspace: w.id, path: '.env' });
    assert.equal(priv.ok, false); assert.ok(!priv.text.includes('tulip-secret')); assert.match(priv.text, /never handed to a brain/);

    // A very long set of changes is cut, and says so.
    fs.writeFileSync(path.join(dir, 'big.txt'), Array.from({ length: 9000 }, (_, i) => `row ${i + 1}`).join('\n') + '\n');
    const big = await use(rig, 'show_changes', { workspace: w.id, path: 'big.txt' });
    assert.ok(big.text.length <= 60_000); assert.match(big.text, /\[Cut here because it is long\. The rest of the changes were left out\.\]$/);

    assert.equal((await use(rig, 'save_version', { workspace: w.id, message: 'x'.repeat(201) })).ok, false);
    assert.equal((await use(rig, 'save_version', { workspace: w.id, message: 'two\nlines' })).ok, false);
  } finally { await rig.close(); }
});
