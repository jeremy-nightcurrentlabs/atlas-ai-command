// Atlas Proof on the owner's screens: asking for something that can be tried out, and the work that passed its exam (see ../proof/).
// Only the owner's own address has these. The door for other people knows nothing of them, and no brain has a tool for them.
import fs from '../rooms/fs.ts';
import type http from 'node:http';
import type { Part, PartDeps } from '../parts.ts';
import type { Core } from '../core.ts';
import { attachment } from '../handed.ts';
import { Proofs } from '../proof/proof.ts';

const P = '/api/proof/([0-9a-f]{16})';
const HEADERS = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-store', 'Content-Security-Policy': "sandbox; default-src 'none'" };
/** Work a brain wrote is only ever a download: it is never opened under Atlas's own address. */
function download(res: http.ServerResponse, name: string, body: Buffer) {
  res.writeHead(200, { ...HEADERS, 'Content-Type': 'application/octet-stream', 'Content-Length': String(body.length), 'Content-Disposition': attachment(name) });
  res.end(body);
}
const FILE_ROOM = 14_000_000;       // a proof file holds up to 2 MB of work, and writing that as JSON can make it several times longer

const live: { core: Core; proofs: Proofs }[] = [];

async function install({ core, routes, readJson, pin, fail, changed, send }: PartDeps) {
  const proofs = new Proofs(core, {
    news: id => { send('proof', { id }); changed(); },
    room: async () => { const at = '../proof/marker.ts'; return (await import(at)).makeMarker(); },       // started when it is first needed
  });
  core.parts.proof = proofs;
  live.push({ core, proofs });
  type Rq = http.IncomingMessage;
  const bigJson = async (req: Rq) => {
    const all: Buffer[] = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > FILE_ROOM) throw fail(413, 'That file is too large to be a proof file.'); all.push(c as Buffer); }
    try { return JSON.parse(Buffer.concat(all).toString('utf8')); } catch { throw fail(400, 'This is not a proof file that Atlas can read.'); }
  };
  Object.assign(routes, {
    'GET /api/proof': () => proofs.home(),
    'POST /api/proof': async (req: Rq) => { pin(req); return proofs.create(await readJson(req)); },
    'POST /api/proof/check': async (req: Rq, res: http.ServerResponse) => { const gone = new AbortController(); res.once('close', () => gone.abort()); return proofs.check(await bigJson(req), gone.signal); },          // changes nothing, so it needs no PIN
    [`GET ${P}`]: (_q: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => proofs.view(proofs.get(m[1])),
    [`POST ${P}/agree`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); return proofs.agree(m[1], await readJson(req)); },
    [`POST ${P}/stop`]: (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); return proofs.stop(m[1]); },
    [`POST ${P}/again`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); return proofs.again(m[1], await readJson(req)); },
    [`POST ${P}/drop`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); return proofs.drop(m[1], await readJson(req)); },
    [`DELETE ${P}`]: (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); return proofs.remove(m[1]); },
    [`GET ${P}/work`]: (_q: Rq, res: http.ServerResponse, _u: URL, m: RegExpMatchArray) => { const w = proofs.work(m[1]); download(res, w.name, Buffer.from(w.work.content)); },
    // The finished page, in the same closed preview that the Workspace uses (parts/preview.ts). Never under Atlas's own address.
    [`POST ${P}/preview`]: (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => {
      const { work } = proofs.work(m[1]); if (work.kind !== 'page') throw fail(400, 'Only a page can be opened here.');
      return core.parts.preview.hold(req, work.content);
    },
    [`GET ${P}/file`]: (_q: Rq, res: http.ServerResponse, _u: URL, m: RegExpMatchArray) => { const f = proofs.file(m[1]); download(res, f.name, Buffer.from(JSON.stringify(f.file))); },
    [`GET ${P}/picture`]: (_q: Rq, res: http.ServerResponse, _u: URL, m: RegExpMatchArray) => { const b = fs.readFileSync(proofs.pictureFile(m[1])); res.writeHead(200, { ...HEADERS, 'Content-Type': 'image/png', 'Content-Length': String(b.length) }); res.end(b); },
    [`POST ${P}/save`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); return proofs.saveTo(m[1], await readJson(req)); },
  });
  await proofs.start();
}

export const part: Part = {
  name: 'proof', install,
  /** Counts only. */
  state() { return live[live.length - 1]?.proofs.busy() ?? { running: 0, waiting: 0 }; },
  async stop() { for (let i = live.length - 1; i >= 0; i--) if (live[i].core.jobs.closing) { const [l] = live.splice(i, 1); await l.proofs.close(); } },
};
