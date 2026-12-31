// Checks that Atlas runs itself, for lines of the list (parts/plan.ts) that are about a web page. A model ticked "keys 1 to 5
// switch patterns" when only a label changed, and "Stop" when the music went on. So the model gives, with the line, the page,
// a few steps and what must be true after them; Atlas opens the page anew, with nothing pressed before, does the steps and
// judges what try-page.ts measured. Nothing here opens a page: `judge` is handed the trial.
import { Script } from 'node:vm';
import { addressOf } from './served.ts';
import { TUNES, compareTune, tuneSays } from './tunes.ts';
import { BUSY, atPlace, parseSteps, tiny, type Step, type Trial, stepWords } from './try-page.ts';

/** program: the check of a program or server instead (trials.ts); page is empty then.
 *  A page that comes from a server of the project is named by its address, such as "/admin" (served.ts). start: the command of that server.
 *  before: what is done before the page is opened, in lines of a program, such as "POST /api/tools {...}". */
export type Check = { page: string; steps: string[]; expect: string[]; program?: string[]; start?: string; before?: string[] };
type Want = { kind: 'each' } | { kind: 'looks' | 'sound' | 'ended' | 'clean' } | { kind: 'text'; words: string; /** at some moment, not only at the end */ once?: boolean } | { kind: 'changed' | 'stays' | 'true' | 'rate'; js: string; /** what stands before === in it, read on its own, so that the facts can say what it really was */ left?: number; /** a rate that has to fall */ slower?: boolean; at?: number[]; /** what the last script among the steps has to answer */ is?: string };
/** last: the last thing the person does. mark: the one that must change what one sees; a "Stop" at the end only tidies up. */
export type Ready = { /** the line itself */ what: string; check: Check; steps: Step[]; wants: Want[]; last: number; mark: number; /** the line is about lights and the like: a button that looks pressed does not prove it */ strict: boolean; /** the tune the line names: its notes are compared */ tune?: string; /** "clicking a card changes its color": the change has to be where it was clicked */ there?: boolean; /** a picture that goes with music: that it stands still now is the opposite */ along?: boolean };
/** hint: the check itself could not be carried out, so it says nothing about the page. */
export type Verdict = { ok: boolean; facts: string; hint?: boolean };

export const MOST_CHECK_STEPS = 30;
export const FORMS = '"looks changed" (more than text looks different), "sound" (something can be heard), "sound ended", "text: words that must stand on the page", "value changed: a script expression", "value stays: a script expression" (when nothing may happen), "js: a script expression that must be true", "faster: a number of the page that moves on by itself" (for a speed), "no faults" (nothing reported, nothing missing, nothing wanted from the internet)';
/** The line is about something that reacts or changes, so that a count or a value alone does not prove it. */
const CHANGES = /\b(?:chang|switch|start|stop|flash|blink|animat|mov|follow|react|press|click|keys?\b|toggl|play|glow|dim|cho[os]|filter|sort|search|select|updat|calculat|count|revers|hid(?:e|den)|undo|redo)\w*/i;
/** The line is about something the person does. */
const DOES = /\b(?:press|click|keys?\b|button|space|slider|drag|switch|start|stop|play|toggl|typ(?:e|ing)\b)\w*/i;
/** What goes on by itself: no step can start it. */
const ALIVE = /\b(?:snow|rain|fall|mov|animat|twinkl|flicker|drift|scroll|run)\w*/i;
/** The person does something, in so many words. "There is a text box and an Add button" only says what is there. */
const ACTS = /\b(?:press|click|drag|toggl|typ(?:e[sd]?|ing)\b|(?:start|stop|play)(?!\w* button)|(?<!\b(?:an?|the) )switch|mov|turn|chang|open(?:s|ing)\b|shoot|jump|steer)\w*/i;
/** The line says that something does NOT happen. */
const NEVER = /\b(?:not|never|cannot|can't|doesn't|don't|won't|nothing|no longer|ignor\w*|refus\w*|unchanged|stays?|remains?)\b/i;
/** "lights.html" says nothing about lights. */
const about = (what: string) => what.replace(/[\w.\/\\-]+\.\w{2,5}\b/g, ' ');
// A small model writes on after the word that counts: "looks changed: the bulbs go dim, text: stopped". Each of these begins a new one.
const NEXT = /\s*(?:[,;]|\band\b)\s*(?=(?:text|js|value changed)\s*[:=]|looks changed\b|each step looks\b|sound ended\b|sound\s*(?:[,;:]|$)|no (?:faults|errors)\b)/i;
const LOOKS = /\b(lights?|lamps?|bulbs?|colou?rs?|patterns?|animat\w*|flash\w*|blink\w*|glow\w*)\b/i;
// "A new note stands on the list" is not about music.
const SOUND = /\b(sounds?|music|tune|melody|song|audio|beeps?|musical notes?|(?:with|to|on) (?:the|each|every) notes?|notes? (?:play|sound|ring)\w*|volume|mute[ds]?)\b/i, ENDS = /\b(stop\w*|paus\w*|mute[ds]?|ends?|ended|silen\w*|quiet)\b/i;
const flat = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n) : '');
const list = (v: unknown, cut?: RegExp): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? (cut ? v.split(cut) : [v]) : []).filter(x => typeof x === 'string' && x.trim()).map(x => (x as string).trim().slice(0, 4000));

