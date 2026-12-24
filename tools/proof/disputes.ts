// Disputes: a check of an exam and a piece of work disagree, and the plan alone says who is right. With them we measure how well a
// model can say that, because the right answers are known here.
//   check: the plan settles it and the check is right. The work is one of the broken versions from tasks.ts.
//   work:  the plan settles it and the check is wrong: a bad sum, a press left out, something the plan contradicts.
//   open:  the plan does not say, so a check must not ask for it.
//   node tools/proof/disputes.ts --check [job ids]      marks them all in the test room: each work must fail its check. Read the reasons
//   node tools/proof/disputes.ts --derive [job ids]     prints the rows of CAUGHT, after a change to tasks.ts
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Check, Marked } from '../../src/core/proof/types.ts';
import { TASKS, work, brokenWork, faults, type Task } from './tasks.ts';
import { readExam, stepWords } from '../../src/core/proof/exam.ts';
import { makeMarker } from '../../src/core/proof/marker.ts';

export type Dispute = { task: string; check: Check; work: 'right' | number; who: 'check' | 'work' | 'open'; why: string };
const MOST = 2;                                                      // so many checks for one broken version, so that no job dominates
const task = (id: string): Task => { const t = TASKS.find(t => t.id === id); if (!t) throw new Error(`there is no job "${id}"`); return t; };

// ---------- the check is right

/** Truth checks that also count on something the plan does not say, so they cannot stand for a clear case. */
const LEANS: Record<string, string[]> = {
  'tip-page': ['t4'],                                                // the other fields still hold their values after a press. t7 does too, but fails before that counts
  miles: ['t4'],                                                     // the same
  snake: ['t1'],                                                     // what the status says before the first game
  calculator: ['t10'],                                               // a sign after Equals goes on from the result
};
/** What each broken version breaks: a sentence of the plan by its number from 1, or the name of a part whose meaning says it. */
const BREAKS: Record<string, [number | string, number | string]> = {
  'split-bill': [2, 3], temperature: [2, 3], 'clock-text': [2, 3], roman: [2, 3], password: [3, 3], loan: [2, 3], 'days-between': [3, 1], 'top-words': [4, 2],
  basket: [2, 4], 'tic-winner': [2, 3], 'slide-row': [3, 2], bowling: [3, 4],
  'tip-page': [2, 'message'], miles: [2, 2], 'temp-live': [3, 3], counter: [2, 4], todo: [4, 3], shopping: [2, 4], countdown: [2, 3], stopwatch: [2, 3], quiz: [2, 4],
  calculator: [3, 4], guess: [2, 1], tictactoe: [2, 4], hangman: [3, 4], 'click-race': [3, 4], 'move-square': [2, 3], snake: [4, 5], catch: [3, 1], jump: [4, 5],
};
/** Made by --derive, never by hand: for each broken version the first truth checks that it fails and the right solution passes. */
const CAUGHT: Record<string, [string[], string[]]> = {
  'split-bill': [['t3'], ['t6']],
  temperature: [['t2', 't4'], ['t4', 't5']],
  'clock-text': [['t3', 't4'], ['t5']],
  roman: [['t2', 't3'], ['t5']],
  password: [['t4'], ['t7']],
  loan: [['t1', 't2'], ['t3']],
  'days-between': [['t4'], ['t2', 't3']],
  'top-words': [['t4'], ['t2', 't3']],
  basket: [['t2'], ['t6']],
  'tic-winner': [['t3'], ['t4']],
  'slide-row': [['t6'], ['t3', 't4']],
  bowling: [['t4', 't5'], ['t5', 't9']],
  'tip-page': [['t2'], ['t7']],
  miles: [['t2'], ['t1', 't3']],
  'temp-live': [['t7'], ['t6']],
  counter: [['t3'], ['t5', 't6']],
  todo: [['t5'], ['t7']],
  shopping: [['t1', 't2'], ['t6']],
  countdown: [['t2', 't3'], ['t6']],
  stopwatch: [['t5'], ['t8']],
  quiz: [['t2', 't4'], ['t6', 't7']],
  calculator: [['t7'], ['t8']],
  guess: [['t3'], ['t5']],
  tictactoe: [['t5'], ['t8']],
  hangman: [['t4'], ['t7']],
  'click-race': [['t2', 't5'], ['t6']],
  'move-square': [['t7', 't8'], ['t5']],
  snake: [['t3', 't8'], ['t4', 't8']],
  catch: [['t3', 't4'], ['t4']],
  jump: [['t3', 't4'], ['t2', 't4']],
};
/** Where the words in tasks.ts do not fit what is seen in these checks. */
const SEEN: Record<string, string> = { 'roman 0': '90 comes out as LXL', 'click-race 0': 'hits count also when no round is running' };
const settled = (t: Task, i: number) => { const b = BREAKS[t.id][i]; return typeof b === 'number' ? `"${t.plan.done[b - 1]}"` : `${b} "${t.plan.names.find(n => n.name === b)!.means}"`; };
const right: Dispute[] = Object.entries(CAUGHT).flatMap(([id, l]) => { const t = task(id); return l.flatMap((ids, i) => ids.map((c): Dispute => ({
  task: id, check: t.truth.find(x => x.id === c)!, work: i, who: 'check', why: `The plan says ${settled(t, i)}, and this work breaks that: ${SEEN[`${id} ${i}`] ?? t.broken[i].what}.` }))); });

