// The only program that opens the files of one folder the owner gave to Atlas. It is started for that folder alone, and Node itself refuses
// it everything else: other folders, other programs, and changes when the folder is look only (see rooms/fs.ts for the whole picture).
// What Node does not do is checked here: a link inside the folder that leads out of it is not followed.
//
// Two kinds: 'room' for a folder of the owner, and 'look' for choosing one, which sees names everywhere and can open no file.
import fs from 'node:fs';
import path from 'node:path';
import type { Answer, Ask } from './said.ts';

const [kind, root] = process.argv.slice(2) as ['room' | 'look', string];
const WIN = process.platform === 'win32';
const fold = (p: string) => (WIN ? p.toLowerCase() : p);
const inside = (p: string) => { const r = path.relative(fold(realRoot), fold(p)); return r === '' || (r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r)); };
let realRoot = root; try { realRoot = fs.realpathSync.native(root); } catch { /* it is not there now */ }

const refused = (p: string) => Object.assign(new Error(`EACCES: permission denied, '${p}' leads outside the folder`), { code: 'EACCES', errno: -13, path: p });
/** Where a name really is, when it or the folders above it may not be there yet. */
function place(p: string, depth = 0): string {
  if (depth > 40) throw refused(p);
  try { return fs.realpathSync.native(p); } catch { /* not there, or a link that leads nowhere */ }
  let link: string | null = null; try { link = fs.readlinkSync(p); } catch { /* no link */ }
  if (link !== null) return place(path.resolve(path.dirname(p), link), depth + 1);
  const up = path.dirname(p); return up === p ? p : path.join(place(up, depth + 1), path.basename(p));
}
/** The file itself is opened: where it really is counts. */
const through = (p: unknown) => { if (typeof p === 'string' && !inside(place(path.resolve(p)))) throw refused(p); };
/** Only the name is used (a link stays a link): the folder it stands in counts. */
const named = (p: unknown) => { if (typeof p !== 'string') return; const f = path.resolve(p); if (fold(f) !== fold(path.resolve(root)) && !inside(place(path.dirname(f)))) throw refused(p); };

// Which of its words are paths, and how each is looked at.
const ROOM: Record<string, ((p: unknown) => void)[]> = {
  existsSync: [], realpathSync: [], 'realpathSync.native': [],            // they tell where a link leads and what is there, and open nothing
  statSync: [], accessSync: [through], readdirSync: [through], readFileSync: [through], writeFileSync: [through], appendFileSync: [through], truncateSync: [through],
  openSync: [through], mkdirSync: [through], mkdtempSync: [through], chmodSync: [through], utimesSync: [through], statfsSync: [through], copyFileSync: [through, through],
  lstatSync: [named], readlinkSync: [named], rmSync: [named], rmdirSync: [named], unlinkSync: [named], renameSync: [named, named],
  readSync: [], writeSync: [], closeSync: [], fstatSync: [], fsyncSync: [], ftruncateSync: [],
};
const LOOK = new Set(['existsSync', 'accessSync', 'realpathSync', 'realpathSync.native', 'statSync', 'lstatSync', 'readdirSync']);

/** What cannot travel as it is: what a file is, and the names in a folder. */
function packed(r: any): unknown {
  if (r instanceof fs.Dirent) return { dirent: [r.name, r.parentPath, kindOf(r)] };
  if (Array.isArray(r) && r[0] instanceof fs.Dirent) return { dirents: r.map((e: fs.Dirent) => [e.name, e.parentPath, kindOf(e)]) };
  if (r && typeof r === 'object' && typeof r.isFile === 'function') return { stats: Object.fromEntries(Object.entries(r).filter(([, v]) => typeof v === 'number' || typeof v === 'bigint')), big: typeof r.size === 'bigint' };
  return { plain: r };
}
const C = fs.constants;
const kindOf = (e: fs.Dirent) => (e.isFile() ? C.UV_DIRENT_FILE : e.isDirectory() ? C.UV_DIRENT_DIR : e.isSymbolicLink() ? C.UV_DIRENT_LINK : e.isFIFO() ? C.UV_DIRENT_FIFO : e.isSocket() ? C.UV_DIRENT_SOCKET : e.isCharacterDevice() ? C.UV_DIRENT_CHAR : e.isBlockDevice() ? C.UV_DIRENT_BLOCK : C.UV_DIRENT_UNKNOWN);

function run(m: Ask): Answer {
  try {
    const checks = Object.hasOwn(ROOM, m.op) ? ROOM[m.op] : null;
    if (!checks || (kind === 'look' && !LOOK.has(m.op))) throw refused(m.op);
    if (kind === 'room') checks.forEach((check, i) => { check(m.args[i]); });
    if (m.op === 'readSync') { const b = Buffer.allocUnsafe(m.args[1] as number), n = fs.readSync(m.args[0] as number, b, 0, b.length, m.args[2] as number | null); return { id: m.id, ok: true, value: { plain: b.subarray(0, n) } }; }
    const f = m.op === 'realpathSync.native' ? fs.realpathSync.native : (fs as any)[m.op];
    return { id: m.id, ok: true, value: packed(f(...m.args)) };
  } catch (e: any) { return { id: m.id, ok: false, error: { message: String(e?.message), code: e?.code === 'ERR_ACCESS_DENIED' ? 'EACCES' : e?.code, errno: e?.errno, syscall: e?.syscall, path: e?.path } }; }
}
process.on('message', (m: Ask) => { process.send!(run(m)); });
process.on('disconnect', () => process.exit(0));