/** The check a model gave with a line, in whichever of the easy forms: beside the line, or in "check". null: it gave none. */
export function checkOf(l: any): Check | null {
  const c = l?.check && typeof l.check === 'object' ? l.check : {}, page = flat(l?.page ?? c.page ?? (typeof l?.check === 'string' ? l.check : ''), 300);
  const steps = list(l?.steps ?? c.steps, /\n+/), raw = l?.expect ?? l?.expects ?? c.expect ?? c.expects;
  // One text may name several: "looks changed, sound". Words and expressions keep their commas.
  const expect = list(raw, /\n+/).flatMap(e => e.split(NEXT)).filter(Boolean).flatMap(e => /^\s*(text|js|true|value)\b/i.test(e) ? [e] : /^\s*(?:each step )?looks changed\s*(?::|each\b)|^\s*sound(?: ended)?\s*:/i.test(e) ? [/^\s*(?:each step looks changed|looks changed|sound ended|sound)/i.exec(e)![0].trim()] : e.split(/[,;]|\band\b/).map(x => x.trim()).filter(Boolean));
  const start = flat(l?.start ?? c.start, 300), before = list(l?.before ?? c.before, /\n+/).slice(0, 20);
  return page || steps.length || expect.length ? { page, steps: steps.filter((x, i) => i || !/^(?:open|load) (?:the |this )?(?:page|file)\.?$/i.test(x)).slice(0, 30), expect: expect.slice(0, 6), ...(start ? { start } : {}), ...(before.length ? { before } : {}) } : null;
}
export const sameCheck = (a?: Check, b?: Check) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const tuneOf = (what: string) => { const plain = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, ''); return TUNES.find(t => plain(what).includes(plain(t.title.replace(/ \(.*$/, ''))))?.name; };
/** "Number keys 1 to 5 switch between patterns" says itself how it is checked: every key, on a fresh page, must change what one sees. The first key comes last, because the page may open with its pattern, and once more after another: a pattern that fades can look like the first for a moment. */
export function ownCheck(what: string, page?: string): Check | null {
  what = about(what);
  // "The notes are those of Jingle Bells": Atlas knows that tune and compares it, whatever the model thought of.
  if (page && !ENDS.test(what) && /\b(?:notes?|tune|melody)\b/i.test(what) && /\b(?:right|correct\w*|match\w*|exact\w*|true|real|wrong)\b/i.test(what) && tuneOf(what)) return { page, steps: ['click Play'], expect: ['sound'] };
  const m = /\bkeys?\s+(\d)\s*(?:to|-|–|through|till|until)\s*(\d)\b/i.exec(what), from = Number(m?.[1]), to = Number(m?.[2]);
  if (!m || !page || to - from < 1 || !LOOKS.test(what)) return null;
  const keys = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  return { page, steps: [...keys.slice(1), from, ...(keys.length > 2 ? [keys[2], from] : [])].map(k => `press ${k}`), expect: ['each step looks changed'] };
}

const SLIDER = /\bspeed\b[\s\S]*\bslider\b|\bslider\b[\s\S]*\bspeed\b/i, KEPT = /\b(?:remember|kept|keep|sav|stor|reload|reopen)\w*/i;

