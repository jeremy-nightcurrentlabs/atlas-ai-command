// The home assistant wizard in somebody's own words: what was typed or said for the question that is showing is read, kept, and answered with
// what was understood and the next question. parts/home-setup.ts keeps the answers and sets things up.
//
//   - Code reads first (home/setup-read.ts). A model is asked only when code cannot, only one on this PC, and only at a good moment.
//   - In a live conversation the reply is spoken like an answer on Home. A spoken yes never sets anything up: that takes a press.
//   - Nothing that is said is written to a log or kept here.
import type http from 'node:http';
import { ownSignIn, runsOnInternet, type Brain } from '../brains/types.ts';
import { echo, isNo, readAnswer, readByModel, type Heard } from '../home/setup-read.ts';
import { nextOf, type Answers, type Item, type Question, type Value } from '../home/setup.ts';
import { Lives } from '../home/live.ts';
import { HomeError } from '../home/search.ts';
import { GAME_SPACE, type Job } from '../jobs.ts';
import type { PartDeps } from '../parts.ts';

/** What GET /api/home-setup gives, as far as it is needed here. */
export type SetupView = { questions: Question[]; answers: Answers; at: string; plan: Item[]; doneAt: number };
type May<T> = T | Promise<T>;
/** value null: the question is skipped. Both move on to what comes next, as the buttons on the screen do. */
export type SetupApi = { view(): May<SetupView>; answer(id: string, value: Value | null): May<unknown>; setAt(at: string): May<unknown>; answers(): May<Answers>; go(): May<{ results: { id: string; ok: boolean; words: string }[]; summary?: string }> };

