// A photo or a document for the home assistant: it is handed over in the Home chat, held in memory with the conversation,
// and a brain answers from it. Reading files is done in home/papers.ts and home/pdf.ts.
import type { Part, PartDeps } from '../parts.ts';
import type { ToolCtx } from '../tools/types.ts';
import { ownSignIn, runsOnInternet, type Brain } from '../brains/types.ts';
import { canSee } from '../shown.ts';
import { parseLocal, plainWhen } from '../reminders.ts';
import { sayRepeat } from '../home/zone.ts';
import { MOST_FILE, MOST_GIVEN, readGiven, type Given } from '../home/papers.ts';
import { HERE } from './home.ts';

const BODY = Math.ceil(MOST_FILE / 3) * 4 + 2000, WAIT = 30 * 60_000, AT_ONCE = 3, LIST = 30, WORDS = 150;
export const NO_EYES = 'None of your models can see pictures, so I cannot look at this one. You need a model that reads pictures: on the Models screen it says "Reads pictures" at each one that does.';
/** What a file is asked about when the person only sends the file. */
const JUST = 'What is this? Tell me in short what matters in it.';
const plain = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n) : '');

/** Where a server stands, as the owner wrote it. */
const host = (b: Brain) => { try { return ` (${new URL(String(b.row.config.url)).hostname})`; } catch { return ''; } };