/** "js: a > 1, the page shows the scene": the remark goes, when what stands before it can be read and the whole cannot. Only read here, never run. */
function code(js: string): string {
  const reads = (c: string) => { try { new Script(`(${c}\n)`); return true; } catch { return false; } };
  if (reads(js)) return js;
  // "speed === 2 and bulbs[0].color is '#fff' after the reload": what is meant can be written as a script. What stands in quotes stays as it is.
  const said = js.replace(/('[^']*'|"[^"]*")|\s+(?:after|once|when)\s+(?:the|a|it|that)\b[^'"]*$|\bis not\b|\b(?:is|equals)\b|\band\b|\bor\b/gi, (m, text) => text ?? (/^\s/.test(m) ? '' : /not/i.test(m) ? '!==' : /^and$/i.test(m) ? '&&' : /^or$/i.test(m) ? '||' : '==='));
  if (said !== js && compares(said) && reads(said)) return said;
  for (let i = js.length; (i = Math.max(js.lastIndexOf(',', i - 1), js.lastIndexOf(';', i - 1))) > 0;) if (reads(js.slice(0, i))) { if (/^[,;\s]*(?:and\s+)?then\b/i.test(js.slice(i))) throw new Error(`"${js.slice(0, 80)}" asks for two things one after the other. Put the first among the steps, as "js: ...", and only the last into "expect".`); return js.slice(0, i).trim(); }
  return js;
}
/** "a.length === 2" in its two halves. null: more than one comparison, or something around it. */
export function sides(js: string): { left: string; op: string; right: string } | null {
  const bare = js.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, m => '_'.repeat(m.length)); if (/&&|\|\||\?(?!\.)|=>|[`;]/.test(bare)) return null;
  const all = [...bare.matchAll(/(?<![=!<>])(?:[=!]==?|[<>]=?)(?!=)/g)]; if (all.length !== 1) return null;
  const at = all[0].index, left = js.slice(0, at).trim(), right = js.slice(at + all[0][0].length).trim(), fine = (c: string) => { try { new Script(`(${c}\n)`); return !!c; } catch { return false; } };
  return fine(left) && fine(right) ? { left, op: all[0][0], right } : null;
}
/** Can this be a script at all? "the colour index changed from 0" is a remark. */
const script = (js: string) => { for (const c of [`(${js}\n)`, js, `(async () => { ${js}\n})`]) try { new Script(c); return js; } catch { /* the next way */ } throw new Error(`"${js.slice(0, 80)}" is not a script expression. Write one that can be run on the page, for example "js: score > 0".`); };
/** "value changed: bulbs.length >= 30" asks whether that is so, not whether it changes. */
const compares = (js: string) => /[^=!<>]\s*(?:>=?|<=?|[=!]==?)\s*[^=<>]/.test(js.replace(/'[^']*'|"[^"]*"/g, "''").replace(/=>/g, ' '));
function want(e: string, read = false): Want {
  if (/^each step\b/i.test(e)) return { kind: 'each' };
  let m = /^text\s*[:=]\s*(["']?)([\s\S]+?)\1$/i.exec(e); if (m) { const cut = m[2].replace(/\s+(?:after|when|while)\s+(?:the |a |an |each |every )?(?:first|second|third|last|press|click|step|play|stop|key|space)[\s\S]*$/i, ''); if (cut && cut !== m[2]) return { kind: 'text', words: cut, once: true }; return { kind: 'text', words: /^("[^"]+"|“[^”]+”)/.exec(m[2])?.[1].slice(1, -1) ?? (m[2].replace(/\s+(?:is |are )?(?:shown|visible|displayed|appears?|next to|beside)\b[\s\S]*$/i, '') || m[2]) }; }
  m = /^(?:value|js)?\s*chang\w*\s*[:=]\s*([\s\S]+)$/i.exec(e); if (m && read && /^-?\d+(?:\.\d+)?(?:\s+(?:[—–-]\s|\()[\s\S]*)?$/.test(m[1].trim())) return { kind: 'true', js: String(parseFloat(m[1])), is: String(parseFloat(m[1])) };      // "js CELLS" and then "value changed: 20": its value is meant
  if (m && /^(?:-?[\d.]+|true|false|(['"`])(?:(?!\1)[^])*\1)$/.test(m[1].trim())) throw new Error(`"${e.slice(0, 60)}" is wrong in the check, not on the page: ${m[1].trim().slice(0, 40)} is a fixed value and can never change. Name what holds the value, for example "value changed: speed".`); if (m) { const js = script(code(m[1].trim())); return { kind: compares(js) ? 'true' : 'changed', js }; }
  m = /^(?:value|js)?\s*(?:stays?|unchanged|(?:does |did |has |is )?not chang\w*|(?:stays?|remains?) (?:the )?same)\s*[:=]\s*([\s\S]+)$/i.exec(e); if (m) return { kind: 'stays', js: script(code(m[1].trim())) };
  // "value: 160" after a step "js width": that is what the step has to answer.
  m = /^value\s*[:=]+\s*(?:is\s+)?(-?\d[\d.]*|(['"])(?:(?!\2)[^])*\2)$/i.exec(e.trim()); if (m) return { kind: 'true', js: m[1], is: m[2] ? JSON.stringify(m[1].slice(1, -1)) : String(Number(m[1])) };
  m = /^(?:js|true|value)\s*[:=]\s*(\[[\s\S]*\])$/i.exec(e.trim()); if (m) { try { return { kind: 'true', js: m[1], is: JSON.stringify(JSON.parse(m[1])) }; } catch { /* a script that makes a list */ } }
  m = /^(?:js|true|value)\s*[:=]\s*([\s\S]+)$/i.exec(e); if (m) return { kind: 'true', js: /^(?:both |all |(?:that|the|this) (?:last )?(?:expression|script|step|answer|value)s? (?:is |gives |are )?)?(?:true|1|!0)\b(?!\s*[=&|?.])/.test(m[1].trim()) ? code(m[1].trim()) : script(code(m[1].trim())) };
  m = /^(faster|slower)\s*[:=]\s*([\s\S]+)$/i.exec(e.trim()); if (m) return { kind: 'rate', js: script(code(m[2].trim())), slower: /^s/i.test(m[1]) };
  if (/\b(?:faster|slower|quicker)\b/i.test(e) && !/^\s*looks?\b/i.test(e)) throw new Error(`"${e.slice(0, 60)}" can be measured when a number of the page is named that moves on by itself, for example "faster: animTime". Set the slider in "steps" first.`);
  if (/\bno (?:\w+ )?(?:faults?|errors?)\b/i.test(e)) return { kind: 'clean' };
  if (/\b(sound|music|audio)\b.*\b(end|stop|gone|off|over|silen)\w*|\b(silen\w*|quiet|no (sound|music))\b/i.test(e)) return { kind: 'ended' };
  if (/\b(sound|music|audio|heard|hear)\b/i.test(e)) return { kind: 'sound' };
  if (/\b(looks?|visible|visibly|lights?|colou?rs?|moved?|picture)\b/i.test(e)) return { kind: 'looks' };
  throw new Error(`"${e.slice(0, 60)}" is not something Atlas can measure. "expect" takes: ${FORMS}.`);
}

/** "value changed: bulbs[0].color after the click is a different colour from before it": what is meant stands in it, or in the last thing the steps read. Six of nine lines were refused for such a remark, and a working page stayed unticked. What cannot be mended is given back as it is, and the model hears why. */
function mend(e: string, steps: Step[]): string {
  // "animTime advances about 3x faster": a number that the steps read as well.
  const speed = /^([A-Za-z_$][\w$]*(?:\.[\w$]+|\[\d+\])*)\s+(?:value\s+)?(?:advanc|grow|increas|run|mov|jump|chang|go|ris|climb|count)\w*\b[\s\S]*\b(faster|quicker|slower|(?:more|times|\d+\s*[x×]))\b/i.exec(e.trim());
  if (speed && steps.some(s => s.do === 'js' && s.text.includes(speed[1]))) return `${/slower/i.test(speed[2]) ? 'slower' : 'faster'}: ${speed[1]}`;
  if (/^(?:value\s*)?chang\w*\s*[:=]\s*-?\d+(?:\.\d+)?(?:$|\s+(?:[—–-]\s|\())/i.test(e.trim())) return e;      // a bare number: see want
  const m = /^((?:value\s*)?chang\w*)\s*[:=]\s*([\s\S]+)$/i.exec(e.trim()), bare = /^value\s+changed\W*$/i.test(e.trim()), t = m ? null : /^js\s*[:=]\s*([\s\S]+)$/i.exec(e.trim()); if (!m && !t && !bare) return e;
  try { want(e); return e; } catch (x) { if (/fixed value/.test(String((x as Error).message))) return e; }
  const read = steps.filter(s => s.do === 'js' && !/dispatchEvent|\bclick\s*\(|[^=!<>]=[^=>]/.test(s.text.replace(/'[^']*'|"[^"]*"/g, "''"))).map(s => s.text);
  if (bare) return read.length ? `value changed: ${read.at(-1)!}` : e;
  if (!m) { const test = read.findLast(r => compares(r) || /^!|\.(?:some|every|includes)\(/.test(r)); return test ? `js: ${test}` : e; }
  const names = m[2].match(/[A-Za-z_$][\w$]*(?:\.[\w$]+|\[\w+\]|\(\))*/g) ?? [], safe = (n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const name = names.find(n => n.length > 1 && !/^(?:true|false|null|typeof|new|in|of|is)$/.test(n) && read.some(r => new RegExp(`(?<![\\w$.'"])${safe(n)}(?![\\w$]|\\s*=>)`).test(r)));
  const best = name ?? read.at(-1) ?? names.find(n => /[.[]/.test(n)); return best ? `${m[1]}: ${best}` : e;
}

/** Words beside something that can be measured are only a remark. Alone they are no check, and the model hears that. */
function wantsOf(expect: string[], read: boolean): Want[] {
  let bad: unknown; const all = expect.flatMap(e => { try { return [want(e, read)]; } catch (x) { if (!bad || /can be measured when/.test(String((x as Error).message))) bad = x; return []; } });
  if (!all.length) throw bad;
  return all;
}

/** How much a number of the page grows in a second, by itself. */
const pace = (js: string) => `await (async () => { const n = () => Number(${js}), a = n(), t = performance.now(); await new Promise(r => setTimeout(r, 700)); return Math.round((n() - a) / (performance.now() - t) * 1e6) / 1000; })()`;

/** Makes a check ready to run, or throws a hint in plain words: what is missing, or why it would not prove the line. */
export function ready(line: string, check: Check): Ready {
  const what = about(line);
  if (!/\.html?$/i.test(check.page) && addressOf(check.page) === null) throw new Error('give "page", the page to open, for example "index.html".');
  if (!check.expect.length) throw new Error(`say in "expect" what must be true after the steps: ${FORMS}.`);
  if (check.steps.length > MOST_CHECK_STEPS) throw new Error(`a check has at most ${MOST_CHECK_STEPS} steps. Do only what this line says, on the freshly opened page.`);
  if (check.steps.some(s => /\bnew\s+(?:Drag|Mouse|Pointer|Touch)Event\b/.test(s))) throw new Error('a made-up mouse event proves nothing: the page can answer it and still not work with a real mouse. Use the steps of a person: "drag Milk to Eggs", "click Save", "double click Milk".');
  const steps = parseSteps(check.steps), asked = wantsOf(check.expect.map(e => mend(e, steps)), steps.some(s => s.do === 'js')), asks = asked.filter(w => w.kind !== 'looks'), has = (k: Want['kind']) => wants.some(w => w.kind === k); let wants = asked;
  // Reading a value is nothing the person does, unless the script itself clicks or sets something.
  const acts = (s: Step) => s.do !== 'wait' && s.do !== 'look' && s.do !== 'reload' && (s.do !== 'js' || /\bclick\s*\(|dispatchEvent|\.(?:value|checked)\s*=[^=]/.test(s.text));
  const last = steps.findLastIndex(acts), stops = (s: Step) => s.do !== 'js' && ENDS.test(s.text);
  const mark = !ENDS.test(what) && last > 0 && stops(steps[last]) ? steps.findLastIndex((s, i) => i < last && acts(s) && !stops(s)) : last;
  // "House at night with falling snow": whether it falls can be measured.
  const alone = ALIVE.test(what) && (what.trim().split(/\s+/).length <= (/\bfall(?:s|ing)\b/i.test(what) ? 6 : 5));
  if (last < 0) {
    if (has('sound') || has('ended') || has('each') || DOES.test(what)) { if (wants.some(w => w.kind !== 'text' && w.kind !== 'true' && w.kind !== 'clean') || ACTS.test(what) || wants.every(w => w.kind === 'clean')) throw new Error('give in "steps" what the person does, for example ["press 2"]. Without a step nothing can change.'); }
    // Nobody does anything: only what goes on by itself can be measured, not whether a picture is right.
    else if (has('looks') && !alone && asks.length) wants = asks;      // the rest of the check decides
    else if (has('looks') && !alone) throw new Error('nothing is done in "steps", so nothing can look changed, and Atlas cannot judge whether a picture is right. Send this line without "page", "steps" and "expect", and say in "seen" what you saw in the picture of try_page.');
  }
  // The tests stand among the steps ("js: running === false"), and "expect" says only "no faults": they are what must be true.
  if (wants.every(w => w.kind === 'clean')) for (const [i, s] of steps.entries()) if (s.do === 'js' && !acts(s) && compares(s.text)) wants.push({ kind: 'true', js: s.text, at: [i] });
  if (wants.every(w => w.kind === 'clean') && !/\b(?:file|internet|offline|errors?|faults?|loads?|opens?)\b/i.test(line)) throw new Error(`that a page reports no fault does not prove this line. Say in "expect" also what must be true: ${FORMS}.`);
  // Too weak to prove the line: the label is exactly what was right while the lights stood still. So Atlas looks at the page as well. How many lights there are can be counted.
  if (LOOKS.test(what) && CHANGES.test(what) && !has('looks') && !has('each') && !has('rate')) {
    if (last < 0) throw new Error('this line is about what one sees, and a text or a value can be right while the page looks the same. Give in "steps" what the person does, and add "looks changed" to "expect".');
    wants.push({ kind: 'looks' });
  }
  if (SOUND.test(what) && ENDS.test(what) && !has('ended')) throw new Error('this line is about sound that stops. Start the sound in "steps", then stop it, and put "sound ended" in "expect".');
  if (LOOKS.test(what) && SOUND.test(what) && !ENDS.test(what) && last >= 0 && !has('sound')) wants.push({ kind: 'sound' });
  if (SOUND.test(what) && !has('sound') && !has('ended')) throw new Error('this line is about sound. Put "sound" in "expect" (or "sound ended" when it must stop).');
  if (has('rate') && last < 0) throw new Error('give in "steps" what makes it faster, for example ["type 3 in #speed"].');
  // The number beside the slider went from 1.0 to 2.5, and that was all that was proved.
  if (SLIDER.test(what) && !KEPT.test(what) && last >= 0 && wants.every(w => w.kind === 'text' || w.kind === 'clean' || (w.kind === 'changed' && /^[^\s+]*\b(?:textContent|innerText|innerHTML|value)$/.test(w.js)))) throw new Error('the slider or the number beside it does not prove that anything moves faster. Name in "expect" a number of the page that moves on by itself, for example "faster: animTime".');
  // Nothing in between, or a count that nobody said would change: this can never hold, and the page was called broken for it.
  for (const w of wants) if (w.kind === 'changed') {
    const count = /\.(?:length|size)\s*$/.test(w.js) && !CHANGES.test(what) && !ALIVE.test(what) && !/\b(?:add|remov|delet|creat|grow|more|fewer|appear|new|spawn|clear|empt)\w*/i.test(what), idle = steps.every(s => s.do === 'look' || (s.do === 'js' && !acts(s)));
    if (count || idle) throw new Error(`"value changed: ${w.js.slice(0, 60)}" does not fit this line: ${idle ? 'nothing is done in "steps", so no value can change' : 'nothing in the line says that this number changes'}. Say what must be true instead, for example "js: ${w.js.slice(0, 60)} > 0".`);
  }
  // "click Open, js count, click Done, js count" with "js: count === 1, js: count === 2": each test belongs to the reading in its place, not to the end. Asked at the end, a right page failed five times.
  const byLeft = new Map<string, (Want & { kind: 'true' })[]>(), tidy = (t: string) => t.replace(/[\s;]+/g, '').replace(/"/g, "'");
  for (const w of wants) if (w.kind === 'true' && !w.at && w.is === undefined) { const c = sides(w.js); if (c && /^===?$/.test(c.op)) { const k = tidy(c.left); byLeft.set(k, [...(byLeft.get(k) ?? []), w as Want & { kind: 'true' }]); } }
  for (const [left, l] of byLeft) {
    const reads = steps.flatMap((s, i) => (s.do === 'js' && tidy(s.text) === left ? [i] : [])); if (l.length < 2 || reads.length !== l.length) continue;
    l.forEach((w, n) => { const right = sides(w.js)!.right; try { const v = new Script(`JSON.stringify(${right})`).runInNewContext({}, { timeout: 50 }); if (typeof v === 'string') { w.is = v; w.at = [reads[n]]; w.js = sides(w.js)!.left; } } catch { /* it names something of the page: asked at the end */ } });
  }
  // A value is read just before the last thing the person does, and again at the end.
  const out = [...steps]; let at = Math.max(0, last), near = mark < 0 ? last : mark;
  const keeps = steps.findLastIndex(s => s.do === 'reload') > last;
  const ends: (Want & { kind: 'true' })[] = [];
  const js = (text: string): Step => ({ do: 'js', text: text.slice(0, 4000), times: 1, ms: 0 });
  for (const w of wants) {
    // What is kept over a reload differs from how the page first opened, not from the moment before the last click.
    if (w.kind === 'changed' || w.kind === 'stays' || w.kind === 'rate') { const from = keeps ? 0 : at, read = js(w.kind !== 'rate' ? w.js : pace(w.js)); out.splice(from, 0, read); out.push(read); w.at = [from, out.length - 1]; if (near >= from) near++; at++; for (const o of wants) if (o !== w && 'at' in o && o.at) { o.at = o.at.map(i => (i >= from ? i + 1 : i)); } }
    else if (w.kind === 'true' && w.is !== undefined && !w.at) {
      const i = out.findLastIndex((s, i) => s.do === 'js' && !wants.some(o => 'at' in o && o.at?.includes(i))); if (i < 0) throw new Error(`"value: ${w.js.slice(0, 40)}" does not say what has this value. Give the comparison itself, for example "js: speed === ${w.js.slice(0, 40)}".`);
      w.js = out[i].text; w.at = [i];
    } else if (w.kind === 'true' && /^(?:both |all |(?:that|the|this) (?:last )?(?:expression|script|step|answer|value)s? (?:is |gives |are )?)?(?:true|1|!0)\b[\s.]*$/.test(w.js.replace(/\s+(?:[—–-]\s|\()[\s\S]*$/, ''))) {
      // "js: true" is true on every page. What was meant is the answer of the last script among the steps.
      const i = out.findLastIndex((s, i) => s.do === 'js' && !wants.some(o => 'at' in o && o.at?.includes(i))); if (i < 0) throw new Error('"js: true" is always true. Give in "expect" the script expression itself, for example "js: score > 0".');
      w.js = out[i].text; w.at = [i];
    } else if (w.kind === 'true' && !w.at) { out.push(js(w.js)); w.at = [out.length - 1]; ends.push(w); }
  }
  // Read last of all: "it was 3" says more than "it is not 4".
  for (const w of ends) { const c = sides(w.js); if (c) { out.push(js(c.left)); w.left = out.length - 1; } }
  const tune = SOUND.test(what) || has('sound') ? tuneOf(what) : undefined;
  return { what: line, check, steps: out, wants, last: last < 0 ? last : at, mark: near, ...(tune ? { tune } : {}), ...(/\bclick\w*\s+(?:on\s+)?(?:a|an|any|each|every|one)\s+(?:\w+\s+){1,2}(?:chang|flip|turn|(?:re)?colou?r)\w*\s+(?:its|it)\b/i.test(what) ? { there: true } : {}), ...(LOOKS.test(what) && SOUND.test(what) && !ENDS.test(what) ? { along: true } : {}), strict: LOOKS.test(what) && (/\b(lights?|lamps?|bulbs?|patterns?)\b/i.test(what) || !/\b(buttons?|tabs?|menus?|sliders?|checkbox\w*|selected|highlight\w*)\b/i.test(what)) };
}

/** Begins what is said about a page that never got as far as the steps. */
export const BROKE = 'the page broke while it was opening';
const REST = ' (the page moves all the time, so a small change can be missed)';
const words = (s: Step) => stepWords(s).slice(0, 80);
const low = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
/** What of these words the page does not show. "$21,252.15, 72, $295.17" are three things that stand in different places, and "Revenue $21,252.15" is a title with its number somewhere near it. */
function gone(v: Trial['seen'][number], words: string): string[] {
  const all = low(`${v.text}\n${v.all ?? ''}`), bare = (t: string) => t.split(' ').map(x => x.replace(/^[^\p{L}\p{N}$€£+-]+|[^\p{L}\p{N}%]+$/gu, '')).filter(Boolean), tokens = bare(all), there = new Set(tokens);
  const has = (p: string) => { const q = low(p); for (let i = all.indexOf(q); i >= 0; i = all.indexOf(q, i + 1)) if (!(/\d$/.test(q) && /\d/.test(all[i + q.length] ?? '')) && !(/^\d/.test(q) && /\d/.test(all[i - 1] ?? ''))) return true; const l = bare(low(p)); if (l.length < 2 || l.length > 6 || !l.some(w => /\d/.test(w)) || !l.every(w => there.has(w))) return false;
    // "Orders 72" is a small title with its number below it. A long number is the same number wherever it stands, a short one has to stand close by.
    return l.some(w => /\d[\d.,]{2,}/.test(w)) || tokens.some((_, i) => { const near = tokens.slice(i, i + l.length + 2); return l.every(w => near.includes(w)); }); };
  if (has(words)) return [];
  const parts = words.split(/\s*[,;|]\s+(?:and\s+)?|\s+\/\s+|\s+and\s+/).map(p => p.replace(/^(["'])(.+)\1$/, '$2').trim()).filter(Boolean);
  return parts.length > 1 ? parts.filter(p => !has(p)) : [words];
}
/** "text: 1,000.00, 0.00, error hidden": the last one says what is so, and stands on no page. A number that is missing stays a fault. */
const remark = (v: Trial['seen'][number], lost: string[], words: string) => { const all = low(`${v.text}\n${v.all ?? ''}`), parts = words.split(/\s*[,;|]\s+|\s+and\s+/).length;
  return lost.length < parts && lost.every(l => { const n = l.match(/\d[\d.,]*\d|\d/g) ?? []; return l.includes(' ') && (n.length ? l.split(/\s+/).length > 3 && n.every(x => all.includes(x)) : /^[a-z]/.test(l)); }); };
/** The same key twice: it may be on and off again, and then the check is wrong and not the page. */
const twice = (steps: Step[]) => { if (steps.some(s => s.do === 'type')) return ''; const l = steps.filter(s => s.do === 'press' || s.do === 'click').map(words), n = l.find((w, i) => l.indexOf(w) !== i); return n ? `. But ${n.includes('"') ? n : `"${n}"`} is done more than once in this check, and the second time may undo the first: look at the check as well` : ''; };
/** What the trial proves. The facts are what was measured, short enough for a small memory. */
export function judge(r: Ready, t: Trial): Verdict {
  const { steps, last, mark } = r, moves = Math.max(0, ...t.seen.map(v => v.self ?? 0)), seen = t.seen, end = seen.at(-1), bad: string[] = [], good: string[] = [], wrong: string[] = [];
  if (t.halted) return { ok: false, facts: `${BROKE}: ${flat(t.faults.find(f => !f.text.startsWith('console.'))?.text, 240)}. No step was done` };
  if (t.stuck !== undefined || !end || seen.length < steps.length + 1 - r.wants.filter(w => 'left' in w && w.left !== undefined).length) return { ok: false, facts: t.dead || `the page stopped answering ${t.stuck ? `at "${words(steps[t.stuck - 1])}"` : 'while it was opening'}${t.hang ? `. It was in ${t.hang.at.join('; called from ')}${t.hang.vars.length ? `, with ${t.hang.vars.join(', ')}` : ''}: look for the loop that never ends there` : ''}` };
  const mine = new Set(r.wants.flatMap(w => [...(('at' in w && w.at) || []), ...('left' in w && w.left !== undefined ? [w.left] : [])]));
  steps.forEach((s, i) => { const v = seen[i + 1]; if (!v) return; if (v.said !== undefined && !mine.has(i) && s.do !== 'js') wrong.push(`"${words(s)}" could not be done: ${v.said.slice(0, 120)}`);
    else if (s.do === 'js' && !mine.has(i) && /^that failed/.test(v.said ?? '')) wrong.push(`the step "${words(s)}" itself has a fault and was not done: ${v.said!.slice(0, 160)}`); });
  const small = (v: Trial['seen'][number]) => { const s = steps[seen.indexOf(v) - 1]; return !!s && tiny(s, v.moved, moves, v.near); };
  const real = (v: Trial['seen'][number]) => r.strict && v.only || small(v) || (r.there && v.near === false) ? 0 : v.moved ?? 0;
  const did = last >= 0 ? `"${words(steps[last])}"` : 'opening';
  for (const w of r.wants) {
    if (w.kind === 'clean') { const n = t.faults.reduce((x, f) => x + f.times, 0), what = [n ? `the page reported ${n} fault${n === 1 ? '' : 's'}` : '', t.missing.length ? `it did not get ${t.missing.slice(0, 3).join(', ')}` : '', t.outside.length ? `it wanted from the internet: ${t.outside.slice(0, 3).join(', ')}` : ''].filter(Boolean); if (what.length) bad.push(what.join(', ')); else good.push('the page reported no fault and wanted nothing from the internet'); continue; }
    if (w.kind === 'looks' && last < 0) { const m = moves; if (m) good.push(`something on the page moves by itself, with nothing pressed (${m}% of it at a time)`); else bad.push('nothing on the page moves by itself, with nothing pressed'); continue; }
    if (w.kind === 'each') {
      // A step that is done twice has to change something once.
      const all = new Set(steps.map(words)), alive = new Set(steps.filter((_, i) => real(seen[i + 1]) || seen[i + 1].livelier || seen[i + 1].calmer).map(words));
      const dead = [...all].flatMap(n => (alive.has(n) || !/^(press|click|hold) /.test(n) ? [] : [`"${n}"`]));
      // Two patterns that both run all the time can look alike: "a dot runs left" and "a dot runs right". Then a step that was not seen to work is not called dead.
      const busy = moves > BUSY;
      if (dead.length && busy && alive.size) good.push(`${[...alive].map(n => `"${n}"`).join(', ')} changed what one sees, on a freshly opened page. Whether ${dead.join(', ')} did could not be told, because the page moves all the time`);
      else if (dead.length) bad.push(`${dead.join(', ')} changed at most a text or a button, and nothing else one can see, on a freshly opened page with nothing else pressed before`); else good.push(`each of ${all.size} steps changed what one sees, on a freshly opened page`);
    } else if (w.kind === 'looks') { const did = mark >= 0 ? `"${words(steps[mark])}"` : 'opening', after = seen.slice(mark + 1, mark < last ? last + 1 : undefined), m = Math.max(...after.map(real)), button = after.some(v => v.only && v.moved), live = after.some(v => v.livelier), still = !r.along && after.some(v => v.calmer);
      if (m || live || still) good.push(still && !m && !live ? `after ${did}, something that moved or flashed before stands still` : m ? `after ${did}, ${m}% of the page besides the text looked different` : `after ${did}, something moves or flashes that did not before`);
      // "Adding an expense updates the total": in most apps what changes are words. On a canvas, or when colors and the like are meant, a label proves nothing.
      else if (!LOOKS.test(about(r.what)) && mark >= 0 && !end.canvas && seen[mark + 1].text !== seen[mark].text) good.push(`after ${did}, the text of the page changed`);
      else if (r.along && after.some(v => v.calmer)) bad.push(`after ${did}, what moved or flashed before stands still`);
      else if (after.some(small)) bad.push(`after ${did}, only ${Math.max(...after.map(v => v.moved ?? 0))}% of the page looked different, no more than what moves there by itself`);
      else bad.push(`after ${did}, ${button ? 'ONLY A BUTTON OR SLIDER LOOKED DIFFERENT: nothing else on the page changed' : seen[mark + 1].text === seen[mark]?.text ? 'nothing changed at all' : 'ONLY THE TEXT CHANGED: nothing else on the page looked different'}${moves > BUSY ? REST : ''}`); }
    else if (w.kind === 'sound') { const after = seen.slice(mark + 1); if (after.some(v => v.sound?.heard)) good.push(`after ${did}, sound could be heard`); else bad.push(`after ${did}, nothing could be heard${end.sound?.held ? ' (the page has not started its sound: a browser allows that only after a key or a click)' : ''}`); }
    else if (w.kind === 'ended') { const s = end.sound, on = !!s && (s.heard || s.now > 0 || s.later > 0);
      if (!seen.slice(0, -1).some(v => v.sound?.heard)) bad.push('no sound was heard before the last step, so its end proves nothing. Start the sound in "steps" first');
      else if (on) bad.push(`at the end ${s!.heard ? 'something can still be heard' : 'nothing is heard right now'}, with ${s!.now} notes sounding and ${s!.later} still to come`);
      else good.push('sound was heard, and at the end nothing can be heard and no notes are left to come'); }
    else if (w.kind === 'text') { const lost = (w.once ? seen : [end]).map(v => gone(v, w.words)).sort((a, b) => a.length - b.length)[0];
      if (!lost.length) good.push(`the page shows "${w.words.slice(0, 60)}"`); else {
        const what = lost.slice(0, 3).map(l => `"${l.slice(0, 60)}"`).join(', '), when = w.once ? -1 : seen.findLastIndex(v => gone(v, lost.join(', ')).length < lost.length), before = steps.slice(0, Math.max(0, when)).findLast(s => s.do !== 'look' && s.do !== 'js'), found = when < 0 ? [] : lost.filter(l => !gone(seen[when], l).length);
        if (remark(end, lost, w.words)) wrong.push(`the page does not show ${what}. If that only says what is so, leave it out: "text" takes the words that stand on the page and nothing else`);
        else bad.push(`the page does not show ${what} ${w.once ? 'at any moment' : 'at the end'}${found.length ? `. It showed "${found[0].slice(0, 60)}" ${before ? `after "${words(before)}"` : 'when it had opened'}` : ''}`); } }
    else if (w.kind === 'rate') { const [a, b] = w.at!.map(i => Number(seen[i + 1].said ?? NaN)), name = w.js.slice(0, 60), told = `${name} grows by ${a} a second before ${did} and by ${b} after it`;
      if (!Number.isFinite(a) || !Number.isFinite(b)) wrong.push(`${name} could not be read as a number: ${(seen[w.at![0] + 1].said ?? '').slice(0, 120)}`);
      else if (!a && !b) wrong.push(`${name} stands still before and after ${did}. Start what moves it in "steps" first, or name another number`);
      else (w.slower ? Math.abs(b) < Math.abs(a) * 0.85 : Math.abs(b) > Math.abs(a) * 1.15) ? good.push(told) : bad.push(told); }
    else if (w.kind === 'stays') { const a = seen[w.at![0] + 1].said ?? '', b = seen[w.at![1] + 1].said ?? '', name = w.js.slice(0, 60);
      if (/^that failed/.test(a) || /^that failed/.test(b)) wrong.push(`${name} could not be read: ${(/^that failed/.test(a) ? a : b).slice(0, 120)}`);
      else if (a === b) good.push(`${name} was ${a.slice(0, 60)} before ${did} and still is`); else bad.push(`${name} went from ${a.slice(0, 40)} to ${b.slice(0, 40)}`); }
    else if (w.kind === 'changed') { const a = seen[w.at![0] + 1].said ?? '', b = seen[w.at![1] + 1].said ?? '', name = w.js.slice(0, 60);
      if (/^that failed/.test(a) || /^that failed/.test(b)) wrong.push(`${name} could not be read: ${(/^that failed/.test(a) ? a : b).slice(0, 120)}`);
      else if (a === b && NEVER.test(r.what)) wrong.push(`${name} was ${a.slice(0, 60)} before ${did} and the same at the end. The line says that something does not happen: if that is meant, write "value stays: ${name}"`);
      else if (a === b) bad.push(`${name} was ${a.slice(0, 60)} ${last < 0 ? 'when the page had opened' : `before ${did}`} and the same at the end`); else good.push(`${name} went from ${a.slice(0, 40)} to ${b.slice(0, 40)}`); }
    else { const a = seen[w.at![0] + 1].said ?? ''; if (/^that failed/.test(a)) wrong.push(`${w.js.slice(0, 60)} could not be read: ${a.slice(0, 120)}`); else if (w.is !== undefined) (a === w.is ? good : bad).push(`${w.js.slice(0, 60)} gave ${a.slice(0, 60)}${a === w.is ? '' : `, not ${w.is.slice(0, 60)}`}`); else if (a === 'true' || /^\{/.test(a)) good.push(`${w.js.slice(0, 60)} is ${a === 'true' ? 'true' : 'there'}`); else if (!/^(?:false|null|undefined|0|"")$/.test(a)) wrong.push(`${w.js.slice(0, 100)} gave ${a.slice(0, 80)}, which is neither true nor false. Say what it must be, for example "js: ${w.js.slice(0, 60)} === 2"`); else { const real = w.left === undefined ? '' : seen[w.left + 1]?.said ?? ''; bad.push(real && !/^that failed/.test(real) ? `${w.js.slice(0, 100)} is not true: it was ${real.slice(0, 80)}${twice(steps)}` : `${w.js.slice(0, 60)} gave ${a.slice(0, 120)}, not true${twice(steps)}`); } }
  }
  // Something can be heard, but is it the tune? A note or two may be somebody's own arrangement.
  const played = r.tune ? compareTune(seen.reduce((n, v) => ((v.sound?.notes?.length ?? 0) > n.length ? v.sound!.notes : n), [] as string[])) : null;
  if (played && played.tune.name === r.tune) { if (played.wrong.length > 2) bad.push(tuneSays(played)); else if (!played.wrong.length) good.push(`the ${played.of} notes are those of ${played.tune.title}`); }
  if (bad.length) steps.forEach((s, i) => { if (seen[i + 1]?.loose) wrong.push(`no button is called "${s.text.slice(0, 40)}", only some text with this word was clicked`); });
  // A click beside the lamp is no fault of the page.
  const missed = bad.length ? steps.findIndex((s, i) => atPlace(s) && seen[i + 1]?.near === false) : -1;
  if (missed >= 0) wrong.push(`"${words(steps[missed])}" changed nothing at that place, so perhaps nothing is there. "click js [thing.x, thing.y]" clicks where a script says it is. For a thing drawn on a canvas, add where the canvas begins: canvas.getBoundingClientRect()`);
  if (wrong.length) return { ok: false, hint: true, facts: `the check could not be carried out: ${wrong.join('; ')}. Either the page lacks this, or the check is wrong. Look, then repair the one or the other`.slice(0, 600) };
  // The values are right, and on a page where everything moves one small change does not stand out: that is no proof against the page.
  // A click on one lamp changes so little that no picture can prove it there, and four rounds went by over that. The value did change: that is said, and what could not be measured as well.
  const spot = last >= 0 && (atPlace(steps[last]) || steps[last].do === 'js');
  if (bad.length === 1 && bad[0].endsWith(REST) && spot && r.wants.some(w => w.kind === 'changed')) return { ok: true, facts: `${good.join('; ')}. Whether one sees it could not be measured, because the page moves all the time`.slice(0, 600) };
  if (bad.length === 1 && bad[0].endsWith(REST) && r.wants.some(w => w.kind === 'true' || w.kind === 'changed')) return { ok: false, hint: true, facts: `${good.join('; ')}. But whether it can be seen could not be told, because the page moves all the time`.slice(0, 600) };
  // One key on a page where all lights run: nothing was seen, and nothing can be said. The line about all keys is another matter: there the others show that a change can be seen.
  if (bad.length === 1 && bad[0].endsWith(REST)) return { ok: false, hint: true, facts: `${good.length ? good.join('; ') + '. But whether' : 'whether'} ${did} changed what one sees could not be told, because the page moves all the time. Let the check also name a value, for example "value changed: pattern"`.slice(0, 600) };
  // Bulbs that vanish because the drawing stopped look changed as well: a page that breaks proves nothing. What a page only writes to its log is no break.
  const broke = t.faults.filter(f => !f.text.startsWith('console.'));
  if (!bad.length && broke.length) bad.push(`${good.join('; ').slice(0, 250)}, BUT the page broke ${broke[0].step ? `at "${words(steps[broke[0].step - 1])}"` : 'while it was opening'}`);
  const faults = t.faults.reduce((n, f) => n + f.times, 0);
  if (bad.length && faults) bad.push(`the page reported ${faults} fault${faults === 1 ? '' : 's'}, first: ${t.faults[0].text.slice(0, 160)}`);
  if (bad.length && t.missing.length) bad.push(`the page did not get: ${t.missing.slice(0, 3).join(', ')}`);
  return { ok: !bad.length, facts: (bad.length ? bad : good).join('; ').slice(0, 600) };
}