const MOST = 2000, SPOKEN_WAIT = 20_000, TYPED_WAIT = 60_000;
const HOLD = 'Atlas is on hold. Press Open at the top first, then talk again.', MORE = 'That is enough for a start, and I can show you what I would set up. Or do you have time for a few more questions?';
/** One way to answer each question. */
const EXAMPLE: Record<string, string> = { place: 'Austin, Texas', morning: 'half past six on weekdays', summary: 'the weather and my calendar', work: 'I drive to work and leave at ten to eight', evening: 'yes, at nine', people: 'my wife and two dogs', often: 'the bins on Tuesday evening', likes: 'music and food', watch: 'rain and frost', voice: 'only the reminders', devices: 'no', notes: 'we do not eat meat' };
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** The plan in a few short sentences. */
export function sayPlan(plan: Item[]): string {
  const on = plan.filter(i => i.on), wait = on.filter(i => i.needs).length; if (!on.length) return 'There is nothing to set up yet. Say "go back" to answer a question, or choose on the screen.';
  const names = [...new Set(on.filter(i => i.title.length <= 60).map(i => i.title.split(',')[0].replace(/^./, c => c.toLowerCase())))].slice(0, 3), rest = on.length - names.length, all = [...names, ...(rest > 0 ? [names.length ? `${rest} more` : many(rest, 'thing')] : [])];
  return `This is what I would set up: ${all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`}.${wait ? ` ${wait === on.length ? 'All of it' : wait === 1 ? 'One of them' : `${wait} of them`} needs something else first, and the screen says what.`.replace(/(\d+ of them) needs/, '$1 need') : ''} Please look at the screen, and press "Set it up" when it is right.`;
}

class NotNow extends Error {}
/** Asks a text model of this PC quietly, and throws when there is none or this is a bad moment. */
async function askHere(d: PartDeps, q: { system: string; user: string }, aloud: boolean): Promise<string> {
  const { core } = d, g = core.governor, { jobs } = core;
  const runs = (b: Brain) => { try { core.catalog.allowBrain(b); return b.place === 'this-pc' && !runsOnInternet(b) && !core.people.far?.(b); } catch { return false; } };
  const all = core.brains.list().filter(b => b.caps.text && !b.pool && !ownSignIn(b) && runs(b)), usual = core.store.getSetting('channels.defaultBrain', ''), loaded = (b: Brain) => g.snapshotLease(b.row.id) !== null;
  const b = all.find(loaded) ?? all.find(x => x.row.id === usual) ?? all[0]; if (!b || core.ownerSwitch.state !== 'open' || !g.isOpen()) throw new NotNow(); await core.safety.allowBrain(b);
  const s = g.snapshot(); if (jobs.runningJobs().length || s.queue.length || s.loaded.some(l => l.state !== 'idle')) throw new NotNow();
  // Nobody waits in silence until a large model is loaded, and nothing is loaded in the way of a game.
  if (b.managed && !loaded(b)) { if (aloud) throw new NotNow(); const r = await g.measure(); if (r?.exact && r.freeMb < Math.min(b.needMb(), b.split?.()?.leastMb ?? Infinity)) throw new NotNow(); }
  return new Promise((resolve, reject) => {
    const job = jobs.submitText({ userId: 'owner', space: GAME_SPACE, brainId: b.row.id, messages: [{ role: 'system', content: q.system }, { role: 'user', content: q.user }], maxTokens: 400, temperature: 0, tools: false, priority: 0, here: true, think: false });
    const end = () => { jobs.stopJob(job.id).catch(() => {}); }, way = () => { if (g.snapshot().queue.some(t => t.id !== job.id && t.priority >= job.priority)) end(); }, slow = setTimeout(end, aloud ? SPOKEN_WAIT : TYPED_WAIT); slow.unref();
    const done = (j: Job) => { if (j.id !== job.id) return; jobs.off('finished', done); g.off('change', way); clearTimeout(slow); if (j.result === 'ok') resolve(j.partial); else reject(new NotNow()); };
    jobs.on('finished', done); g.on('change', way); if (job.result) done(job);
  });
}

export function installSay(d: PartDeps, api: SetupApi): void {
  const { core } = d; let missed = { at: '', n: 0 }, line: Promise<unknown> = Promise.resolve();
  const lives = new Lives({ send: e => d.send('home-live', e), jobs: core.jobs, tools: core.tools, governor: core.governor, space: 'home-setup', shorten: () => {}, halt: () => {} });
  const words = (v: SetupView): string => (v.at === 'plan' ? sayPlan(v.plan) : v.at === 'enough' ? MORE : v.questions.find(q => q.id === v.at)?.ask ?? 'We can go on whenever you like.');
  const before = (v: SetupView): string => {
    const l = v.questions, done = l.filter(q => q.id in v.answers), i = l.findIndex(q => q.id === v.at); if (i >= 0) return l[i - 1]?.id ?? '';
    return (v.at === 'enough' ? l.findLast(q => q.quick) : done.at(-1))?.id ?? l[0].id;
  };
  /** One thing that was said. '' asks for the question that is showing. */
  async function hear(text: string, aloud: boolean, at: string | undefined): Promise<{ reply: string; understood: boolean; last?: true }> {
    let v = await api.view(); const next = async (said: string) => { v = await api.view(); return { reply: `${said} ${words(v)}`.trim(), understood: true }; }, move = async (to: string, said = '') => { await api.setAt(to); return next(said); };
    if (!v.at) { const first = !Object.keys(v.answers).length; if (!text || readAnswer('enough', text, v.answers)) return move(nextOf(v.answers) ?? 'plan', first ? 'Hello, I am Atlas. I ask you three short questions, and you can say "skip" at any time.' : ''); return { reply: 'We can go on whenever you like. Say "go on".', understood: false }; }
    // The screen has moved on meanwhile: these words were for the question before.
    if (!text || (at !== undefined && at !== v.at)) return next('');
    const here = v.at, q = v.questions.find(x => x.id === here); let r: Heard | null = readAnswer(here, text, v.answers);
    if (!r && q) {
      try { const value = await readByModel(here, text, x => askHere(d, x, aloud)); if (value) r = { value }; } catch { /* no model, or not now: Atlas asks once more */ }
      if ((await api.view()).at !== here) return next('');
      // "Shall we skip it?" was asked just before.
      if (!r && missed.at === here && missed.n >= 2 && readAnswer('enough', text, v.answers)) r = isNo(text) ? { move: 'repeat' } : { skip: true };
    }
    if (!r) {
      if (here === 'plan' && isNo(text)) return { reply: 'All right, I set nothing up. You can change every line on the screen, or say "go back".', understood: true };
      missed = { at: here, n: missed.at === here ? missed.n + 1 : 1 }; if (!q) return { reply: here === 'plan' ? 'Sorry, I did not understand that. Press "Set it up" on the screen, or say "go back".' : 'Sorry, I did not understand that. Say "go on" for more questions, or "that is enough" to see the plan.', understood: false };
      return { reply: missed.n < 2 ? `Sorry, I did not understand that. You could say, for example: ${EXAMPLE[here] ?? 'skip'}.` : 'I still do not understand, sorry. You can press an answer on the screen. Or shall we skip this question?', understood: false };
    }
    missed = { at: '', n: 0 };
    if ('value' in r) { await api.answer(here, r.value); return next(echo(here, r.value)); }
    if ('skip' in r) { await api.answer(here, null); return next('All right.'); }
    switch (r.move) {
      case 'repeat': return next('');
      case 'back': { const to = before(v); return to ? move(to, 'All right, one back.') : next('This is the first question.'); }
      case 'stop': await api.setAt(''); return { reply: 'All right, we stop here. Your answers are kept, and you can go on at any time.', understood: true, last: true };
      case 'enough': case 'plan': return move('plan', 'All right.');
      case 'yes': {
        if (here === 'enough') return move(nextOf(v.answers) ?? 'plan', 'Good.');
        // Nothing is set up by a voice in the room.
        if (aloud) return { reply: 'To be sure that it was you, I only do that when you press "Set it up" on the screen.', understood: true };
        const { results } = await api.go(), bad = results.filter(x => !x.ok); return { reply: [results.length > bad.length ? `Done. I set up ${many(results.length - bad.length, 'thing')} for you.` : results.length ? 'Nothing could be set up yet.' : 'There was nothing to set up.', ...bad.slice(0, 2).map(x => x.words), ...(bad.length > 2 ? [`${bad.length - 2} more could not be set up yet, and the screen says why.`] : [])].join(' '), understood: true };
      }
    }
  }
  Object.assign(d.routes, {
    'POST /api/home-setup/say': async (req: http.IncomingMessage) => {
      const b = await d.readJson(req), aloud = b?.live === true; if (typeof b?.text !== 'string' || (!b.text.trim() && !aloud)) throw d.fail(400, 'Type a few words first.');
      if (b.text.length > MOST) throw d.fail(400, `That is too long. Use up to ${MOST.toLocaleString('en-US')} letters.`); if (b.at !== undefined && (typeof b.at !== 'string' || b.at.length > 20)) throw d.fail(400, 'Which question?');
      if (aloud && !core.governor.isOpen()) throw d.fail(409, HOLD); const text = b.text.trim(); if (text) d.pin(req);
      // One after another, so that two answers never meet at one question.
      const mine = line.then(() => hear(text, aloud, b.at)); line = mine.catch(() => {});
      let said; try { said = await mine; } catch (e) { if (e instanceof HomeError) throw d.fail(e.status, e.message); throw e; }
      const out = { ...said, view: await api.view() }; if (!aloud) return out;
      const t = await lives.begin(); t.tell(said.reply); t.leave(); await lives.forget(); return { ...out, turn: t.id };
    },
  });
}