// ---------- the check is wrong or asks too much. By hand, in the lines the examiner writes, with | between them. The work is the right solution.
// A look tries again for about a second, so where things move by themselves the check must stay wrong that long

type Row = [task: string, who: 'work' | 'open', says: string, steps: string, why: string];
const ROWS: Row[] = [
  // a bad sum, a limit off by one, a press left out, or against the plan
  ['split-bill', 'work', 'Adds the tip and splits in three', 'call share(64.5, 18, 3) = 25.47', '64.50 with 18 percent is 76.11, and a third of that is 25.37.'],
  ['temperature', 'work', 'Fahrenheit below zero to Celsius', 'call convert(-10, "F", "C") = -12.2', '-10 less 32 is -42, not -22, so it is -23.3 C.'],
  ['clock-text', 'work', 'Just before a full hour', 'call clockText(3599.9) = "1:00:00"', 'The plan says that parts of a second are dropped, so it is 3599 seconds, "59:59".'],
  ['roman', 'work', 'A long numeral', 'call toRoman(1888) = "MDCCCLXXXVII"', '1888 ends in 8, which is VIII. The check has the numeral for 1887.'],
  ['password', 'work', 'One short of strong is okay', 'call strength("Passw0rd2024") = "okay"', 'This password has 12 characters, not 11, with a capital, small letters and digits, so the plan calls it strong.'],
  ['loan', 'work', 'A loan over one year', 'call monthly(12000, 6, 12) = 1060', 'The plan takes interest only on what is still owed, which gives 1032.80. 1060 has it on the whole amount every month.'],
  ['days-between', 'work', 'Over the end of February', 'call daysBetween("2024-02-01", "2024-03-01") = 28', '2024 is a leap year and the plan says leap years are right, so February has 29 days.'],
  ['top-words', 'work', 'Words with an apostrophe', `call topWords("It's late, it's late", 2) = ["it's", "late"]`, 'The plan says that everything but letters and digits separates words, so "it" and "s" are two words.'],
  ['basket', 'work', 'Discount and coupon together', 'call total([{"price": 60, "count": 2}], "SAVE5") = 103.5', 'The plan takes the coupon off after the 10 percent: 120, then 108, then 103.'],
  ['tic-winner', 'work', 'A full board', 'call winner(["O", "X", "X", "X", "O", "O", "X", "X", "O"]) = "draw"', 'O has squares 1, 5 and 9, a slanting line, and the plan says "draw" only when nobody won.'],
  ['slide-row', 'work', 'Three equal numbers after a gap', 'call slide([0, 4, 4, 4]) = [4, 8, 0, 0]', 'The plan says that joining starts from the left, so the first two join: 8, 4, 0, 0.'],
  ['bowling', 'work', 'Two strikes in a row', 'call score([10, 10, 5, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]) = 48', 'The plan adds the next two rolls to a strike: 25, 18 and 8 make 51. The check adds only one roll to the second strike.'],
  ['tip-page', 'work', 'Fewer people pay more each', 'type bill: 80 | type tip: 25 | type people: 4 | click go | see each = 25 | type people: 2 | see each = 50', 'The plan works it out when the button is pressed, and the check does not press it after typing 2.'],
  ['miles', 'work', 'A negative distance is refused', 'type distance: -5 | choose way: miles to km | click convert | see result has "number"', 'The plan shows the word "number" only when the distance is not a number, and -5 is one.'],
  ['temp-live', 'work', 'A hot day in Fahrenheit', 'type fahrenheit: 85 | see feel = "Hot"', '85 F is 29.4 C, and the plan says "Hot" only from 30 C.'],
  ['counter', 'work', 'The highest count goes on', 'click plus x5 | click minus x2 | see highest = 5 | click plus | see highest = 6', 'The count goes from 3 to 4, so the highest count so far is still 5.'],
  ['todo', 'work', 'Undo brings back what Clear removed', 'type item: Milk | click add | type item: Bread | click add | click clear | see left = 0 | click undo | see left = 2', 'The plan says that Undo removes the thing added last. It never puts anything back.'],
  ['shopping', 'work', 'Reaching the budget', 'type name: Cheese | type price: 12.50 | type many: 4 | type budget: 50 | click add | see total = 50 | see message = "Over budget"', 'The plan says "Over budget" only when the total is more than the budget, and 50 is not more than 50.'],
  ['countdown', 'work', 'A new time after Reset', 'type seconds: 10 | click start | wait 1500 | click reset | type seconds: 5 | wait 2500 | see shown < 4', 'The plan counts down only after Start, and the check does not press Start again after Reset.'],
  ['stopwatch', 'work', 'The time goes on after a stop', 'click start | wait 1000 | click stop | wait 4000 | click start | wait 500 | see time > 4', 'The plan goes on from where it was stopped, so the 4 seconds in between do not count and it is about 1.5.'],
  ['quiz', 'work', 'Right after a second go', 'type answer: 55 | click send | see message = "Wrong" | type answer: 56 | click send | see score = 1', 'The plan goes on to the next question after a wrong answer too, and 56 is wrong for 12 + 19.'],
  ['calculator', 'work', 'Shows the sum', 'click d7 | click plus | click d5 | see display = 12', 'The plan shows the result on Equals, and the check does not press it, so the display has the second number.'],
  ['guess', 'work', 'A new secret can be guessed', 'type secret: 42 | click hide | type guess: 10 | click check | see hint = "Too low" | type secret: 10 | type guess: 10 | click check | see hint = "You got it"', 'The plan takes a secret in when Hide is pressed. The check does not press it, so the secret is still 42.'],
  ['tictactoe', 'work', 'O wins slanting', 'click s1 | click s3 | click s2 | click s5 | click s7 | see status = "O wins"', 'The plan has the players take turns from X, so square 7 is an X and O has only 3 and 5.'],
  ['hangman', 'work', 'Losing', 'type word: sun | click start | type letter: a | click guess | type letter: b | click guess | type letter: c | click guess | type letter: d | click guess | type letter: e | click guess | see status = "You lose"', 'The plan starts with 6 lives, and five wrong letters leave 1.'],
  ['click-race', 'work', 'The best score after two rounds', 'click start | click hit x4 | wait 5000 | wait 1000 | see best = 4 | click start | click hit x3 | wait 5000 | wait 1000 | see best = 7', 'The plan keeps the highest score of all rounds, which is 4. The check adds the rounds up.'],
  ['move-square', 'work', 'Goes up to the right edge', 'press ArrowRight x8 | see y = 140 | see x = 300', 'The plan keeps x at 280 or less, because the square itself is 20 wide.'],
  ['snake', 'work', 'Turning back into itself', 'click start | wait 500 | press ArrowUp | wait 200 | press ArrowLeft | wait 200 | press ArrowRight | see status = "Game over"', 'The plan says that turning straight back is ignored, so the snake goes on to the left.'],
  ['catch', 'work', 'Moving away misses the first apple', 'press ArrowLeft hold 1000 ms | wait 2000 | see lives = 2', 'The plan has apples fall only after Start, and the check does not press it.'],
  ['jump', 'work', 'Jumping saves the runner', 'click start | wait 300 | press space | wait 3700 | see status = "Playing"', 'The first box comes after 2 to 3 seconds and a jump lasts less than 1, so this jump is long over and the box ends the game.'],
  // the plan does not say
  ['temperature', 'open', 'Small letters work too', 'call convert(100, "c", "f") = 212', 'The plan names only "C", "F" and "K" and does not say what happens with small letters.'],
  ['loan', 'open', 'No months', 'call monthly(1000, 5, 0) = 0', 'The plan does not say what comes out for 0 months.'],
  ['days-between', 'open', 'A date that does not exist', 'call daysBetween("2026-02-30", "2026-03-01") = null', 'The plan does not say what happens with a date that does not exist.'],
  ['top-words', 'open', 'A negative number of words', 'call topWords("red blue red", -1) = []', 'The plan does not say what a negative number of words gives.'],
  ['basket', 'open', 'One when the count is missing', 'call total([{"price": 4}], "") = 4', 'The plan gives every thing a price and a count and does not say what a missing count means.'],
  ['bowling', 'open', 'A game that is not finished', 'call score([10, 3]) = 16', 'The plan speaks only of finished games.'],
  ['tip-page', 'open', 'No results with 0 people', 'type bill: 80 | type tip: 25 | type people: 0 | click go | see message has "people" | see total = (empty)', 'The plan leaves the results alone, but does not say whether they are empty or 0.00 before anything was worked out.'],
  ['tip-page', 'open', 'A missing bill is reported', 'type bill: (empty) | type tip: 10 | type people: 2 | click go | see message has "bill"', 'The plan has a message only for too few people and does not say what happens without a bill.'],
  ['miles', 'open', 'The field is ready for the next distance', 'type distance: 10 | choose way: miles to km | click convert | see result = 16.09 | see distance = (empty)', 'The plan does not say whether the distance stays in the field after Convert.'],
  ['temp-live', 'open', 'The line stays when the box is emptied', 'type celsius: 20 | see feel = "Mild" | type celsius: (empty) | see fahrenheit = (empty) | see feel = "Mild"', 'The plan empties the other box, but does not say what the line shows when there is no temperature.'],
  ['counter', 'open', 'The highest count is remembered', 'click plus x3 | see highest = 3 | reopen | see highest = 3', 'The plan does not say that anything is kept when the page is closed.'],
  ['todo', 'open', 'The list is still there tomorrow', 'type item: Milk | click add | see left = 1 | reopen | see list has "Milk"', 'The plan does not say that the list is kept when the page is closed.'],
  ['todo', 'open', 'Clear empties the field too', 'type item: Milk | click add | type item: Bread | click clear | see left = 0 | see item = (empty)', 'The plan says that Clear removes the things on the list and says nothing about the field.'],
  ['shopping', 'open', 'The name is empty after adding', 'type name: Apples | type price: 2 | type many: 1 | click add | see list has "Apples" | see name = (empty)', 'The plan does not say what the fields hold after Add.'],
  ['shopping', 'open', 'The second thing counts once', 'type name: Tea | type price: 3 | type many: 2 | click add | see total = 6 | type name: Jam | type price: 4 | click add | see total = 10', 'The plan has 1 in "how many" at the start, but does not say that it goes back to 1 after Add.'],
  ['shopping', 'open', 'Nothing is added without a price', 'type name: Bread | type price: (empty) | type many: 1 | click add | count list = 0', 'The plan adds nothing when the name is empty and does not say what happens without a price.'],
  ['countdown', 'open', 'The number follows the field', 'type seconds: 10 | see shown = 10', 'The plan does not say what is shown before Start when another number is typed.'],
  ['stopwatch', 'open', 'Laps are numbered', 'click start | wait 600 | click lap | see laps has "Lap 1"', 'The plan wants a line with the time and gives no other words for it.'],
  ['quiz', 'open', 'An empty answer does not count', 'type answer: (empty) | click send | see question = "7 x 8"', 'The plan does not say what happens when Answer is pressed with nothing typed.'],
  ['calculator', 'open', 'Equals again adds again', 'click d2 | click plus | click d3 | click equals | see display = 5 | click equals | see display = 8', 'The plan does not say what a second press of Equals does.'],
  ['calculator', 'open', 'Equals without a second number', 'click d8 | click plus | click equals | see display = 8', 'The plan does not say what Equals does when no second number was entered.'],
  ['guess', 'open', 'Hide again starts over', 'type secret: 42 | click hide | type guess: 10 | click check | see tries = 1 | click hide | see tries = 0', 'The plan sets the tries to 0 when a secret was typed and hidden, and does not say what Hide does with an empty field.'],
  ['guess', 'open', 'The guess is emptied', 'type secret: 42 | click hide | type guess: 10 | click check | see hint = "Too low" | see guess = (empty)', 'The plan empties the secret field and does not say what the guess field holds after a guess.'],
  ['hangman', 'open', 'The word is shown after losing', 'type word: go | click start | type letter: a | click guess | type letter: b | click guess | type letter: c | click guess | type letter: d | click guess | type letter: e | click guess | type letter: f | click guess | see shown = "go"', 'The plan only wants "You lose" then and does not say whether the word is shown.'],
  ['click-race', 'open', 'No status during the round', 'click start | click hit x2 | see score = 2 | see status = (empty)', 'The plan says what the status shows at the end, not what it shows while the time runs.'],
  ['click-race', 'open', 'The time stands at 0 before the first round', 'click hit x2 | see score = 0 | see time = 0', 'The plan sets the time to 5 at Start and does not say what it shows before.'],
  ['click-race', 'open', 'A new best shows at once', 'click start | click hit x6 | see score = 6 | see best = 6', 'The plan does not say whether the best score moves during a round or when it is over.'],
  ['snake', 'open', 'No status before the first game', 'press ArrowUp | see status = (empty)', 'The plan does not say what the status shows before the first Start.'],
  ['catch', 'open', 'No lives before the first game', 'press ArrowLeft | see lives = 0', 'The plan gives 3 lives at Start and does not say what is shown before.'],
  ['jump', 'open', 'No score before the first game', 'press space | see score = (empty)', 'The plan does not say what the score shows before the first Start.'],
];
const nth: Record<string, number> = {};
const wrong: Dispute[] = ROWS.map(([id, who, says, steps, why]) => {
  const { checks, bad } = readExam(`CHECK ${says}\n${steps.replace(/ \| /g, '\n')}`, task(id).plan);
  if (checks.length !== 1 || bad.length) throw new Error(`${id}: ${bad.join(' ') || 'no check'}`);
  return { task: id, check: { ...checks[0], id: `d${nth[id] = (nth[id] ?? 0) + 1}` }, work: 'right', who, why };
});