function install(d: PartDeps) {
  const { core } = d, rem = core.parts.reminders;
  // Handed over and not sent yet: a few at most, and for half an hour.
  const table = new Map<string, { given: Given; at: number }>(); let reading = 0, line: Promise<unknown> = Promise.resolve();
  const sweep = () => { for (const [k, v] of table) if (Date.now() - v.at > WAIT) table.delete(k); while (table.size > MOST_GIVEN * 2) table.delete(table.keys().next().value!); };
  const clock = setInterval(sweep, 60_000); clock.unref();
  /** This route alone takes something as big as a file. */
  const body = async (req: any): Promise<any> => {
    const all: Buffer[] = []; let size = 0; const big = () => d.fail(413, 'This file is too big. I read PDFs of up to 25 MB.');
    if (Number(req.headers['content-length']) > BODY) throw big();
    for await (const c of req) { size += c.length; if (size > BODY) throw big(); all.push(c); }
    try { return JSON.parse(Buffer.concat(all).toString('utf8')); } catch { throw d.fail(400, 'The file did not arrive whole. Try again.'); }
  };
  const eyes = (): Brain[] => core.brains.list().filter(b => b.caps.text && canSee(b) && !ownSignIn(b));
  /** Where it goes when it is sent, in one line. */
  const goes = (g: Given): { word: string; blind?: boolean } => {
    const b: Brain | null = core.parts.channels?.chosenHere(HERE) ?? null;
    if (g.kind === 'picture') { if (b && canSee(b) && runsOnInternet(b)) return { word: `${b.row.name} runs on the internet, so the picture is sent there with your question.` }; const e = eyes(), who = b && canSee(b) ? b : e.length === 1 ? e[0] : null; return e.length ? { word: who ? `${who.row.name} looks at the picture. It stays on this PC.` : 'A model that can see looks at the picture. It stays on this PC.' } : { word: NO_EYES, blind: true }; }
    return { word: b && runsOnInternet(b) ? `${b.row.name} runs on the internet, so the text of this file is sent there with your question.` : b?.place === 'network' ? `${b.row.name} runs on another computer${host(b)}, so the text of this file is sent there with your question.` : 'The text of your file stays on this PC and is not saved.' };
  };
  const view = (g: Given) => ({ id: g.id, name: g.name, kind: g.kind, ...(g.kind === 'paper' ? { of: g.paper.of, unit: g.paper.unit, note: g.paper.note } : {}), ...goes(g) });

  Object.assign(d.routes, {
    'POST /api/home-files': async (req: any) => {
      if (reading >= AT_ONCE) throw d.fail(429, 'I am still reading the last files. Try again in a moment.');
      reading++; const gone = new AbortController(); req.on?.('close', () => { if (!req.complete) gone.abort(); });
      try {
        const b = await body(req); if (typeof b?.name !== 'string' || b.name.length > 1000 || typeof b.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(b.data)) throw d.fail(400, 'The file did not arrive whole. Try again.');
        const bytes = Buffer.from(b.data, 'base64'); b.data = '';
        // One after the other, so that several big files do not take the memory of all of them at once.
        const mine = line.then(() => readGiven(b.name, bytes, gone.signal)); line = mine.catch(() => {}); const g = await mine;
        table.set(g.id, { given: g, at: Date.now() }); sweep(); return view(g);
      } finally { reading--; }
    },
    'DELETE /api/home-files/([0-9a-f]{18})': (_req: any, _res: unknown, _url: URL, m: RegExpMatchArray) => ({ ok: table.delete(m[1]) }),
    /** The picture in a line of the conversation, for as long as the conversation holds it. */
    'GET /api/home-files/([0-9a-f]{18})/picture': (_req: any, res: any, _url: URL, m: RegExpMatchArray) => {
      const g: Given | undefined = table.get(m[1])?.given ?? core.parts.channels?.given(HERE).find((x: Given) => x.id === m[1]); if (g?.kind !== 'picture') throw d.fail(404, 'That picture is no longer kept.');
      const p = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.*)$/s.exec(g.pic)!, bytes = Buffer.from(p[2], 'base64');
      res.writeHead(200, { 'Content-Type': p[1], 'Content-Length': bytes.length, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'none'; sandbox" }); res.end(bytes); return undefined;
    },
    'POST /api/home-files/say': async (req: any) => {
      const b = await d.readJson(req), ids = b?.files;
      if (b?.text !== undefined && typeof b.text !== 'string') throw d.fail(400, 'Type a few words first.');
      const text = (b?.text ?? '').trim().replace(/^\.ask\s+/i, '') || JUST; if (text.length > 12_000) throw d.fail(400, 'That is too long. Use up to 12000 letters.');
      if (!Array.isArray(ids) || !ids.length || ids.length > MOST_GIVEN || new Set(ids).size !== ids.length || !ids.every(x => typeof x === 'string' && /^[0-9a-f]{18}$/.test(x))) throw d.fail(400, `Send one to ${MOST_GIVEN} files.`);
      if (/^\.[a-z]/i.test(text)) throw d.fail(400, 'A command does not go together with a file. Take the file off, or ask in your own words.');
      const got = ids.map(x => table.get(x)?.given); if (!got.every((g): g is Given => !!g)) throw d.fail(404, 'That file is no longer here. Attach it again.');
      if (got.some(g => g.kind === 'picture') && !eyes().length) throw d.fail(409, NO_EYES);
      if (!core.parts.channels) throw d.fail(503, 'The chat is not ready yet.');
      for (const x of ids) table.delete(x);
      core.parts.home.hand(text, got); return { ok: true };
    },
  });

  // ---------- several reminders from one file, agreed to at once

  type Row = { text: string; at: number; repeat: string; bad: string };
  /** The same reading for the question to the owner and for the work: what they read is what is set. */
  const rows = (v: unknown, zone: string): Row[] => (Array.isArray(v) ? v.slice(0, LIST) : []).map((x: any) => {
    const text = plain(x?.text, WORDS), repeat = x?.repeat ?? 'none'; let at = NaN, bad = '';
    try { at = parseLocal(x?.when, zone); } catch { bad = 'the time is not clear'; }
    if (!text) bad = 'there are no words'; else if (!['none', 'daily', 'weekdays', 'weekly', 'monthly'].includes(repeat)) bad = 'the repeat is not clear'; else if (!bad && at <= rem.now()) bad = 'that time has passed';
    return { text, at, repeat, bad };
  });
  const said = (r: Row, zone: string) => (r.bad ? `Not set, because ${r.bad}: ${r.text || '(nothing)'}` : `${plainWhen(r.at, zone)}${r.repeat === 'none' ? '' : `, ${sayRepeat(r.repeat)}`}: ${r.text}`);
  core.tools.register({
    // Dates out of a file are somebody else's words: the owner reads the list each time, whatever is allowed otherwise.
    name: 'set_reminders', title: 'Set reminders from a file', group: 'Reminders', risk: 'change', alwaysAsk: true, neverFree: true, lasts: true,
    available: (ctx: ToolCtx) => !!core.jobs.live.get(ctx.root ?? ctx.jobId ?? '')?.messages?.some(m => m.theirs),
    description: `Sets several reminders at once from a file or picture the person gave you. The person is shown the whole list and agrees to it first. Each has "text" (up to ${WORDS} letters) and "when", a local date and time like 2026-12-24T09:00. Without a time in the file, take 09:00 and say so. "repeat" may be none, daily, weekdays, weekly or monthly. Up to ${LIST} at once: leave out what has passed.`,
    parameters: { type: 'object', required: ['reminders'], properties: { reminders: { type: 'array', maxItems: LIST, items: { type: 'object', required: ['text', 'when'], properties: { text: { type: 'string' }, when: { type: 'string', description: 'Local date and time, like 2026-12-24T09:00.' }, repeat: { type: 'string', enum: ['none', 'daily', 'weekdays', 'weekly', 'monthly'] } } } } } },
    summary: (a, ctx) => { const n = rows(a.reminders, rem.zoneOf(ctx.userId)).filter(r => !r.bad).length; return `Set ${n === 1 ? 'one reminder' : `${n} reminders`} from what you attached`; },
    detail: (a, ctx) => { const z = rem.zoneOf(ctx.userId); return rows(a.reminders, z).map(r => said(r, z)).join('\n'); },
    async run(a, ctx: ToolCtx) {
      const zone = rem.zoneOf(ctx.userId), l = rows(a.reminders, zone), done: string[] = [], not = l.filter(r => r.bad).map(r => said(r, zone));
      if (!l.length) throw new Error('Give the reminders as a list, each with "text" and "when".');
      for (const r of l) { if (r.bad) continue; try { rem.create(ctx.userId, { text: r.text, dueAt: r.at, repeat: r.repeat, ask: false, space: ctx.space, zone }); done.push(said(r, zone)); } catch (e) { not.push(`Not set, because ${(e as Error).message}: ${r.text}`); } }
      return [done.length ? `Set, and the person agreed to them:\n${done.join('\n')}` : 'None was set.', not.join('\n'), Array.isArray(a.reminders) && a.reminders.length > LIST ? `Only the first ${LIST} were taken. Use this again for the others.` : ''].filter(Boolean).join('\n\n');
    },
  });
  clocks.set(core, clock);
}
const clocks = new Map<PartDeps['core'], NodeJS.Timeout>();

export const part: Part = {
  name: 'files', install,
  stop() { for (const [core, c] of [...clocks]) if (core.jobs.closing) { clearInterval(c); clocks.delete(core); } },
};
