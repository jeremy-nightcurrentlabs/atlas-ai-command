// Talking to the home assistant (the logic is in home/voice.ts, the page in ui/home-voice.js). The page records, a model on this PC
// writes down what was said, and the words go into the chat box. No sound leaves the PC, none is written to disk, and it is dropped
// as soon as the words are there. Answers are said by a voice of Atlas (speech/talker.ts), or in the page alone, with a voice of the computer.
//
// Atlas has a small model of its own for this (speech/speech.ts). It works on the processor, so the model on the graphics card stays where it is.
// Any other model on this PC that hears speech can be chosen instead.
//
// Words that were spoken are the owner's, typed by a machine that can mishear. They never answer a question Atlas asks the owner.
import crypto from 'node:crypto';
import type { Part, PartDeps } from '../parts.ts';
import type { Brain } from '../brains/types.ts';
import { engineAuth } from '../engines/key.ts';
import { canHear } from '../hears.ts';
import { log } from '../log.ts';
import { type Helper, Speech, type SpeechOpts } from '../speech/speech.ts';
import { LANGUAGES, LineFull, sayable, Talker, tongue } from '../speech/talker.ts';
import { FIRST, isSpeaker, SPEAKERS } from '../speech/voices.ts';
import { heardWords, isSilence, isWho, MOST_SOUND, noCommand, PATIENCE, readSound, settingsFrom, SPEEDS, VoiceError, type VoiceSettings } from '../home/voice.ts';
import { quietEnd, quietHours } from '../quiet.ts';
import { HERE } from './home.ts';