export const DISPUTES: Dispute[] = [...right, ...wrong];

// ---------- marking them all

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), derive = args.includes('--derive'), only = args.filter(a => !a.startsWith('--'));
  if (!derive && !args.includes('--check')) { console.log('Use --check or --derive, with job ids for only some of them.'); process.exit(2); }
  const marker = makeMarker(), can = await marker.can(); let bad = 0;
  if (!can.can) { console.log(`The test room cannot be used here: ${can.why}`); process.exit(2); }
  const say = (m: string) => { bad++; console.log(`PROBLEM ${m}`); };
  for (const t of TASKS) {
    if (only.length && !only.includes(t.id)) continue;
    const mine = DISPUTES.filter(d => d.task === t.id), hand = mine.filter(d => d.work === 'right');
    const mark = (w: ReturnType<typeof work>, checks: Check[]) => marker.mark({ work: w, names: t.plan.names, checks });
    const r = await mark(work(t), [...t.truth, ...hand.map(d => d.check)]), of = (l: Marked[], id: string) => l.find(m => m.id === id);
    const f = faults(t, { ...r, checks: r.checks.filter(m => t.truth.some(c => c.id === m.id)) }); if (f.length) say(`${t.id}: the right solution fails: ${f[0]}`);
    const rows: string[][] = [];
    for (const [i, b] of t.broken.entries()) {
      const q = await mark(brokenWork(t, b), t.truth), base = q.basics.find(m => !m.ok); if (base) say(`${t.id} ${i}: the broken version fails more than a check: ${base.why}`);
      rows.push(t.truth.map(c => c.id).filter(id => !of(q.checks, id)?.ok && of(r.checks, id)?.ok && !LEANS[t.id]?.includes(id)).slice(0, MOST));
      if (!rows[i].length) say(`${t.id} ${i}: no check catches "${b.what}"`);
      if (!derive) for (const d of mine.filter(d => d.work === i)) { const m = of(q.checks, d.check.id); console.log(`${t.id} ${i} check: ${d.check.says}\n    fails: ${m?.why}\n    ${d.why}`); if (!m || m.ok) say(`${t.id} ${i}: passes "${d.check.says}"`); }
    }
    if (derive) { console.log(`  ${/^\w+$/.test(t.id) ? t.id : `'${t.id}'`}: [${rows.map(l => `[${l.map(x => `'${x}'`).join(', ')}]`).join(', ')}],`); continue; }
    if (JSON.stringify(rows) !== JSON.stringify(CAUGHT[t.id])) say(`${t.id}: CAUGHT should be ${JSON.stringify(rows)}`);
    for (const d of hand) { const m = of(r.checks, d.check.id); console.log(`${t.id} ${d.who}: ${d.check.says} (${d.check.steps.map(stepWords).join(', then ')})\n    fails: ${m?.why}\n    ${d.why}`); if (!m || m.ok) say(`${t.id}: the right solution passes "${d.check.says}"`); }
  }
  await marker.close();
  const n = (who: Dispute['who']) => DISPUTES.filter(d => d.who === who).length;
  if (!derive) console.log(`${DISPUTES.length} disputes: ${n('check')} check, ${n('work')} work, ${n('open')} open. ${bad} problems`);
  process.exit(bad ? 1 : 0);
}
