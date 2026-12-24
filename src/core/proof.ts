// Checks that Atlas runs itself, for lines of the list (parts/plan.ts) that are about a web page. A model ticked "keys 1 to 5
// switch patterns" when only a label changed, and "Stop" when the music went on. So the model gives, with the line, the page,
// a few steps and what must be true after them; Atlas opens the page anew, with nothing pressed before, does the steps and
// judges what try-page.ts measured. Nothing here opens a page: `judge` is handed the trial.
import { parseSteps, type Step, type Trial } from './try-page.ts';

export type Check = { page: string; steps: string[]; expect: string[] };
type Want = { kind: 'each' } | { kind: 'looks' | 'sound' | 'ended' } | { kind: 'text'; words: string } | { kind: 'changed' | 'true'; js: string; at?: number[] };
/** last: the last thing the person does. mark: the one that must change what one sees; a "Stop" at the end only tidies up. */
export type Ready = { check: Check; steps: Step[]; wants: Want[]; last: number; mark: number; /** the line is about lights and the like: a button that looks pressed does not prove it */ strict: boolean };
/** hint: the check itself could not be carried out, so it says nothing about the page. */
export type Verdict = { ok: boolean; facts: string; hint?: boolean };

export const MOST_CHECK_STEPS = 10;
export const FORMS = '"looks changed" (more than text looks different), "sound" (something can be heard), "sound ended", "text: words that must stand on the page", "value changed: a script expression", "js: a script expression that must be true"';
const LOOKS = /\b(lights?|lamps?|bulbs?|colou?rs?|patterns?|animat\w*|flash\w*|blink\w*|glow\w*)\b/i;
const SOUND = /\b(sounds?|music|tune|melody|song|audio|beeps?|notes?|volume|mute[ds]?)\b/i, ENDS = /\b(stop\w*|paus\w*|mute[ds]?|ends?|ended|silen\w*|quiet)\b/i;
const flat = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n) : '');
const list = (v: unknown, cut?: RegExp): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? (cut ? v.split(cut) : [v]) : []).filter(x => typeof x === 'string' && x.trim()).map(x => (x as string).trim().slice(0, 400));

/** The check a model gave with a line, in whichever of the easy forms: beside the line, or in "check". null: it gave none. */
export function checkOf(l: any): Check | null {
  const c = l?.check && typeof l.check === 'object' ? l.check : {}, page = flat(l?.page ?? c.page ?? (typeof l?.check === 'string' ? l.check : ''), 300);
  const steps = list(l?.steps ?? c.steps, /\n+/), raw = l?.expect ?? l?.expects ?? c.expect ?? c.expects;
  // One text may name several: "looks changed, sound". Words and expressions keep their commas.
  const expect = list(raw, /\n+/).flatMap(e => /^\s*(text|js|true|value)\b/i.test(e) ? [e] : e.split(/[,;]|\band\b/).map(x => x.trim()).filter(Boolean));
  return page || steps.length || expect.length ? { page, steps: steps.slice(0, 30), expect: expect.slice(0, 6) } : null;
}
export const sameCheck = (a?: Check, b?: Check) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** "Number keys 1 to 5 switch between patterns" says itself how it is checked: every key, on a fresh page, must change what one sees. The first key comes last, because the page may open with its pattern, and once more after another: a pattern that fades can look like the first for a moment. */
export function ownCheck(what: string, page?: string): Check | null {
  // "Lights flash in time with the notes": on the freshly opened page, whatever pattern it opens with, playing must be seen and heard.
  if (page && LOOKS.test(what) && SOUND.test(what) && !ENDS.test(what) && /\b(time|beat|rhythm|sync\w*|notes?|along|dance|music)\b/i.test(what) && /\bplay\b/i.test(what)) return { page, steps: ['click Play'], expect: ['looks changed', 'sound'] };
  const m = /\bkeys?\s+(\d)\s*(?:to|-|–|through|till|until)\s*(\d)\b/i.exec(what), from = Number(m?.[1]), to = Number(m?.[2]);
  if (!m || !page || to - from < 1 || !LOOKS.test(what)) return null;
  const keys = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  return { page, steps: [...keys.slice(1), from, ...(keys.length > 2 ? [keys[2], from] : [])].map(k => `press ${k}`), expect: ['each step looks changed'] };
}

