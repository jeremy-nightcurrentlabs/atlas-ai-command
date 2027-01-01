// A live conversation with Atlas, without a screen: who has the word, when somebody has finished, what is an interruption and what is only
// an echo. It is fed with how loud the microphone is, with the words that come back, and with what the answer does, and it says what is to
// be done next. home-live.js does it. Time is counted in sound: so many milliseconds of it have come in.
import { hangs } from './home-live-address.js';

const EARLIER = 500;                                                  // of the sound before speech was noticed
const REAL = 200, OVER = 300, GIVE_UP = 400;                          // so much speech is not a click; over Atlas's own voice it takes more; and so much quiet ends what was neither
const ASK = 500, ENDS = 900, PAUSE = 1700, HANGING = 3200, MOST = 59_500;             // quiet: write it down already, a finished sentence, any other, one that stops in the middle; and the longest recording
/** How long Atlas waits, as the person chose it. */
const PATIENCE = { quick: 0.7, normal: 1, patient: 1.8 };
const TAIL = 300, LOUD = 0.03, SILENCE = 600_000, FORGOTTEN = 600_000;

// ---------------- words ----------------

/** The words alone, small and without signs. In writing without spaces every sign is a word. */
export const bare = t => String(t ?? '').toLowerCase().normalize('NFC').replace(/['’`-]/g, '').match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}])[\p{L}\p{N}\p{M}])+/gu) ?? [];
const line = t => bare(t).join(' ');
const listOf = t => new Set(t.split('|').map(line));

const NODS = listOf('mhm|mm|mmm|mm-hmm|mmhm|hm|hmm|uh-huh|aha|ah|oh|yeah|yep|yes|yup|okay|ok|right|sure|i see|got it|ja|genau|ach so|jaja|stimmt|sí|vale|ajá|claro|oui|ouais|d’accord|sì|va bene|certo|sim|tá|tá bom|oké|tak|aha|dobrze|okej|just det|jo|joo|niin|ano|jasně|igen|persze|evet|tamam|hı hı|да|ага|угу|так|хорошо|добре|ya|iya|vâng|dạ|ừ|نعم|أيوه|כן|はい|うん|ええ|네|응|嗯|好|对|是|ครับ|ค่ะ|อืม');
const HALTS = listOf('stop|stop it|stop talking|stop that|be quiet|quiet|shut up|hush|silence|enough|thats enough|never mind|nevermind|forget it|cancel|wait|hold on'
  + '|stopp|halt|sei still|sei ruhig|ruhe|egal|schon gut|genug|vergiss es|para|basta|cállate|silencio|no importa|déjalo|arrête|tais-toi|laisse tomber|ça suffit|peu importe|fermati|silenzio|lascia stare|zitto|non importa'
  + '|pare|chega|silêncio|deixa pra lá|esquece|stil|hou op|laat maar|genoeg|przestań|cisza|nieważne|dość|sluta|tyst|strunt samma|glöm det|stille|glem det|ligemeget|seis|lopeta|hiljaa|ei se mitään|antaa olla'
  + '|dost|ticho|přestaň|to nic|nech toho|állj|elég|csend|mindegy|hagyd abba|dur|sus|yeter|boş ver|стоп|хватит|тихо|замолчи|неважно|перестань|досить|годі|неважливо|замовкни|berhenti|diam|cukup|tidak jadi|lupakan'
  + '|dừng lại|im lặng|thôi|đủ rồi|توقف|اسكت|كفى|لا يهم|עצור|די|שקט|לא משנה|ストップ|止めて|やめて|静かに|もういい|그만|멈춰|조용히 해|됐어|停|停下|别说了|安静|算了|够了|หยุด|เงียบ|พอแล้ว|ไม่เป็นไร');
const POLITE = new Set(['please', 'atlas', 'okay', 'ok', 'hey', 'no', 'now', 'oh', 'bitte', 'nein', 'jetzt', 'favor', 'por', 'non', 'nej', 'nie', 'proszę', 'пожалуйста', 'нет']);

/** "Mhm" and the like: somebody listens, and does not want the word. */
export const isNod = t => { const w = bare(t); return w.length > 0 && w.length <= 4 && (NODS.has(w.join(' ')) || w.every(x => NODS.has(x))); };
/** Nothing but "stop", "be quiet" or "never mind", said once or more. */
export function isHalt(t) {
  const w = bare(t); if (!w.length || w.length > 8) return false; if (HALTS.has(w.join(' '))) return true;
  const said = w.filter(x => !POLITE.has(x)); if (!said.length) return false;
  for (let n = 1; n <= said.length; n++) if (said.length % n === 0 && HALTS.has(said.slice(0, n).join(' ')) && said.every((x, i) => x === said[i % n])) return true;
  return false;
}
/** Do the words end as a finished sentence does? Three dots do not finish one. */
export const isWhole = t => /[.?!。？！؟]["'”’)\]]*\s*$/.test(t) && !/(?:\.\.|…)["'”’)\]]*\s*$/.test(t);

const alike = (a, b) => a === b || (a.length > 4 && b.length > 4 && a.slice(0, 4) === b.slice(0, 4));
/** Is this mostly what Atlas was saying itself at that moment, come back through the microphone? near: the words around that place. */
export function isEcho(t, near) {
  const a = bare(t), b = bare(near); if (!a.length || !b.length || a.length > b.length) return false;
  if (/[?？؟]\s*$/.test(t) && !/[?？؟]/.test(near)) return false;       // somebody asks back
  let row = new Array(b.length + 1).fill(0); for (const x of a) { const next = [0]; for (let i = 0; i < b.length; i++) next.push(alike(x, b[i]) ? row[i] + 1 : Math.max(row[i + 1], next[i])); row = next; }
  return row.at(-1) / a.length >= 0.6;
}
/** The beginning of a text, as far as it was said. Half a word was not. */
export function upTo(text, share) {
  if (share >= 1) return text; const n = Math.floor(text.length * Math.max(0, share)), head = text.slice(0, n); if (!head || /[\s.,;:!?]/.test(text[n] ?? ' ') || !/\s/.test(text)) return head.trim();
  return head.slice(0, Math.max(0, head.search(/\s\S*$/))).trim();
}
const both = (a, b) => (a && b ? `${a} ${b}` : a || b);

// ---------------- what is missing before one can talk ----------------

/**
 * v: what GET /api/home-voice says. ownVoice: has this computer a voice of its own that may be used? lang: the language of the person.
 * hear, speak: bytes that have still to come. never: there is no way to hear on this PC, or it is not known.
 */
export function needs(v, { ownVoice = false, lang = 'en' } = {}) {
  const t = v?.talker, o = v?.own, knows = !t?.languages?.length || t.languages.includes(String(lang).toLowerCase().split(/[-_]/)[0]);
  const hear = v?.listener ? 0 : o?.possible ? o.bytes || 1 : 0, speak = t?.possible && !t.installed && !(ownVoice && (!knows || v.settings?.who === 'pc')) ? t.bytes || 1 : 0;
  return { hear, speak, never: !v?.listener && !o?.possible, doing: !!(hear && o.doing) || !!(speak && t.doing), problem: (hear && o.problem) || (speak && t.problem) || '', knows, any: hear + speak > 0 };
}

// ---------------- the conversation ----------------

/**
 * out(what): { do: 'hear', id, chunks, ms }   write this down; answer with heard(id, words) or hearFailed(id, { status, message })
 *            { do: 'drop', id }               that is no longer wanted
 *            { do: 'send', words }            the next thing the person says; answer with sent(turn) or sendFailed({ status, message, asks, cancelled })
 *            { do: 'stop', turn, heard }      Atlas is to stop that answer; heard: what was said of it aloud; tell: say when it has stopped
 *            { do: 'say', seq, text, note }   say it after what is waiting; begins(seq) and ends(seq) come back. note: not a part of the answer
 *            { do: 'forget', seqs }           not needed any more, if it has not begun
 *            { do: 'hold' } { do: 'carry' }   be quiet at once and keep the place; go on from there
 *            { do: 'quiet' }                  throw away everything that is to be said
 *            { do: 'keep', words }            they could not be sent: put them where they are not lost
 *            { do: 'halt' }                   work: "stop" was said, and it is not known to belong to an answer of this conversation
 *            { do: 'end', why, message }      close the microphone. why: 'silence', 'lost', 'refused' or 'person'
 * where(): { seq, share }: what is said this moment, and how much of it is out.
 */
export class Talk {
  /** work: the answers are jobs that may take long, as in the Workspace. What is said meanwhile is added to them ({ do: 'add', words }, then added() or addFailed()), and only "stop" ends them. waits(): does the screen wait for words, so that a "yes" is one?
   * patience(): 'quick', 'normal' or 'patient'. hears(words): looks at what was said before it goes anywhere, and gives it back, or '' when it was for the screen; picks(): is the screen asking something that words may answer? */
  constructor(out, where = () => null, { work = false, waits = () => false, patience = () => 'normal', hears = w => w, picks = () => false } = {}) {
    Object.assign(this, { work, waits, patience, hears, picks }); this.empty = 0;
    this.out = what => { if (!this.over || what.do === 'end') out(what); }; this.where = where;
    this.over = false; this.muted = false; this.held = false; this.asked = null;
    this.floor = 0.005; this.echo = 0; this.person = 0; this.tail = 0; this.still = 0; this.alone = 0; this.t = 0; this.retryAt = 0; this.ids = 0; this.seqs = 0;
    this.ring = []; this.seg = null; this.cuts = []; this.ask = null; this.kept = ''; this.near = this.behind = '';
    this.turn = null; this.sending = null; this.early = []; this.line = []; this.now = null;
    this.you = ''; this.atlas = ''; this.trouble = ''; this.question = false;
  }

  /** Is an answer on its way, or being said? */
  get busy() { return !!this.sending || !!this.turn || this.line.length > 0; }
  /** For the screen. */
  get phase() {
    if (this.over) return 'off'; if (this.asked) return 'asks'; if (this.seg?.real || this.cuts.length || this.ask?.last) return this.seg && this.seg.quiet < PAUSE ? 'hear' : 'write';
    if (this.busy && !this.held && (this.now || this.line.some(x => x.begun) || (this.turn?.all.some(x => x.begun) && this.line.length))) return 'talk'; if (this.busy) return 'think'; return this.muted ? 'mute' : 'listen';
  }

  // ---- the microphone

  /** Another piece of sound: how loud it is, how long, and the sound itself. */
  feed(level, ms, chunk = null) {
    if (this.over) return; this.t += ms;
    if (this.asked) { this.asked.ms += ms; if (!this.asked.seen && this.asked.ms >= 3000) this.answered(); this.rest(ms); return; }
    if (this.muted) { this.pump(); this.rest(ms); return; }
    const sounds = !!this.now && !this.held; this.tail = sounds ? TAIL : Math.max(0, this.tail - ms); const high = sounds || this.tail > 0;
    // What the loudspeaker leaves behind must not count as somebody talking, so the bar is higher while Atlas talks.
    const loud = level > (high ? Math.max(LOUD, this.floor * 4, this.echo) : Math.max(0.005, this.floor * 2.5));
    if (!high) this.floor = level < this.floor ? level * 0.5 + this.floor * 0.5 : Math.min(0.05, this.floor + (loud ? 0.00002 : 0.0002) * ms / 10);
    if (!this.seg) {
      if (!loud) { this.ring.push({ chunk, ms }); this.trim(); this.pump(); this.rest(ms); return; }
      this.seg = { sound: this.ring, ms: this.ring.reduce((n, x) => n + x.ms, 0), spoke: 0, quiet: 0, run: 0, sum: 0, high, real: false, words: null, tries: 0, waits: 0 }; this.ring = [];
    }
    const s = this.seg; if (s.ms < MOST + 400) { s.sound.push({ chunk, ms }); s.ms += ms; }
    if (loud) { s.spoke += ms; s.run += ms; s.sum += level * ms; if (s.run >= 100 || !s.real) this.goesOn(s); else s.quiet += ms; } else { s.run = 0; s.quiet += ms; }
    if (!s.real && s.spoke >= (s.high ? OVER : REAL)) { s.real = true; this.trouble = ''; this.takesWord(); }
    if (!s.real) { if (s.quiet >= GIVE_UP) this.dropSeg(); this.rest(ms); return; }
    this.still = 0; this.alone = 0;
    if (s.ms >= MOST && !(this.ask && this.ask.seg === s)) { this.cuts.push(s); this.seg = null; }
    this.pump(); this.decide();
  }
  /** More was said after a pause: what was written down of it is only a half. */
  goesOn(s) { s.quiet = 0; s.words = null; s.tries = 0; if (this.ask?.seg === s) { const { id } = this.ask; this.ask = null; this.out({ do: 'drop', id }); } }
  /** Somebody talks while Atlas has the word. It is quiet at once, and whether it was meant so is seen from the words. */
  takesWord() { if (!this.busy || this.held) return; [this.behind, this.near] = this.around(); this.held = true; this.out({ do: 'hold' }); }
  trim() { let n = this.ring.reduce((sum, x) => sum + x.ms, 0); while (this.ring.length && n - this.ring[0].ms >= EARLIER) n -= this.ring.shift().ms; }
  dropSeg() { const s = this.seg; this.seg = null; if (!s) return; if (this.ask?.seg === s) { const { id } = this.ask; this.ask = null; this.out({ do: 'drop', id }); } this.ring = s.sound; this.trim(); }
  /** One recording at a time is written down, the oldest first. */
  pump() {
    if (this.ask || this.t < this.retryAt) return; const last = this.cuts.length > 0, s = last ? this.cuts.shift() : this.seg; if (!s || (!last && (!s.real || s.quiet < ASK || s.words !== null))) return;
    this.ask = { id: ++this.ids, seg: s, last }; this.out({ do: 'hear', id: this.ask.id, ms: s.ms, chunks: s.sound.map(x => x.chunk) });
  }
  heard(id, words) {
    if (this.over || this.ask?.id !== id) return; const { seg, last } = this.ask; this.ask = null; words = String(words ?? '').trim();
    if (last) { this.kept = both(this.kept, words); if (!this.seg?.real && !this.cuts.length) this.whole(this.kept); return; }
    seg.words = words; this.decide();
  }
  hearFailed(id, { status = 0, message = '' } = {}) {
    if (this.over || this.ask?.id !== id) return; const { seg, last } = this.ask; this.ask = null;
    if (status === 409 || status === 401 || status === 403) { this.end('refused', message); return; }
    // Somebody else's turn, or the last one is not quite over: that passes. Anything else is tried three times.
    if (status === 429 ? ++seg.waits <= 80 : status !== 400 && status !== 413 && ++seg.tries <= 2) { this.retryAt = this.t + (status === 429 ? 300 : 800 * seg.tries); if (last) this.cuts.unshift(seg); return; }
    if (status !== 400) this.trouble = message || 'That could not be written down. Say it again.';
    if (last) { if (!this.seg?.real && !this.cuts.length) this.whole(this.kept); return; }
    seg.words = ''; this.decide();
  }
  /** What becomes of the words, as soon as they are there and it has been quiet for long enough. */
  decide() {
    const s = this.seg; if (!s?.real || s.words === null || this.cuts.length || this.ask) return; const words = both(this.kept, s.words);
    if (!words) { if (!this.held && ++this.empty >= 2) this.trouble = 'I hear you, but I could not make out any words. Talk a little closer to the microphone, or choose another one.'; this.dropSeg(); this.carry(); return; }
    this.empty = 0;
    if (this.held) {
      // At the end of a question a short answer such as "yes" is meant, and so is a word that Atlas was only about to say.
      const asks = this.asking() || this.picks();
      if (isEcho(words, asks ? this.behind : this.near)) { this.echo = Math.min(0.2, Math.max(this.echo, s.sum / s.spoke * 1.5), this.person ? this.person * 0.7 : 1); this.dropSeg(); this.kept = ''; this.carry(); return; }
      if (!asks && isNod(words)) { this.dropSeg(); this.kept = ''; this.carry(); return; }
    }
    if (isHalt(words) || s.quiet >= (hangs(words) ? HANGING : isWhole(words) ? ENDS : PAUSE) * (PATIENCE[this.patience()] ?? 1)) { this.person = s.sum / s.spoke; this.whole(words); }
  }
  /** Is Atlas at the last sentence of its answer, and is that a question? */
  asking() { return !!this.now && !this.now.note && this.turn?.done === true && this.line.length === 1 && /[?？؟]["'”’)\]]*$/.test(this.now.text); }
  /** One thing was said to its end. known: the screen has seen to it already. */
  whole(words, known = false) {
    this.seg = null; this.ring = []; this.kept = ''; if (!words) { this.carry(); return; } this.you = words;
    if (!known) {
      const was = this.held, next = this.hears(words); if (this.over) return;
      // The screen asks something first. Work goes on meanwhile, an answer to talk does not.
      if (!next) { if (this.work || this.sending) { if (was) this.carry(); } else if (this.turn) this.stopTurn(); else if (was) this.quiet(); this.still = 0; this.alone = 0; this.tells(); return; }
      words = this.you = next;
    }
    // "Never mind" can also be the answer to something Atlas asked.
    if (isHalt(words) && (this.busy || !this.question)) { if (this.work) this.haltWork(); else this.stopTurn(); return; }
    // "Okay" while it works, or when nothing was asked, is no request.
    if (this.work && isNod(words) && !this.question && !this.waits() && !(this.turn?.done && /[?？؟]/.test(this.turn.all.at(-1)?.text ?? ''))) { this.carry(); return; }
    if (this.work && this.turn && !this.turn.done) { this.quiet(); this.out({ do: 'add', words }); return; }
    if (this.work && this.sending && !this.sending.cut) { this.sending.next = both(this.sending.next, words); return; }
    const was = this.busy && !this.sending; if (was) this.stopTurn();
    if (this.sending) { this.sending.next = both(this.sending.next, words); this.sending.cut = true; this.quiet(); return; }
    this.send(words);
  }
  /** The same as if it had been said, from a button. */
  quietly(words) { if (this.over) return; if (this.seg) this.dropSeg(); this.forgetSound(); this.line.length && !this.turn && this.quiet(); this.whole(words, true); }
  /** What the screen has to say about it, after everything else has become quiet. */
  tells() { const t = this.told; this.told = ''; if (t) this.say(t, true); }
  send(words) { this.echo *= 0.7; this.sending = { words, next: '', cut: false }; this.early = []; this.atlas = ''; this.question = false; this.out({ do: 'send', words }); }
  sent(turn) {
    const s = this.sending; if (this.over || !s) return; this.sending = null;
    if (s.cut) { if (turn) this.out({ do: 'stop', turn, heard: '', ...(this.work ? { tell: true } : {}) }); else if (this.work) this.out({ do: 'halt' }); if (s.next) this.send(s.next); return; }
    this.turn = { id: turn, done: !turn, all: [], working: false }; const early = this.early; this.early = []; for (const e of early) this.event(e); this.settle();
    // More was said meanwhile. It belongs to the work that has just begun; where there is no turn, it is the next request.
    if (s.next) { if (turn) this.out({ do: 'add', words: s.next }); else this.send(s.next); }
  }
  /** "Stop", said or pressed, where answers are work. Whether anything was stopped is said when it is known: see tell, and 'halt'. */
  haltWork() {
    if (this.over) return; if (this.seg) this.dropSeg(); const runs = !!this.turn && !this.turn.done;
    if (this.sending || runs) this.stopTurn(true); else { this.stopTurn(); this.out({ do: 'halt' }); }
  }
  /** The running work takes it along. */
  added() { if (!this.over) this.say('I take that along.', true); }
  /** It was over just then: the words are the next request. Else they are put where they are not lost. */
  addFailed(words, message = '') { if (this.over) return; if (this.sending) this.sending.next = both(this.sending.next, words); else if (!this.turn || this.turn.done) { this.turn = null; this.send(words); } else { this.trouble = message; this.out({ do: 'keep', words }); } }
  sendFailed({ status = 0, message = '', asks = false, cancelled = false } = {}) {
    const s = this.sending; if (this.over || !s) return; this.sending = null; if (this.held) this.carry();
    if (asks) { this.trouble = 'Your words were not sent, because Atlas waits for an answer first.'; this.asks(true); return; }
    if (!cancelled) this.out({ do: 'keep', words: both(s.words, s.next) });
    if (status === 409 || status === 401 || status === 403) { this.end('refused', message); return; }
    if (!cancelled) this.trouble = message;
  }

  // ---- the answer

  /** One of the 'home-live' events. Those of an answer that is over are of no interest. */
  event(e) {
    if (this.over || !e) return; if (this.sending) { if (this.early.length < 500) this.early.push(e); return; }
    const t = this.turn; if (!t || e.turn !== t.id || t.done) return;
    if (typeof e.text === 'string' && e.text.trim()) { const x = this.say(e.text.trim()); x.n = e.n; t.all.push(x); t.working = false; }
    // from: what comes before that counts as said already, and is not sent once more.
    if (e.reset) { const seqs = this.line.filter(x => !x.begun && !x.note && !(x.n < e.from)).map(x => x.seq); this.line = this.line.filter(x => !seqs.includes(x.seq)); t.all = t.all.filter(x => !seqs.includes(x.seq)); if (seqs.length) this.out({ do: 'forget', seqs }); }
    if (e.working) { t.working = true; if (!t.all.length && !this.line.length) this.say(this.work ? 'I am on it.' : 'One moment.', true); }
    if (e.asks) this.ownerAsked();
    // Stopped by somebody else, such as with a button in the chat: then it is quiet too.
    if (e.done && e.stopped) { t.done = true; this.stopTurn(); return; }
    if (e.done && this.work && (e.bad || !t.all.length)) this.say(e.bad ? 'That did not work. You can read why on the screen.' : 'I am done. The answer is on the screen.', true);
    if (e.done) { t.done = true; if (!this.work && !t.all.length && !this.trouble) this.trouble = e.bad ? 'That did not work. You can read why in the chat.' : 'The answer is on the screen.'; this.settle(); }
  }
  /** Something for the person that is no part of an answer, such as a reminder. */
  say(text, note = false) { const x = { seq: ++this.seqs, text, note, begun: false, over: false }; this.line.push(x); this.out({ do: 'say', seq: x.seq, text, note }); return x; }
  begins(seq) { const x = this.line.find(y => y.seq === seq); if (this.over || !x) return; x.begun = true; this.now = x; this.alone = 0; if (!x.note) { this.atlas = x.text; this.trouble = ''; } }
  ends(seq) { const x = this.line.find(y => y.seq === seq); if (this.over || !x) return; x.begun = true; x.over = true; this.atlas = x.note ? this.atlas : x.text; this.line = this.line.filter(y => y !== x); if (this.now === x) this.now = null; this.settle(); }
  settle() {
    if (this.turn?.done && !this.line.length) { this.question = /[?？؟]["'”’)\]]*$/.test(this.turn.all.at(-1)?.text ?? ''); this.turn = null; this.still = 0; }
    // Nothing is left to go on with: whoever talks now has the word anyway.
    if (!this.busy && this.held) { this.held = false; this.out({ do: 'carry' }); }
  }
  carry() { if (!this.held) return; this.held = false; this.out({ do: 'carry' }); }
  /** What of the answer was said aloud up to now. */
  aloud() { const w = this.where(); return (this.turn?.all ?? []).filter(x => x.begun).map(x => (x.over ? x.text : upTo(x.text, w?.seq === x.seq ? w.share : 0))).filter(Boolean).join(' ').slice(0, 4000); }
  /** The words that could come back as an echo: the last ones before this moment; and these with the next few. */
  around() {
    if (!this.now && this.tail <= 0) return ['', '']; const all = [...(this.turn?.all ?? []).filter(x => x.begun && x !== this.now), ...(this.now ? [this.now] : [])], w = this.where(), last = all.at(-1); if (!last) return ['', ''];
    const said = both(all.slice(0, -1).map(x => x.text).join(' '), last === this.now ? upTo(last.text, w?.seq === last.seq ? w.share : 0) : last.text), rest = last === this.now ? last.text.slice(upTo(last.text, w?.seq === last.seq ? w.share : 0).length) : '';
    const near = (t, n, end) => { const l = t.split(/(?<=\s)/); return l.length > 1 ? (end ? l.slice(-n) : l.slice(0, n)).join('') : end ? t.slice(-n * 3) : t.slice(0, n * 3); };
    const behind = near(said, 10, true); return [behind, behind + ' ' + near(rest.trim(), 3, false)];
  }
  quiet() { this.line = []; this.now = null; this.held = false; this.out({ do: 'quiet' }); }
  stopTurn(tell = false) {
    const t = this.turn, heard = this.aloud(); if (this.sending) { this.sending.cut = true; this.sending.next = ''; }
    this.quiet(); this.turn = null; this.still = 0; if (t?.id) this.out({ do: 'stop', turn: t.id, heard, ...(tell ? { tell } : {}) });
  }
  /** The button "Interrupt". */
  interrupt() { if (this.over || !this.busy) return; if (this.seg) this.dropSeg(); this.stopTurn(); }

  // ---- a question for the owner is on the screen: a spoken answer never counts, so nobody listens

  ownerAsked() { if (this.asked || this.over) return; this.asked = { seen: false, ms: 0 }; this.forgetSound(); this.carry(); this.say('I need your answer on the screen.', true); }
  /** What the screen shows: is a question open? */
  asks(on) { if (this.over) return; if (on) { this.ownerAsked(); this.asked.seen = true; } else if (this.asked?.seen) this.answered(); }
  answered() { this.asked = null; this.ring = []; this.still = 0; this.trouble = ''; }

  // ---- the rest

  forgetSound() { if (this.ask) { const { id } = this.ask; this.ask = null; this.out({ do: 'drop', id }); } this.seg = null; this.cuts = []; this.kept = ''; this.ring = []; }
  mute(on) { if (this.over || this.muted === on) return; this.muted = on; this.forgetSound(); if (on) this.carry(); }
  /** Nobody says anything: the microphone does not stay open for ever. */
  rest(ms) { if (this.work && this.busy && !this.asked) { this.alone = this.still = 0; return; } this.alone += ms; if (!this.busy || this.asked) this.still += ms; if (this.still >= SILENCE || this.alone >= FORGOTTEN) this.end('silence'); }
  lost() { this.end('lost'); }
  end(why = 'person', message = '') { if (this.over) return; this.forgetSound(); this.quiet(); this.over = true; this.turn = null; this.sending = null; this.out({ do: 'end', why, message }); }
}