const BODY = Math.ceil(MOST_SOUND / 3) * 4 + 200, WAIT_MS = 4 * 60_000, TURNS = 200, MOST_SAID = 600;
export const ON_SCREEN = 'Atlas is waiting for your answer to a question. Answer it with the buttons on the screen first. A spoken answer does not count there.';
const NOBODY = 'Nothing on this PC can write down what you say yet. Look under Abilities, at "Voice".';
const OWN = 'atlas';
/** Tests put a stand-in here. */
export const speechOpts: Partial<SpeechOpts> = {}, talkerOpts: Partial<SpeechOpts> = {};
const JSON_HEADERS = { 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin' };

const running = new Set<Helper>();
function install(d: PartDeps) {
  const { core } = d, { store, governor, brains } = core;
  /** Both tell every screen how far they are, but not more than a screen can show. */
  const opts = (event: string, now: () => { doing: string; percent: number | null }): SpeechOpts => { let told = 0; return { paths: core.paths, may: () => core.safety.modelDownloads(), open: () => governor.isOpen(), tell: () => { const v = now(); if (v.doing && v.percent && Date.now() - told < 400) return; told = Date.now(); d.send(event, v); } }; };
  const speech: Speech = new Speech({ ...opts('speech', () => speech.view()), ...speechOpts }), talker: Talker = new Talker({ ...opts('talker', () => talkerView()), ...talkerOpts }); running.add(speech); running.add(talker);
  const talkerView = () => ({ ...talker.view(), speakers: SPEAKERS, languages: LANGUAGES });
  const settings = (): VoiceSettings => settingsFrom(store.getSetting<unknown>('home.voice', null));
  const able = (): Brain[] => brains.list().filter(b => canHear(b) && !core.people.far?.(b));
  /** The model the owner chose; else Atlas's own, when it is here; else one that is loaded already; else the one that needs least. */
  const listener = (): Brain | typeof OWN | null => {
    const l = able(), mine = l.find(b => b.row.id === settings().brain); if (mine) return mine; if (speech.installed()) return OWN;
    return l.sort((a, b) => Number(!!b.usesLocalGpu && governor.snapshotLease(b.row.id) !== null) - Number(!!a.usesLocalGpu && governor.snapshotLease(a.row.id) !== null) || Number(a.usesLocalGpu) - Number(b.usesLocalGpu) || a.needMb() - b.needMb())[0] ?? null;
  };
  const say = (b: Brain | typeof OWN) => (b === OWN ? { id: OWN, name: speech.view().name, processor: true, only: true, resting: false } : { id: b.row.id, name: b.row.name, processor: !b.usesLocalGpu, only: !b.caps.text, resting: governor.snapshotLease(b.row.id) === null });
  const view = async () => {
    const l = listener(), v = { settings: settings(), speeds: SPEEDS, models: able().map(say), listener: l && say(l), own: speech.view(), talker: talkerView(), mayGet: core.safety.modelDownloads(), answers: core.parts.channels?.writer?.(HERE) ?? null, offers: [] as unknown[], canFetch: false, small: false };
    if (l) return v;
    const c = await core.catalog.list(), under = new Set(c.downloads.map((x: any) => x.id));
    v.canFetch = c.canFetch; v.small = c.models.some(m => m.hears && m.tasks.includes('listening'));
    v.offers = c.models.filter(m => m.hears && m.usable && !m.abliterated).sort((a, b) => Number(b.tasks.includes('listening')) - Number(a.tasks.includes('listening')) || (a.paramsB ?? 99) - (b.paramsB ?? 99)).slice(0, 2)
      .map(m => { const best = m.variants.find(x => x.file === m.best)!; return { id: m.id, file: m.best, name: m.name, licence: m.licence, bytes: best.downloadBytes, only: m.tasks.includes('listening'), under: under.has(m.id) }; });
    return v;
  };

  /** This route alone takes a recording. Its size is checked while it arrives. */
  const body = async (req: any): Promise<Buffer> => {
    const big = () => { try { readSound(Buffer.alloc(MOST_SOUND + 1)); } catch (e) { return e as Error; } return d.fail(413, 'Too long'); };
    if (Number(req.headers['content-length']) > BODY) throw big();
    const all: Buffer[] = []; let size = 0; for await (const c of req) { size += c.length; if (size > BODY) throw big(); all.push(c); }
    let sound: unknown; try { sound = JSON.parse(Buffer.concat(all).toString('utf8'))?.sound; } catch { /* said below */ }
    if (typeof sound !== 'string' || !sound || !/^[A-Za-z0-9+/]*={0,2}$/.test(sound)) throw d.fail(400, 'The recording did not arrive whole. Try again.');
    return Buffer.from(sound, 'base64');
  };
  let busy = false;
  /** One turn at the model, in the same line as everything else that uses this PC. */
  const write = async (sound: Buffer, gone: AbortSignal): Promise<string> => {
    const b = listener(); if (!b) throw d.fail(409, NOBODY);
    if (!governor.isOpen()) throw d.fail(409, 'Atlas is on hold. Press Open at the top first, then talk again.');
    if (b === OWN) {
      const late = AbortSignal.timeout(WAIT_MS), stuck = () => { speech.drop(); }; late.addEventListener('abort', stuck);
      try { return heardWords(await speech.write(sound, AbortSignal.any([gone, late]))); }
      catch (e) {
        if ((e as any).plain) throw d.fail(503, (e as Error).message); if (late.aborted) throw d.fail(504, 'This took too long. Try a shorter sentence.');
        if (!gone.aborted) log('voice', 'speech could not be written down: ' + (e as Error).message);
        throw governor.isOpen() ? d.fail(502, 'Speech to text stopped before it was done. Try again.') : d.fail(409, 'Atlas was put on hold.');
      } finally { late.removeEventListener('abort', stuck); }
    }
    const id = 'voice-' + crypto.randomBytes(6).toString('hex'), late = AbortSignal.timeout(WAIT_MS), over = AbortSignal.any([gone, late]);
    const drop = () => { governor.cancel(id, 'no longer needed'); }; over.addEventListener('abort', drop, { once: true });
    let grant;
    try { grant = await governor.acquire({ id, brainId: b.row.id, userId: 'owner', priority: 9 }); }
    catch (e) { throw late.aborted ? d.fail(503, 'This PC is busy with other work. Try again in a moment.') : d.fail(503, `${b.row.name} could not start: ${(e as Error).message}`.slice(0, 300)); }
    finally { over.removeEventListener('abort', drop); }
    try {
      over.throwIfAborted();
      const form = new FormData(); form.set('file', new Blob([new Uint8Array(sound)], { type: 'audio/wav' }), 'speech.wav');
      // Without the last one a model that thinks first writes several times as much, and nobody sees it. The engine's own question is left as it is:
      // tried with a real model, a longer one of Atlas gave worse sentences, and words where there was only noise.
      for (const [k, v] of [['response_format', 'json'], ['temperature', '0'], ['max_tokens', '700'], ['reasoning_effort', 'none']]) form.set(k, v);
      const r = await fetch(grant.engineUrl + '/v1/audio/transcriptions', { method: 'POST', headers: engineAuth(), body: form, signal: over, redirect: 'error' });
      if (!r.ok) { await r.arrayBuffer().catch(() => {}); log('voice', `the engine refused a recording (code ${r.status})`); throw d.fail(502, r.status === 501 || r.status === 400 ? `${b.row.name} could not work with the recording. Choose another model under Abilities, at "Voice".` : 'The model had a problem with this recording. Try again.'); }
      return heardWords(((await r.json()) as any)?.text);
    } catch (e) {
      if ((e as any).status) throw e;
      if (late.aborted) throw d.fail(504, 'This took too long. Try a shorter sentence, or a smaller model under Abilities, at "Voice".');
      if (!gone.aborted) log('voice', 'a recording could not be written down: ' + String((e as Error).message).slice(0, 120));
      throw d.fail(502, 'The model stopped before it was done. Try again.');
    } finally { grant.release(); }
  };

  const said: string[] = [];
  /** Nothing is read aloud by itself in the quiet hours, except reminders. One that was made in the Home chat is read as a line of that chat. */
  const hushed = (id: string): boolean => {
    if (id.startsWith('rem-') || !quietEnd(quietHours(store), Date.now())) return false;
    const r = core.parts.reminders, now = r?.now(); return !r?.delivered().some((x: { space: string; at: number }) => x.space === HERE && now - x.at < 15_000);
  };
  Object.assign(d.routes, {
    'GET /api/home-voice': () => view(),
    'POST /api/home-voice/settings': async (req: any) => {
      d.pin(req); const b = await d.readJson(req), next: any = settings(); if (!b || typeof b !== 'object' || Array.isArray(b)) throw d.fail(400, 'Nothing to change.');
      for (const [k, v] of Object.entries(b)) {
        const good = k === 'aloud' || k === 'reminders' || k === 'alone' ? typeof v === 'boolean' : k === 'speed' ? SPEEDS.includes(v as number) : k === 'patience' ? PATIENCE.includes(v as string) : k === 'who' ? isWho(v) : k === 'voice' ? typeof v === 'string' && v.length <= 300 && !/\p{C}/u.test(v) : k === 'brain' ? v === '' || able().some(x => x.row.id === v) : false;
        if (!good) throw d.fail(400, k === 'brain' ? 'That model cannot write down speech.' : 'That value is not allowed.');
        next[k] = v;
      }
      store.setSetting('home.voice', next); d.changed(); return view();
    },
    'POST /api/home-voice/get': (req: any) => {
      d.pin(req); if (!speech.view().possible) throw d.fail(400, 'There is no speech to text for this kind of PC.'); if (!core.safety.modelDownloads()) throw d.fail(409, 'Downloads are turned off. You can turn them on in the settings.');
      void speech.install().then(() => { core.store.logChange('owner', 'Speech to text installed', null, null); d.changed(); }, () => { /* said in the view */ }); return view();
    },
    'POST /api/home-voice/get/stop': () => { speech.cancel(); return view(); },
    'POST /api/home-voice/get/remove': async (req: any) => { d.pin(req); try { await speech.remove(); } catch (e) { throw d.fail(409, (e as Error).message); } store.logChange('owner', 'Speech to text removed', null, null); d.changed(); return view(); },
    /** Somebody has begun to talk: what is needed is loaded meanwhile. */
    'POST /api/home-voice/warm': async (req: any) => {
      const live = (await d.readJson(req))?.live === true;
      if (listener() === OWN && governor.isOpen()) speech.warm().catch(() => { /* said when the words are asked for */ });
      if (live && talker.installed() && governor.isOpen()) talker.warm().catch(() => { /* said when something is to be spoken */ });
      return view();
    },
    'POST /api/home-voice/hear': async (req: any, res: any) => {
      if (busy) { req.resume?.(); throw d.fail(429, 'I am still writing down the last thing you said.'); }
      busy = true; const gone = new AbortController(); res.on?.('close', () => { if (!res.writableEnded) gone.abort(); });
      try {
        const sound = await body(req), about = readSound(sound); if (isSilence(about)) return { text: '', silent: true };
        const text = await write(sound, gone.signal); return { text, silent: !text };
      } catch (e) { if (e instanceof VoiceError) throw d.fail(e.status, e.message); throw e; } finally { busy = false; }
    },
    'POST /api/home-voice/talker/get': (req: any) => {
      d.pin(req); if (!talker.view().possible) throw d.fail(400, 'There is no voice for this kind of PC.'); if (!core.safety.modelDownloads()) throw d.fail(409, 'Downloads are turned off. You can turn them on in the settings.');
      void talker.install().then(() => { core.store.logChange('owner', 'Voice installed', null, null); d.changed(); }, () => { /* said in the view */ }); return view();
    },
    'POST /api/home-voice/talker/stop': () => { talker.cancel(); return view(); },
    'POST /api/home-voice/talker/remove': async (req: any) => { d.pin(req); try { await talker.remove(); } catch (e) { throw d.fail(409, (e as Error).message); } store.logChange('owner', 'Voice removed', null, null); d.changed(); return view(); },
    /** A sentence or a few as sound. The page asks for the next one while it plays the one before. */
    'POST /api/home-voice/say': async (req: any, res: any) => {
      const gone = new AbortController(); res.on('close', () => { if (!res.writableEnded) gone.abort(); });
      const b = await d.readJson(req), lang = b?.lang ?? ''; if (typeof b?.text !== 'string' || b.text.length > MOST_SAID) throw d.fail(400, `Send 1 to ${MOST_SAID} characters to say.`);
      if (typeof lang !== 'string' || !/^(?:[a-z]{2,3}(?:[-_][a-z\d]{1,8}){0,3})?$/i.test(lang)) throw d.fail(400, 'That is not a language.');
      // To hear one before it is chosen.
      if (b.who !== undefined && !isSpeaker(b.who)) throw d.fail(400, 'There is no such voice.');
      const text = sayable(b.text); if (!text) throw d.fail(400, 'There are no words to say in that.');
      const no = (code: string, error: string) => { res.writeHead(409, JSON_HEADERS); res.end(JSON.stringify({ error, code })); };
      if (!governor.isOpen()) throw d.fail(409, 'Atlas is on hold. Press Open at the top first.');
      if (!talker.installed()) { no('none', 'The voice of Atlas is not on this PC yet.'); return; }
      const as = tongue(text, lang); if (!LANGUAGES.includes(as)) { no('language', 'The voice of Atlas does not speak this language.'); return; }
      let wav: Buffer; const { who, speed } = settings(), speaker = b.who ?? (isSpeaker(who) ? who : FIRST);
      try { wav = await talker.say({ text, lang: as, speaker, speed }, gone.signal); }
      catch (e) {
        if (gone.signal.aborted) return;
        if (e instanceof LineFull) throw d.fail(429, 'The voice still has enough to say. Try again in a moment.'); if ((e as any).plain) throw d.fail(503, (e as Error).message);
        if (!governor.isOpen()) throw d.fail(409, 'Atlas was put on hold.'); if (!talker.installed()) { no('none', 'The voice of Atlas is not on this PC yet.'); return; }
        log('voice', 'a sentence could not be spoken: ' + (e as Error).message); throw d.fail(502, 'The voice stopped before it was done. Try again.');
      }
      if (gone.signal.aborted) return;
      res.writeHead(200, { ...JSON_HEADERS, 'Content-Type': 'audio/wav', 'Content-Length': wav.length }); res.end(wav);
    },
    /** Atlas may be open in the app and in a browser at once. The first one that asks reads this aloud, the others stay quiet. */
    'POST /api/home-voice/turn': async (req: any) => {
      const id = (await d.readJson(req))?.id; if (typeof id !== 'string' || !id || id.length > 120) throw d.fail(400, 'Nothing to read.');
      if (hushed(id)) return { mine: false }; if (said.includes(id)) return { mine: false }; said.push(id); if (said.length > TURNS) said.shift(); return { mine: true };
    },
  });

  core.parts.voice = {
    settings, listener, speech, talker,
    /** Words that came in by voice, on their way into the Home chat: never a command, and never while the owner is asked something. */
    spoken: (text: string): string => {
      if (core.tools.approvals().some(a => a.userId === 'owner' && a.space === HERE)) throw d.fail(409, ON_SCREEN);
      const t = noCommand(text); if (!t) throw d.fail(400, 'I heard no words.'); return t;
    },
  };
}

export const part: Part = { name: 'voice', install, stop: () => { for (const s of running) s.stop(); running.clear(); } };