function want(e: string): Want {
  if (/^each step\b/i.test(e)) return { kind: 'each' };
  let m = /^text\s*[:=]\s*(["']?)([\s\S]+?)\1$/i.exec(e); if (m) return { kind: 'text', words: m[2] };
  m = /^(?:value|js)?\s*chang\w*\s*[:=]\s*([\s\S]+)$/i.exec(e); if (m) return { kind: 'changed', js: m[1].trim() };
  m = /^(?:js|true|value)\s*[:=]\s*([\s\S]+)$/i.exec(e); if (m) return { kind: 'true', js: m[1].trim() };
  if (/\b(sound|music|audio)\b.*\b(end|stop|gone|off|over|silen)\w*|\b(silen\w*|quiet|no (sound|music))\b/i.test(e)) return { kind: 'ended' };
  if (/\b(sound|music|audio|heard|hear)\b/i.test(e)) return { kind: 'sound' };
  if (/\b(looks?|visible|visibly|lights?|colou?rs?|moved?|picture)\b/i.test(e)) return { kind: 'looks' };
  throw new Error(`"${e.slice(0, 60)}" is not something Atlas can measure. "expect" takes: ${FORMS}.`);
}

/** Makes a check ready to run, or throws a hint in plain words: what is missing, or why it would not prove the line. */
export function ready(what: string, check: Check): Ready {
  if (!/\.html?$/i.test(check.page)) throw new Error('give "page", the page to open, for example "index.html".');
  if (!check.expect.length) throw new Error(`say in "expect" what must be true after the steps: ${FORMS}.`);
  if (check.steps.length > MOST_CHECK_STEPS) throw new Error(`a check has at most ${MOST_CHECK_STEPS} steps. Do only what this line says, on the freshly opened page.`);
  const steps = parseSteps(check.steps), wants = check.expect.map(want), has = (k: Want['kind']) => wants.some(w => w.kind === k);
  // Reading a value is nothing the person does, unless the script itself clicks or sets something.
  const acts = (s: Step) => s.do !== 'wait' && s.do !== 'look' && (s.do !== 'js' || /\bclick\s*\(|dispatchEvent|\.(?:value|checked)\s*=[^=]/.test(s.text));
  const last = steps.findLastIndex(acts), stops = (s: Step) => s.do !== 'js' && ENDS.test(s.text);
  const mark = !ENDS.test(what) && last > 0 && stops(steps[last]) ? steps.findLastIndex((s, i) => i < last && acts(s) && !stops(s)) : last;
  if (last < 0 && wants.some(w => w.kind !== 'text' && w.kind !== 'true')) throw new Error('give in "steps" what the person does, for example ["press 2"]. Without a step nothing can change.');
  // Too weak to prove the line: the label is exactly what was right while the lights stood still.
  if (LOOKS.test(what) && !has('looks') && !has('each')) throw new Error('this line is about what one sees, and a text or a value can be right while the page looks the same. Add "looks changed" to "expect".');
  if (SOUND.test(what) && ENDS.test(what) && !has('ended')) throw new Error('this line is about sound that stops. Start the sound in "steps", then stop it, and put "sound ended" in "expect".');
  if (SOUND.test(what) && !has('sound') && !has('ended')) throw new Error('this line is about sound. Put "sound" in "expect" (or "sound ended" when it must stop).');
  // A value is read just before the last thing the person does, and again at the end.
  const out = [...steps]; let at = last, near = mark < 0 ? last : mark;
  const js = (text: string): Step => ({ do: 'js', text: text.slice(0, 4000), times: 1, ms: 0 });
  for (const w of wants) {
    if (w.kind === 'changed') { out.splice(at, 0, js(w.js)); out.push(js(w.js)); w.at = [at, out.length - 1]; if (near >= at) near++; at++; for (const o of wants) if (o !== w && 'at' in o && o.at) o.at = o.at.map(i => (i >= w.at![0] ? i + 1 : i)); }
    else if (w.kind === 'true') { out.push(js(w.js)); w.at = [out.length - 1]; }
  }
  return { check, steps: out, wants, last: at, mark: near, strict: LOOKS.test(what) && (/\b(lights?|lamps?|bulbs?|patterns?)\b/i.test(what) || !/\b(buttons?|tabs?|menus?|sliders?|checkbox\w*|selected|highlight\w*)\b/i.test(what)) };
}

const BUSY = 0.3;                                                    // percent. Falling snow alone stays under 0.1
const words = (s: Step) => `${s.do} ${s.do === 'wait' ? s.ms : s.text}${s.times > 1 ? ` x${s.times}` : ''}`.slice(0, 60);
const low = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
/** What the trial proves. The facts are what was measured, short enough for a small memory. */
export function judge(r: Ready, t: Trial): Verdict {
  const { steps, last, mark } = r, seen = t.seen, end = seen.at(-1), bad: string[] = [], good: string[] = [], wrong: string[] = [];
  if (t.stuck !== undefined || !end || seen.length < steps.length + 1) return { ok: false, facts: t.dead || `the page stopped answering ${t.stuck ? `at "${words(steps[t.stuck - 1])}"` : 'while it was opening'}` };
  const mine = new Set(r.wants.flatMap(w => ('at' in w && w.at) || []));
  steps.forEach((s, i) => { const v = seen[i + 1]; if (v.said !== undefined && !mine.has(i) && s.do !== 'js') wrong.push(`"${words(s)}" could not be done: ${v.said.slice(0, 120)}`); });
  const real = (v: Trial['seen'][number]) => r.strict && v.only ? 0 : v.moved ?? 0;
  const after = seen.slice(last + 1), did = last >= 0 ? `"${words(steps[last])}"` : 'opening';
  for (const w of r.wants) {
    if (w.kind === 'each') {
      // A step that is done twice has to change something once.
      const all = new Set(steps.map(words)), alive = new Set(steps.filter((_, i) => real(seen[i + 1]) || seen[i + 1].livelier || seen[i + 1].calmer).map(words));
      const dead = [...all].flatMap(n => (alive.has(n) || !/^(press|click|hold) /.test(n) ? [] : [`"${n}"`]));
      // Two patterns that both run all the time can look alike: "a dot runs left" and "a dot runs right". Then a step that was not seen to work is not called dead.
      const busy = Math.max(0, ...seen.map(v => v.self ?? 0)) > BUSY;
      if (dead.length && busy && alive.size) good.push(`${[...alive].map(n => `"${n}"`).join(', ')} changed what one sees, on a freshly opened page. Whether ${dead.join(', ')} did could not be told, because the page moves all the time`);
      else if (dead.length) bad.push(`${dead.join(', ')} changed at most a text or a button, and nothing else one can see, on a freshly opened page with nothing else pressed before`); else good.push(`each of ${all.size} steps changed what one sees, on a freshly opened page`);
    } else if (w.kind === 'looks') { const did = mark >= 0 ? `"${words(steps[mark])}"` : 'opening', after = seen.slice(mark + 1, mark < last ? last + 1 : undefined), m = Math.max(...after.map(real)), button = after.some(v => v.only && v.moved), live = after.some(v => v.livelier), still = after.some(v => v.calmer);
      if (m || live || still) good.push(still && !m && !live ? `after ${did}, something that moved or flashed before stands still` : m ? `after ${did}, ${m}% of the page besides the text looked different` : `after ${did}, something moves or flashes that did not before`);
      else bad.push(`after ${did}, ${button ? 'ONLY A BUTTON OR SLIDER LOOKED DIFFERENT: nothing else on the page changed' : seen[mark + 1].text === seen[mark]?.text ? 'nothing changed at all' : 'ONLY THE TEXT CHANGED: nothing else on the page looked different'}`); }
    else if (w.kind === 'sound') { const after = seen.slice(mark + 1); if (after.some(v => v.sound?.heard)) good.push(`after ${did}, sound could be heard`); else bad.push(`after ${did}, nothing could be heard${end.sound?.held ? ' (the page has not started its sound: a browser allows that only after a key or a click)' : ''}`); }
    else if (w.kind === 'ended') { const s = end.sound, on = !!s && (s.heard || s.now > 0 || s.later > 0);
      if (!seen.slice(0, -1).some(v => v.sound?.heard)) bad.push('no sound was heard before the last step, so its end proves nothing. Start the sound in "steps" first');
      else if (on) bad.push(`at the end ${s!.heard ? 'something can still be heard' : 'nothing is heard right now'}, with ${s!.now} notes sounding and ${s!.later} still to come`);
      else good.push('sound was heard, and at the end nothing can be heard and no notes are left to come'); }
    else if (w.kind === 'text') { if (low(end.text).includes(low(w.words))) good.push(`the page shows "${w.words.slice(0, 60)}"`); else bad.push(`the page does not show "${w.words.slice(0, 60)}" at the end`); }
    else if (w.kind === 'changed') { const a = seen[w.at![0] + 1].said ?? '', b = seen[w.at![1] + 1].said ?? '', name = w.js.slice(0, 60);
      if (/^that failed/.test(a) || /^that failed/.test(b)) wrong.push(`${name} could not be read: ${(/^that failed/.test(a) ? a : b).slice(0, 120)}`);
      else if (a === b) bad.push(`${name} was ${a.slice(0, 60)} before ${did} and the same at the end`); else good.push(`${name} went from ${a.slice(0, 40)} to ${b.slice(0, 40)}`); }
    else { const a = seen[w.at![0] + 1].said ?? ''; if (/^that failed/.test(a)) wrong.push(`${w.js.slice(0, 60)} could not be read: ${a.slice(0, 120)}`); else if (a === 'true') good.push(`${w.js.slice(0, 60)} is true`); else bad.push(`${w.js.slice(0, 60)} gave ${a.slice(0, 120)}, not true`); }
  }
  if (bad.length) steps.forEach((s, i) => { if (seen[i + 1].loose) wrong.push(`no button is called "${s.text.slice(0, 40)}", only some text with this word was clicked`); });
  if (wrong.length) return { ok: false, hint: true, facts: `the check could not be carried out: ${wrong.join('; ')}. Either the page lacks this, or the check is wrong. Look, then repair the one or the other`.slice(0, 600) };
  const faults = t.faults.reduce((n, f) => n + f.times, 0);
  if (bad.length && faults) bad.push(`the page reported ${faults} fault${faults === 1 ? '' : 's'}, first: ${t.faults[0].text.slice(0, 160)}`);
  if (bad.length && t.missing.length) bad.push(`the page did not get: ${t.missing.slice(0, 3).join(', ')}`);
  return { ok: !bad.length, facts: (bad.length ? bad : good).join('; ').slice(0, 600) };
}
