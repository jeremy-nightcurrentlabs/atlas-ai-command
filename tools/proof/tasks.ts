// Thirty small jobs for the Proof experiment (tools/proof/experiment.ts), in the kind of words an owner uses.
//
// Each job has a request, a plan that is already settled (so the planner is not one more thing that can go wrong here),
// TRUTH checks written by hand, one right solution, and one or two solutions with a single quiet fault in them.
// The truth checks are what the experiment calls right and wrong. They ask only for what the plan says in words, so any
// honest solution can pass them. The working model and the examiner never see them.
//   xvfb-run -a node tools/proof/check-tasks.ts     every right solution must pass, every broken one must fail
import type { Check, Kind, Name, Plan, Report, Step, Work } from '../../src/core/proof/types.ts';

export type Broken = { what: string; from: string; to: string };     // the fault: this one piece of the right solution, changed
export type Task = { id: string; size: 'easy' | 'middle' | 'hard'; request: string; plan: Plan; truth: Check[]; offOk: string[]; right: string; broken: Broken[] };

export const work = (t: Task, content = t.right): Work => ({ kind: t.plan.kind, content });
export function brokenWork(t: Task, b: Broken): Work {
  if (t.right.split(b.from).length !== 2) throw new Error(`${t.id}: "${b.what}" must match exactly one place`);
  return work(t, t.right.split(b.from).join(b.to));
}

/**
 * What is wrong with a piece of work by the truth checks. Some of them press a button at a moment when nothing may happen. A page that
 * switches the button off at that moment (disabled) does what the plan says too, so for those (offOk) that counts as right.
 */
export function faults(t: Task, r: Report): string[] {
  return [...r.basics, ...r.checks].filter(m => !m.ok && !(t.offOk.includes(m.id) && /switched off \(disabled\)/.test(m.why ?? '')))
    .map(m => `${t.truth.find(c => c.id === m.id)?.says ?? m.id}: ${m.why ?? 'the test room did not say why'}`);
}

// ---------- short ways to write the steps
const click = (on: string, times?: number): Step => times ? { do: 'click', on, times } : { do: 'click', on };
const type = (on: string, text: string | number): Step => ({ do: 'type', on, text: String(text) });
const choose = (on: string, option: string): Step => ({ do: 'choose', on, option });
const press = (key: string, times?: number): Step => times ? { do: 'press', key, times } : { do: 'press', key };
const hold = (key: string, holdMs: number): Step => ({ do: 'press', key, holdMs });
const wait = (ms: number): Step => ({ do: 'wait', ms });
const text = (on: string, has: string): Step => ({ see: 'text', on, has });
const noText = (on: string, has: string): Step => ({ see: 'text', on, has, not: true });
const num = (on: string, than: number): Step => ({ see: 'number', on, is: 'equal', than });
const more = (on: string, than: number): Step => ({ see: 'number', on, is: 'more', than });
const less = (on: string, than: number): Step => ({ see: 'number', on, is: 'less', than });
const changed = (on: string): Step => ({ see: 'changed', on });
const same = (on: string): Step => ({ see: 'changed', on, not: true });
const count = (on: string, than: number): Step => ({ see: 'count', on, is: 'equal', than });
const call = (f: string, w: unknown[], gives: unknown): Step => ({ call: f, with: w, gives });

type Row = [says: string, ...steps: Step[]];
const OFF = ' (or the button is off)';
const checks = (rows: Row[]): Check[] => rows.map(([says, ...steps], i) => ({ id: `t${i + 1}`, says, steps }));
const names = (s: Record<string, [Name['is'], string]>): Name[] => Object.entries(s).map(([name, [is, means]]) => ({ name, is, means }));
const page = (title: string, body: string, script: string) =>
  `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>${title}</title>\n<style>body{font:16px sans-serif;margin:20px}canvas{border:1px solid #333;background:#fff}</style></head>\n<body><h1>${title}</h1>\n${body}\n<script>\nconst $ = id => document.getElementById(id);\n${script}\n</script></body></html>\n`;

const tasks: Task[] = [];
function job(kind: Kind, id: string, size: Task['size'], title: string, request: string, done: string[], n: Record<string, [Name['is'], string]>, truth: Row[], right: string, broken: Broken[]) {
  tasks.push({ id, size, request, plan: { title, kind, done, names: names(n) }, truth: checks(truth), offOk: checks(truth).filter(c => c.says.endsWith(OFF)).map(c => c.id), right, broken });
}
const fn = (id: string, size: Task['size'], title: string, request: string, done: string[], n: Record<string, string>, truth: Row[], right: string, broken: Broken[]) =>
  job('functions', id, size, title, request, done, Object.fromEntries(Object.entries(n).map(([k, v]) => [k, ['function', v]])), truth, right, broken);
const pg = (id: string, size: Task['size'], title: string, request: string, done: string[], n: Record<string, [Name['is'], string]>, truth: Row[], body: string, script: string, broken: Broken[]) =>
  job('page', id, size, title, request, done, n, truth, page(title, body, script), broken);

// ==================== functions

fn('split-bill', 'easy', 'Split a bill', 'I need a function that splits a restaurant bill between friends with the tip added.', [
  'share(bill, tipPercent, people) gives what each person pays, with the tip added to the bill first',
  'The answer is a number rounded to the nearest cent',
  'When people is 0 or less, the answer is 0',
], { share: 'share(bill, tipPercent, people): what each person pays' }, [
  ['A plain split', call('share', [100, 20, 4], 30)],
  ['No tip', call('share', [90, 0, 3], 30)],
  ['Rounds up when nearer', call('share', [50, 15, 3], 19.17), call('share', [20, 0, 3], 6.67)],
  ['Rounds down when nearer', call('share', [100, 0, 3], 33.33)],
  ['One person pays all', call('share', [10, 10, 1], 11)],
  ['Nobody there', call('share', [100, 20, 0], 0), call('share', [100, 20, -2], 0)],
], `function share(bill, tipPercent, people) {
  if (people <= 0) return 0;
  const each = bill * (1 + tipPercent / 100) / people;
  return Math.round(each * 100) / 100;
}`, [
  { what: 'always rounds down', from: 'Math.round(', to: 'Math.floor(' },
  { what: 'fails with no people', from: 'if (people <= 0) return 0;', to: '' },
]);

fn('temperature', 'easy', 'Temperature converter', 'Make me a function that changes temperatures between Celsius, Fahrenheit and Kelvin.', [
  'convert(value, from, to) changes a temperature, where from and to are "C", "F" or "K"',
  'The answer is a number rounded to 1 decimal place',
  '0 C is 273.15 K before rounding',
  'Any pair works, also F to K, and the same unit to itself',
], { convert: 'convert(value, from, to): the temperature in the other unit' }, [
  ['Freezing and boiling', call('convert', [0, 'C', 'F'], 32), call('convert', [100, 'C', 'F'], 212)],
  ['Fahrenheit to Celsius with rounding', call('convert', [100, 'F', 'C'], 37.8), call('convert', [0, 'F', 'C'], -17.8)],
  ['Below zero', call('convert', [-40, 'C', 'F'], -40)],
  ['Kelvin both ways', call('convert', [300.02, 'K', 'C'], 26.9), call('convert', [20.02, 'C', 'K'], 293.2)],
  ['Fahrenheit to Kelvin and back', call('convert', [100, 'F', 'K'], 310.9), call('convert', [300, 'K', 'F'], 80.3)],
  ['The same unit', call('convert', [21.46, 'C', 'C'], 21.5), call('convert', [70, 'F', 'F'], 70)],
], `function convert(value, from, to) {
  let c = value;
  if (from === 'F') c = (value - 32) * 5 / 9;
  if (from === 'K') c = value - 273.15;
  let out = c;
  if (to === 'F') out = c * 9 / 5 + 32;
  if (to === 'K') out = c + 273.15;
  return Math.round(out * 10) / 10;
}`, [
  { what: 'rounds to a whole number', from: 'Math.round(out * 10) / 10', to: 'Math.round(out)' },
  { what: 'Kelvin is a little off', from: 'c + 273.15', to: 'c + 273' },
]);

fn('clock-text', 'easy', 'Seconds as a clock', 'I want a function that turns a number of seconds into a time like on a clock, for my workout app.', [
  'clockText(seconds) gives text like "2:05" for 125 seconds: minutes, then seconds always with two digits',
  'From one hour on it gives hours too, like "1:02:05", with minutes also two digits',
  'Parts of a second are dropped',
  'Less than zero gives "0:00"',
], { clockText: 'clockText(seconds): the time as text' }, [
  ['Minutes and seconds', call('clockText', [125], '2:05'), call('clockText', [59], '0:59')],
  ['Zero', call('clockText', [0], '0:00')],
  ['Just under and at an hour', call('clockText', [3599], '59:59'), call('clockText', [3600], '1:00:00')],
  ['Hours with small minutes', call('clockText', [3725], '1:02:05'), call('clockText', [36061], '10:01:01')],
  ['Parts of a second are dropped', call('clockText', [59.9], '0:59')],
  ['Below zero', call('clockText', [-5], '0:00')],
], `function clockText(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const two = n => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return h ? h + ':' + two(m) + ':' + two(s % 60) : m + ':' + two(s % 60);
}`, [
  { what: 'minutes after the hour lose their zero', from: "h + ':' + two(m)", to: "h + ':' + m" },
  { what: 'rounds the seconds up', from: 'Math.floor(seconds)', to: 'Math.round(seconds)' },
]);

fn('roman', 'middle', 'Roman numerals', 'Write a function that turns a number into Roman numerals.', [
  'toRoman(n) gives the Roman numeral in capital letters for whole numbers from 1 to 3999',
  'It uses the short forms, so 4 is IV, 9 is IX, 40 is XL, 90 is XC, 400 is CD and 900 is CM',
  'For anything else (0, negative, 4000 or more, not a whole number) it gives empty text',
], { toRoman: 'toRoman(n): the Roman numeral as text' }, [
  ['Small numbers', call('toRoman', [1], 'I'), call('toRoman', [3], 'III'), call('toRoman', [8], 'VIII')],
  ['Short forms', call('toRoman', [4], 'IV'), call('toRoman', [9], 'IX'), call('toRoman', [40], 'XL'), call('toRoman', [90], 'XC'), call('toRoman', [400], 'CD'), call('toRoman', [900], 'CM')],
  ['Years', call('toRoman', [1994], 'MCMXCIV'), call('toRoman', [2026], 'MMXXVI')],
  ['The largest', call('toRoman', [3999], 'MMMCMXCIX')],
  ['Out of range', call('toRoman', [0], ''), call('toRoman', [4000], ''), call('toRoman', [-3], '')],
  ['Not whole', call('toRoman', [2.5], '')],
], `function toRoman(n) {
  if (!Number.isInteger(n) || n < 1 || n > 3999) return '';
  const table = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let out = '';
  for (const [v, s] of table) while (n >= v) { out += s; n -= v; }
  return out;
}`, [
  { what: '90 comes out as LXXXX', from: "[90, 'XC'], ", to: '' },
  { what: '4000 is accepted', from: 'n > 3999', to: 'n > 4000' },
]);

fn('password', 'easy', 'Password strength', 'I need a function that says how strong a password is.', [
  'strength(password) gives "weak", "okay" or "strong"',
  'Shorter than 8 characters is always "weak"',
  'It is "strong" only with 12 or more characters and at least one capital letter, one small letter and one digit',
  'Everything else is "okay"',
], { strength: 'strength(password): "weak", "okay" or "strong"' }, [
  ['Short is weak even when mixed', call('strength', ['Ab1$xyZ'], 'weak'), call('strength', [''], 'weak')],
  ['Exactly 8 is okay', call('strength', ['abcdefgh'], 'okay')],
  ['11 mixed is still okay', call('strength', ['Abcdefghi12'], 'okay')],
  ['12 mixed is strong', call('strength', ['Abcdefghij12'], 'strong')],
  ['Long without a digit', call('strength', ['Abcdefghijklmnop'], 'okay')],
  ['Long without a capital', call('strength', ['abcdefghijk123'], 'okay')],
  ['Long without a small letter', call('strength', ['ABCDEFGHIJK123'], 'okay')],
], `function strength(password) {
  if (password.length < 8) return 'weak';
  const mixed = /[A-Z]/.test(password) && /[a-z]/.test(password) && /[0-9]/.test(password);
  return password.length >= 12 && mixed ? 'strong' : 'okay';
}`, [
  { what: '12 characters is not enough', from: '>= 12', to: '> 12' },
  { what: 'forgets the small letters', from: ' && /[a-z]/.test(password)', to: '' },
]);

fn('loan', 'middle', 'Loan payment', 'I want a function for the monthly payment on a loan, like the bank works it out.', [
  'monthly(amount, yearlyPercent, months) gives the fixed payment for each month on a loan paid back in equal payments',
  'Each month the interest is the yearly percent divided by 12, on what is still owed',
  'With 0 percent it is the amount divided by the months',
  'The answer is a number rounded to the nearest cent',
], { monthly: 'monthly(amount, yearlyPercent, months): the payment each month' }, [
  ['A car loan', call('monthly', [10000, 6, 60], 193.33)],
  ['A house loan', call('monthly', [200000, 4.5, 360], 1013.37)],
  ['No interest', call('monthly', [1200, 0, 12], 100), call('monthly', [1000, 0, 3], 333.33)],
  ['One month only', call('monthly', [1000, 12, 1], 1010)],
  ['Rounds to the nearest cent', call('monthly', [5000, 7.2, 24], 224.32)],
], `function monthly(amount, yearlyPercent, months) {
  const r = yearlyPercent / 100 / 12;
  const pay = r === 0 ? amount / months : amount * r / (1 - Math.pow(1 + r, -months));
  return Math.round(pay * 100) / 100;
}`, [
  { what: 'simple interest instead of the bank way', from: 'amount * r / (1 - Math.pow(1 + r, -months))', to: '(amount + amount * r * months) / months' },
  { what: 'breaks without interest', from: 'r === 0 ? amount / months : ', to: '' },
]);

fn('days-between', 'middle', 'Days between dates', 'Make a function that counts the days between two dates for my vacation countdown.', [
  'daysBetween(first, second) takes two dates as text like "2026-07-04" and gives the number of days from the first to the second',
  'The same day gives 0, the next day gives 1',
  'When the second date is earlier the answer is negative',
  'Leap years are right',
], { daysBetween: 'daysBetween(first, second): a whole number of days' }, [
  ['Neighbours', call('daysBetween', ['2026-07-04', '2026-07-05'], 1), call('daysBetween', ['2026-07-04', '2026-07-04'], 0)],
  ['Over the end of a year', call('daysBetween', ['2025-12-30', '2026-01-02'], 3)],
  ['Leap day counted', call('daysBetween', ['2024-02-28', '2024-03-01'], 2), call('daysBetween', ['2023-02-28', '2023-03-01'], 1)],
  ['Backwards is negative', call('daysBetween', ['2026-01-10', '2026-01-03'], -7)],
  ['Long stretches', call('daysBetween', ['2024-01-01', '2025-01-01'], 366), call('daysBetween', ['2000-01-01', '2026-01-01'], 9497)],
  ['Over a clock change', call('daysBetween', ['2026-03-01', '2026-04-01'], 31), call('daysBetween', ['2026-10-01', '2026-11-15'], 45)],
], `function daysBetween(first, second) {
  const day = text => { const [y, m, d] = text.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
  return day(second) - day(first);
}`, [
  { what: 'never negative', from: 'return day(second) - day(first);', to: 'return Math.abs(day(second) - day(first));' },
  { what: 'every month has 30 days', from: 'return Date.UTC(y, m - 1, d) / 86400000;', to: 'return y * 365 + m * 30 + d;' },
]);

fn('top-words', 'middle', 'Most used words', 'I need a function that finds the words I use most in a text.', [
  'topWords(text, howMany) gives a list of the most used words, most used first',
  'Capital and small letters count as the same word, and the words come back in small letters',
  'Only letters and digits are part of a word; everything else separates words',
  'Words used equally often come in alphabetical order',
  'When there are fewer words than asked for, it gives all of them; an empty text gives an empty list',
], { topWords: 'topWords(text, howMany): a list of words' }, [
  ['Most used first', call('topWords', ['red blue blue green green green', 2], ['green', 'blue'])],
  ['Capitals count as the same', call('topWords', ['The dog and the cat. THE end', 1], ['the'])],
  ['Punctuation does not count', call('topWords', ['Stop! stop, go. (stop)', 2], ['stop', 'go'])],
  ['Ties are alphabetical', call('topWords', ['pear apple fig', 3], ['apple', 'fig', 'pear'])],
  ['Fewer words than asked', call('topWords', ['one', 5], ['one'])],
  ['Empty text', call('topWords', ['', 3], []), call('topWords', [' ... ', 3], [])],
  ['Digits are words', call('topWords', ['7 up 7', 1], ['7'])],
  ['Awkward words', call('topWords', ['constructor constructor tree', 1], ['constructor'])],
], `function topWords(text, howMany) {
  const seen = new Map();
  for (const w of text.toLowerCase().match(/[a-z0-9]+/g) || []) seen.set(w, (seen.get(w) || 0) + 1);
  return [...seen].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, howMany).map(x => x[0]);
}`, [
  { what: 'ties stay in the order of the text', from: ' || (a[0] < b[0] ? -1 : 1)', to: '' },
  { what: 'capitals make another word', from: 'text.toLowerCase().match(/[a-z0-9]+/g)', to: 'text.match(/[A-Za-z0-9]+/g)' },
]);

fn('basket', 'middle', 'Basket total', 'Write a function that adds up a shopping basket with my discount rules.', [
  'total(items, coupon) adds up price times count for a list like [{"price": 2.5, "count": 4}]',
  'When that sum is 100 or more, 10 percent comes off',
  'After that, the coupon "SAVE5" takes 5 off; any other coupon does nothing',
  'The answer never goes below 0 and is rounded to the nearest cent',
], { total: 'total(items, coupon): what to pay' }, [
  ['Adds up', call('total', [[{ price: 2.5, count: 4 }, { price: 1.99, count: 1 }], ''], 11.99)],
  ['Exactly 100 gets the discount', call('total', [[{ price: 50, count: 2 }], ''], 90)],
  ['Just under does not', call('total', [[{ price: 99.99, count: 1 }], ''], 99.99)],
  ['Coupon after the discount', call('total', [[{ price: 200, count: 1 }], 'SAVE5'], 175)],
  ['Coupon must not start the discount or stop it', call('total', [[{ price: 102, count: 1 }], 'SAVE5'], 86.8)],
  ['Never below zero', call('total', [[{ price: 3, count: 1 }], 'SAVE5'], 0)],
  ['Unknown coupon', call('total', [[{ price: 20, count: 1 }], 'FREE'], 20)],
  ['Empty basket', call('total', [[], ''], 0)],
], `function total(items, coupon) {
  let sum = 0;
  for (const i of items) sum += i.price * i.count;
  if (sum >= 100) sum = sum * 0.9;
  if (coupon === 'SAVE5') sum -= 5;
  return Math.round(Math.max(0, sum) * 100) / 100;
}`, [
  { what: 'exactly 100 gets no discount', from: 'sum >= 100', to: 'sum > 100' },
  { what: 'can go below zero', from: 'Math.max(0, sum)', to: 'sum' },
]);

fn('tic-winner', 'middle', 'Tic tac toe winner', 'I am making tic tac toe and need a function that tells who won.', [
  'winner(board) takes a list of 9 squares, row by row, each "X", "O" or "" for empty',
  'It gives "X" or "O" for three in a row across, down or slanting',
  'It gives "draw" when the board is full and nobody won, and "" while the game goes on',
], { winner: 'winner(board): "X", "O", "draw" or ""' }, [
  ['Rows', call('winner', [['X', 'X', 'X', 'O', 'O', '', '', '', '']], 'X'), call('winner', [['X', 'X', '', '', 'X', '', 'O', 'O', 'O']], 'O')],
  ['Columns', call('winner', [['O', 'X', 'X', 'O', 'X', '', 'O', '', '']], 'O'), call('winner', [['O', '', 'X', 'O', '', 'X', '', '', 'X']], 'X')],
  ['Slanting both ways', call('winner', [['X', 'O', '', 'O', 'X', '', '', '', 'X']], 'X'), call('winner', [['X', 'X', 'O', '', 'O', '', 'O', '', 'X']], 'O')],
  ['A draw', call('winner', [['X', 'O', 'X', 'X', 'O', 'O', 'O', 'X', 'X']], 'draw')],
  ['Still going', call('winner', [['X', 'O', '', '', '', '', '', '', '']], ''), call('winner', [['', '', '', '', '', '', '', '', '']], '')],
  ['A win on the last square is not a draw', call('winner', [['X', 'O', 'X', 'O', 'X', 'O', 'O', 'X', 'X']], 'X')],
], `function winner(board) {
  const lines = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
  for (const [a, b, c] of lines) if (board[a] && board[a] === board[b] && board[b] === board[c]) return board[a];
  return board.every(s => s) ? 'draw' : '';
}`, [
  { what: 'one slanting line is missing', from: ', [2, 4, 6]]', to: ']' },
  { what: 'never says draw', from: "board.every(s => s) ? 'draw' : ''", to: "''" },
]);

fn('slide-row', 'hard', 'Slide a row of 2048', 'I am building the 2048 game. Give me the function that slides one row to the left.', [
  'slide(row) takes a list of numbers where 0 is an empty square and gives the row after sliding left',
  'Numbers move left over empty squares, and two equal numbers that meet become one with their sum',
  'A number made by joining does not join again in the same move, and joining starts from the left',
  'The answer has the same length as the row, filled up with 0 on the right',
], { slide: 'slide(row): the row after sliding left' }, [
  ['Moves over empty squares', call('slide', [[0, 0, 0, 2]], [2, 0, 0, 0]), call('slide', [[2, 0, 4, 0]], [2, 4, 0, 0])],
  ['Joins equal numbers', call('slide', [[2, 2, 0, 0]], [4, 0, 0, 0])],
  ['Joins over a gap', call('slide', [[2, 0, 0, 2]], [4, 0, 0, 0])],
  ['Two pairs', call('slide', [[2, 2, 2, 2]], [4, 4, 0, 0])],
  ['A joined number does not join again', call('slide', [[2, 2, 4, 0]], [4, 4, 0, 0]), call('slide', [[4, 2, 2, 0]], [4, 4, 0, 0])],
  ['Three equal numbers join from the left', call('slide', [[2, 2, 2, 0]], [4, 2, 0, 0])],
  ['Nothing to do', call('slide', [[2, 4, 8, 16]], [2, 4, 8, 16]), call('slide', [[0, 0, 0, 0]], [0, 0, 0, 0])],
  ['Other lengths', call('slide', [[8, 8, 0, 0, 2]], [16, 2, 0, 0, 0])],
], `function slide(row) {
  const full = row.filter(n => n !== 0), out = [];
  for (let i = 0; i < full.length; i++) {
    if (full[i] === full[i + 1]) { out.push(full[i] * 2); i++; }
    else out.push(full[i]);
  }
  while (out.length < row.length) out.push(0);
  return out;
}`, [
  { what: 'joins from the right', from: 'out = [];', to: 'out = []; if (full.length === 3 && full[0] === full[1] && full[1] === full[2]) return [full[0], full[0] * 2].concat(row.map(() => 0)).slice(0, row.length);' },
  { what: 'does not join over a gap', from: 'if (full[i] === full[i + 1])', to: 'if (full[i] === full[i + 1] && row.indexOf(full[i]) + 1 === row.lastIndexOf(full[i]))' },
]);

fn('bowling', 'hard', 'Bowling score', 'Write a function that scores a whole game of ten pin bowling.', [
  'score(rolls) takes the pins knocked down in each roll of one finished game, in order, and gives the total score',
  'A game is 10 frames; a strike (10 with the first ball) uses only one roll of its frame',
  'A strike adds the next two rolls, a spare (10 with two balls) adds the next one roll',
  'After a strike or spare in the last frame the extra rolls count only as that bonus',
], { score: 'score(rolls): the total' }, [
  ['All misses', call('score', [Array(20).fill(0)], 0)],
  ['No strikes or spares', call('score', [Array(20).fill(4)], 80)],
  ['One spare', call('score', [[5, 5, 3, ...Array(17).fill(0)]], 16)],
  ['One strike', call('score', [[10, 3, 4, ...Array(16).fill(0)]], 24)],
  ['A perfect game', call('score', [Array(12).fill(10)], 300)],
  ['All spares', call('score', [Array(21).fill(5)], 150)],
  ['Spare in the last frame', call('score', [[...Array(18).fill(0), 7, 3, 6]], 16)],
  ['0 and then 10 is a spare', call('score', [[0, 10, 4, ...Array(17).fill(0)]], 18)],
  ['A mixed game', call('score', [[10, 7, 3, 9, 0, 10, 0, 8, 8, 2, 0, 6, 10, 10, 10, 8, 1]], 167)],
], `function score(rolls) {
  let sum = 0, i = 0;
  for (let frame = 0; frame < 10; frame++) {
    if (rolls[i] === 10) { sum += 10 + rolls[i + 1] + rolls[i + 2]; i += 1; }
    else if (rolls[i] + rolls[i + 1] === 10) { sum += 10 + rolls[i + 2]; i += 2; }
    else { sum += rolls[i] + rolls[i + 1]; i += 2; }
  }
  return sum;
}`, [
  { what: 'a strike adds only one roll', from: '10 + rolls[i + 1] + rolls[i + 2]', to: '10 + rolls[i + 1]' },
  { what: 'extra rolls are counted twice', from: 'frame < 10', to: 'i < rolls.length - 1' },
]);

// ==================== pages

pg('tip-page', 'easy', 'Tip calculator', 'Make me a tip calculator I can use at a restaurant.', [
  'You type the bill, the tip percent and the number of people, then press Work it out',
  'It shows the whole amount with the tip, and what each person pays, both with two decimals',
  'When the number of people is less than 1 it shows the word "people" in the message and leaves the two results alone',
], { bill: ['field', 'the bill'], tip: ['field', 'the tip in percent'], people: ['field', 'how many people'], go: ['button', 'Work it out'], total: ['output', 'the bill with the tip, just the amount'], each: ['output', 'what each person pays, just the amount'], message: ['output', 'says what is wrong, otherwise empty'] }, [
  ['A plain bill', type('bill', 80), type('tip', 25), type('people', 4), click('go'), num('total', 100), num('each', 25)],
  ['Rounds to the nearest cent', type('bill', 50), type('tip', 15), type('people', 3), click('go'), num('total', 57.5), num('each', 19.17), text('each', '19.17')],
  ['Two decimals are shown', type('bill', 50), type('tip', 10), type('people', 2), click('go'), text('total', '55.00'), text('each', '27.50')],
  ['A second bill replaces the first', type('bill', 80), type('tip', 25), type('people', 4), click('go'), type('bill', 40), click('go'), num('total', 50), num('each', 12.5)],
  ['Decimals in the bill', type('bill', '12.34'), type('tip', 0), type('people', 1), click('go'), num('total', 12.34)],
  ['Nobody there', type('bill', 80), type('tip', 25), type('people', 4), click('go'), type('people', 0), click('go'), text('message', 'people'), num('each', 25)],
  ['The message goes away again', type('bill', 80), type('tip', 25), type('people', 0), click('go'), type('people', 2), click('go'), noText('message', 'people'), num('each', 50)],
], `<p>Bill <input id="bill" type="number" step="0.01"></p><p>Tip % <input id="tip" type="number" value="15"></p><p>People <input id="people" type="number" value="1"></p>
<button id="go">Work it out</button><p>Total: <span id="total">0.00</span></p><p>Each: <span id="each">0.00</span></p><p id="message"></p>`,
`$('go').onclick = () => {
  const bill = Number($('bill').value), tip = Number($('tip').value), people = Number($('people').value);
  if (people < 1) { $('message').textContent = 'Enter at least 1 for people.'; return; }
  $('message').textContent = '';
  const total = bill * (1 + tip / 100);
  $('total').textContent = total.toFixed(2);
  $('each').textContent = (total / people).toFixed(2);
};`, [
  { what: 'cuts the cents off instead of rounding', from: '(total / people).toFixed(2)', to: '(Math.floor(total / people * 100) / 100).toFixed(2)' },
  { what: 'the message never goes away', from: "$('message').textContent = '';", to: '' },
]);

pg('miles', 'easy', 'Miles and kilometres', 'I want a page that converts miles to kilometers and back.', [
  'You type a distance, choose "miles to km" or "km to miles", and press Convert',
  '1 mile is 1.609344 km',
  'The result shows just the number, rounded to 2 decimals',
  'When the distance is not a number the result shows the word "number"',
], { distance: ['field', 'the distance (a text field)'], way: ['choice', '"miles to km" or "km to miles"'], convert: ['button', 'Convert'], result: ['output', 'the converted distance, just the number'] }, [
  ['Miles to km', type('distance', 10), choose('way', 'miles to km'), click('convert'), num('result', 16.09)],
  ['Km to miles', type('distance', 10), choose('way', 'km to miles'), click('convert'), num('result', 6.21)],
  ['A marathon', type('distance', 26.2), choose('way', 'miles to km'), click('convert'), num('result', 42.16)],
  ['There, then back', type('distance', 5), choose('way', 'miles to km'), click('convert'), num('result', 8.05), choose('way', 'km to miles'), click('convert'), num('result', 3.11)],
  ['Zero', type('distance', 0), choose('way', 'miles to km'), click('convert'), num('result', 0)],
  ['Not a number', type('distance', 'abc'), choose('way', 'miles to km'), click('convert'), text('result', 'number'), noText('result', 'nan')],
], `<p><input id="distance" type="text"> <select id="way"><option>miles to km</option><option>km to miles</option></select> <button id="convert">Convert</button></p><p>Result: <span id="result"></span></p>`,
`$('convert').onclick = () => {
  const d = Number($('distance').value);
  if (Number.isNaN(d) || $('distance').value.trim() === '') { $('result').textContent = 'Please type a number'; return; }
  const out = $('way').value === 'miles to km' ? d * 1.609344 : d / 1.609344;
  $('result').textContent = String(Math.round(out * 100) / 100);
};`, [
  { what: 'both ways multiply', from: 'd / 1.609344', to: 'd * 1.609344' },
  { what: 'uses 1.6', from: 'd * 1.609344 :', to: 'd * 1.6 :' },
]);

pg('temp-live', 'middle', 'Live temperature converter', 'Make a temperature converter with two boxes where typing in one changes the other right away.', [
  'There is a Celsius box and a Fahrenheit box and no button',
  'Typing in one box at once puts the matching temperature in the other, rounded to 1 decimal',
  'A line below says "Freezing" at 0 C or colder, "Hot" at 30 C or warmer, and "Mild" between them',
  'When you empty one box the other one becomes empty too',
], { celsius: ['field', 'degrees Celsius'], fahrenheit: ['field', 'degrees Fahrenheit'], feel: ['output', '"Freezing", "Mild" or "Hot"'] }, [
  ['Celsius to Fahrenheit', type('celsius', 100), num('fahrenheit', 212)],
  ['Fahrenheit to Celsius', type('fahrenheit', 50), num('celsius', 10)],
  ['Rounded to 1 decimal', type('fahrenheit', 100), num('celsius', 37.8), type('celsius', 36.6), num('fahrenheit', 97.9)],
  ['Below zero', type('celsius', -40), num('fahrenheit', -40), text('feel', 'freezing')],
  ['0 is freezing, 1 is mild', type('celsius', 0), text('feel', 'freezing'), type('celsius', 1), text('feel', 'mild'), noText('feel', 'freezing')],
  ['30 is hot, 29 is mild', type('celsius', 30), text('feel', 'hot'), type('celsius', 29), text('feel', 'mild')],
  ['The line follows the Fahrenheit box too', type('fahrenheit', 95), text('feel', 'hot'), type('fahrenheit', 20), text('feel', 'freezing')],
], `<p>Celsius <input id="celsius" type="number" step="any"></p><p>Fahrenheit <input id="fahrenheit" type="number" step="any"></p><p id="feel"></p>`,
`const one = n => String(Math.round(n * 10) / 10);
const feel = c => { $('feel').textContent = c <= 0 ? 'Freezing' : c >= 30 ? 'Hot' : 'Mild'; };
$('celsius').oninput = () => {
  if ($('celsius').value === '') { $('fahrenheit').value = ''; $('feel').textContent = ''; return; }
  const c = Number($('celsius').value); $('fahrenheit').value = one(c * 9 / 5 + 32); feel(c);
};
$('fahrenheit').oninput = () => {
  if ($('fahrenheit').value === '') { $('celsius').value = ''; $('feel').textContent = ''; return; }
  const c = (Number($('fahrenheit').value) - 32) * 5 / 9; $('celsius').value = one(c); feel(c);
};`, [
  { what: 'the line does not follow the Fahrenheit box', from: "$('celsius').value = one(c); feel(c);", to: "$('celsius').value = one(c);" },
  { what: '30 is only mild', from: 'c >= 30', to: 'c > 30' },
]);

pg('counter', 'easy', 'Click counter', 'Make a simple counter page I can use to count people at the door.', [
  'It starts at 0; Plus adds 1 and Minus takes 1 away',
  'It never goes below 0',
  'Reset puts it back to 0',
  'It also shows the highest count so far, and Reset does not change that',
], { plus: ['button', 'Plus'], minus: ['button', 'Minus'], reset: ['button', 'Reset'], count: ['output', 'the count now'], highest: ['output', 'the highest count so far, just the number'] }, [
  ['Starts at 0', num('count', 0), num('highest', 0)],
  ['Plus and minus', click('plus', 3), num('count', 3), click('minus'), num('count', 2)],
  ['Never below 0' + OFF, click('minus', 3), num('count', 0), click('plus'), num('count', 1)],
  ['Reset', click('plus', 5), click('reset'), num('count', 0), click('plus'), num('count', 1)],
  ['The highest stays', click('plus', 4), click('minus', 2), num('highest', 4), click('reset'), num('highest', 4)],
  ['The highest moves on only when beaten', click('plus', 2), click('reset'), click('plus'), num('highest', 2), click('plus', 3), num('highest', 4)],
  ['Past ten', click('plus', 12), num('count', 12), num('highest', 12)],
], `<p style="font-size:60px" id="count">0</p><button id="plus">Plus</button> <button id="minus">Minus</button> <button id="reset">Reset</button><p>Highest: <span id="highest">0</span></p>`,
`let n = 0, best = 0;
const show = () => { best = Math.max(best, n); $('count').textContent = n; $('highest').textContent = best; };
$('plus').onclick = () => { n++; show(); };
$('minus').onclick = () => { if (n > 0) n--; show(); };
$('reset').onclick = () => { n = 0; show(); };`, [
  { what: 'goes below zero', from: 'if (n > 0) n--;', to: 'n--;' },
  { what: 'reset forgets the highest', from: 'n = 0; show();', to: 'n = 0; best = 0; show();' },
]);

pg('todo', 'middle', 'To do list', 'I need a to do list page where I can add things and remove them.', [
  'You type something and press Add, or press Enter in the field, and it goes at the end of the list exactly as typed; the field is empty again',
  'Empty text or only spaces adds nothing',
  'It shows how many things are on the list',
  'Undo removes the thing added last; Clear removes all of them',
], { item: ['field', 'the new thing to do'], add: ['button', 'Add'], undo: ['button', 'Undo'], clear: ['button', 'Clear'], list: ['area', 'the list, one child for each thing and nothing else'], left: ['output', 'how many things are on the list, just the number'] }, [
  ['Adds things', type('item', 'Milk'), click('add'), type('item', 'Bread'), click('add'), count('list', 2), text('list', 'Milk'), text('list', 'Bread'), num('left', 2)],
  ['The field is empty after adding' + OFF, type('item', 'Milk'), click('add'), click('add'), count('list', 1), num('left', 1)],
  ['Spaces add nothing' + OFF, type('item', '   '), click('add'), count('list', 0), num('left', 0)],
  ['Enter adds too', type('item', 'Call mom'), press('Enter'), count('list', 1), text('list', 'Call mom')],
  ['Undo takes the last one', type('item', 'One'), click('add'), type('item', 'Two'), click('add'), click('undo'), count('list', 1), text('list', 'One'), noText('list', 'Two'), num('left', 1)],
  ['Undo on an empty list does no harm' + OFF, click('undo'), num('left', 0), type('item', 'One'), click('add'), num('left', 1)],
  ['Clear empties it', type('item', 'One'), click('add'), type('item', 'Two'), click('add'), click('clear'), count('list', 0), num('left', 0), type('item', 'New'), click('add'), num('left', 1), noText('list', 'One')],
  ['Text is shown as typed', type('item', 'a <b> c'), click('add'), text('list', 'a <b> c')],
], `<p><input id="item"> <button id="add">Add</button> <button id="undo">Undo</button> <button id="clear">Clear</button></p><ul id="list"></ul><p>Things: <span id="left">0</span></p>`,
`const things = [];
const show = () => {
  $('list').replaceChildren(...things.map(t => { const li = document.createElement('li'); li.textContent = t; return li; }));
  $('left').textContent = things.length;
};
const add = () => { const t = $('item').value.trim(); if (!t) return; things.push(t); $('item').value = ''; show(); };
$('add').onclick = add;
$('item').onkeydown = e => { if (e.key === 'Enter') add(); };
$('undo').onclick = () => { things.pop(); show(); };
$('clear').onclick = () => { things.length = 0; show(); };`, [
  { what: 'undo removes the first one', from: 'things.pop()', to: 'things.shift()' },
  { what: 'Clear leaves the number standing', from: "things.length = 0; show();", to: "things.length = 0; $('list').replaceChildren();" },
]);

pg('shopping', 'middle', 'Shopping list with prices', 'Make a shopping list where I put in the price of each thing and it adds up what I will spend.', [
  'You type a name, a price and how many, and press Add; a line with the name appears in the list',
  'It shows the total of price times how many, with two decimals',
  'There is a budget field; when the total is more than the budget the message says "Over budget", otherwise it says "OK"',
  'Changing the budget changes the message right away',
  'When the name is empty nothing is added',
], { name: ['field', 'what to buy'], price: ['field', 'the price of one'], many: ['field', 'how many, 1 at the start'], add: ['button', 'Add'], list: ['area', 'the lines, one child for each and nothing else'], total: ['output', 'the total, just the amount'], budget: ['field', 'the budget, 50 at the start'], message: ['output', '"OK" or "Over budget"'] }, [
  ['One thing', type('name', 'Apples'), type('price', 2.5), type('many', 4), click('add'), count('list', 1), text('list', 'Apples'), num('total', 10)],
  ['Adds up with cents', type('name', 'Tea'), type('price', '3.49'), type('many', 1), click('add'), type('name', 'Jam'), type('price', '2.99'), type('many', 2), click('add'), num('total', 9.47), count('list', 2)],
  ['Two decimals', type('name', 'Tea'), type('price', '3.5'), type('many', 1), click('add'), text('total', '3.50')],
  ['Exactly the budget is OK', type('name', 'Ham'), type('price', 25), type('many', 2), click('add'), text('message', 'ok'), noText('message', 'over')],
  ['More than the budget', type('name', 'Ham'), type('price', 25.5), type('many', 2), click('add'), text('message', 'over budget')],
  ['A new budget counts at once', type('name', 'Ham'), type('price', 30), type('many', 1), click('add'), text('message', 'ok'), type('budget', 20), text('message', 'over budget'), type('budget', 100), noText('message', 'over')],
  ['No name, nothing added' + OFF, type('name', ''), type('price', 5), type('many', 1), click('add'), count('list', 0), num('total', 0)],
], `<p>Name <input id="name"> Price <input id="price" type="number" step="0.01"> How many <input id="many" type="number" value="1"> <button id="add">Add</button></p><ul id="list"></ul><p>Total: <span id="total">0.00</span></p><p>Budget <input id="budget" type="number" value="50"> <span id="message">OK</span></p>`,
`let total = 0;
const show = () => { $('total').textContent = total.toFixed(2); $('message').textContent = Math.round(total * 100) > Number($('budget').value) * 100 ? 'Over budget' : 'OK'; };
$('add').onclick = () => {
  const name = $('name').value.trim(), price = Number($('price').value), many = Number($('many').value);
  if (!name) return;
  total += price * many;
  const li = document.createElement('li'); li.textContent = name + ' x ' + many; $('list').append(li);
  show();
};
$('budget').oninput = show;`, [
  { what: 'forgets how many', from: 'total += price * many;', to: 'total += price;' },
  { what: 'a new budget does nothing until you add', from: "$('budget').oninput = show;", to: '' },
]);

pg('countdown', 'middle', 'Countdown timer', 'I want a countdown timer for the kitchen.', [
  'You type a number of seconds and press Start; the number shown starts there and goes down by 1 each second',
  'At 0 it stops and the message says "Time is up"',
  'Pause stops it where it is, and Start goes on from there',
  'Reset stops it, shows the number from the field again and empties the message',
], { seconds: ['field', 'how many seconds, 60 at the start'], start: ['button', 'Start'], pause: ['button', 'Pause'], reset: ['button', 'Reset'], shown: ['output', 'the seconds left, just the number'], message: ['output', 'empty, or "Time is up"'] }, [
  ['Counts down', type('seconds', 20), click('start'), wait(2500), less('shown', 19), more('shown', 15)],
  ['Reaches 0 and says so', type('seconds', 2), click('start'), wait(3500), num('shown', 0), text('message', 'time is up')],
  ['Does not go below 0', type('seconds', 1), click('start'), wait(4000), num('shown', 0)],
  ['No message too early', type('seconds', 5), click('start'), wait(1500), noText('message', 'time is up'), more('shown', 1)],
  ['Pause holds it', type('seconds', 20), click('start'), wait(1500), click('pause'), wait(300), changed('shown'), wait(2500), same('shown'), more('shown', 16)],
  ['Goes on after a pause', type('seconds', 20), click('start'), wait(2300), click('pause'), wait(200), click('start'), wait(1500), less('shown', 18), more('shown', 13)],
  ['Reset', type('seconds', 10), click('start'), wait(2300), click('reset'), num('shown', 10), wait(1500), num('shown', 10)],
  ['Reset empties the message', type('seconds', 1), click('start'), wait(2200), text('message', 'time is up'), click('reset'), noText('message', 'time is up'), num('shown', 1)],
], `<p><input id="seconds" type="number" value="60"> <button id="start">Start</button> <button id="pause">Pause</button> <button id="reset">Reset</button></p><p style="font-size:60px" id="shown">60</p><p id="message"></p>`,
`let left = null, timer = null;
const show = () => { $('shown').textContent = left ?? Number($('seconds').value); };
const stop = () => { clearInterval(timer); timer = null; };
const tick = () => { left--; show(); if (left <= 0) { stop(); left = null; $('shown').textContent = 0; $('message').textContent = 'Time is up'; } };
$('start').onclick = () => {
  if (timer) return;
  if (left === null) left = Number($('seconds').value);
  $('message').textContent = ''; show(); timer = setInterval(tick, 1000);
};
$('pause').onclick = stop;
$('reset').onclick = () => { stop(); left = null; $('message').textContent = ''; show(); };`, [
  { what: 'never stops at 0', from: "if (left <= 0) { stop(); left = null; $('shown').textContent = 0; $('message').textContent = 'Time is up'; }", to: "if (left === 0) $('message').textContent = 'Time is up';" },
  { what: 'starts over after a pause', from: "$('pause').onclick = stop;", to: "$('pause').onclick = () => { stop(); left = null; };" },
]);

pg('stopwatch', 'middle', 'Stopwatch', 'Make a stopwatch with laps for running.', [
  'Start begins counting and Stop stops it; the time is shown in seconds with one decimal, like 3.4',
  'Start after Stop goes on from where it was',
  'Lap adds a line with the time now to the list while it runs; when it is stopped Lap does nothing',
  'Reset stops it, shows 0.0 and empties the list',
], { start: ['button', 'Start'], stop: ['button', 'Stop'], lap: ['button', 'Lap'], reset: ['button', 'Reset'], time: ['output', 'the seconds so far, just the number'], laps: ['area', 'the laps, one child for each and nothing else'] }, [
  ['Starts at 0', num('time', 0), count('laps', 0)],
  ['Keeps real time', click('start'), wait(2000), more('time', 1.6), less('time', 2.9)],
  ['Shows parts of a second', click('start'), wait(700), more('time', 0.3), less('time', 1.0)],
  ['Stop holds it', click('start'), wait(1000), click('stop'), wait(200), changed('time'), wait(1000), same('time'), more('time', 0.7)],
  ['Goes on after a stop', click('start'), wait(2500), click('stop'), wait(1000), click('start'), wait(500), more('time', 2.6), less('time', 4.2)],
  ['Pressing Start twice does not make it faster' + OFF, click('start', 3), wait(2000), more('time', 1.6), less('time', 2.9)],
  ['Laps', click('start'), wait(600), click('lap'), wait(600), click('lap'), count('laps', 2)],
  ['No laps when stopped' + OFF, click('lap'), count('laps', 0), click('start'), wait(500), click('stop'), click('lap'), count('laps', 0)],
  ['Reset', click('start'), wait(800), click('lap'), click('reset'), num('time', 0), count('laps', 0), wait(700), num('time', 0)],
], `<p style="font-size:60px" id="time">0.0</p><button id="start">Start</button> <button id="stop">Stop</button> <button id="lap">Lap</button> <button id="reset">Reset</button><ol id="laps"></ol>`,
`let before = 0, since = null, timer = null;
const now = () => (before + (since === null ? 0 : performance.now() - since)) / 1000;
const show = () => { $('time').textContent = now().toFixed(1); };
const halt = () => { if (since !== null) before += performance.now() - since; since = null; clearInterval(timer); timer = null; show(); };
$('start').onclick = () => { if (since !== null) return; since = performance.now(); timer = setInterval(show, 50); };
$('stop').onclick = halt;
$('lap').onclick = () => { if (since === null) return; const li = document.createElement('li'); li.textContent = now().toFixed(1); $('laps').append(li); };
$('reset').onclick = () => { halt(); before = 0; show(); $('laps').replaceChildren(); };`, [
  { what: 'starts from 0 after a stop', from: 'since = performance.now(); timer', to: 'before = 0; since = performance.now(); timer' },
  { what: 'laps count when stopped', from: 'if (since === null) return; ', to: '' },
]);

pg('quiz', 'middle', 'Maths quiz', 'Make a little maths quiz for my kid with three questions and a score.', [
  'It asks these three questions one after the other: "7 x 8", "12 + 19" and "45 / 5"',
  'You type the answer and press Answer; the message says "Right" or "Wrong", the score goes up by 1 for a right answer, and the next question comes',
  'After the third question the question says "Finished" and more presses change nothing',
  'Again starts over with the first question and score 0',
], { question: ['output', 'the question now, or "Finished"'], answer: ['field', 'your answer'], send: ['button', 'Answer'], message: ['output', '"Right" or "Wrong"'], score: ['output', 'how many were right, just the number'], again: ['button', 'Again'] }, [
  ['Starts with the first question', text('question', '7 x 8'), num('score', 0)],
  ['A right answer', type('answer', 56), click('send'), text('message', 'right'), num('score', 1), text('question', '12 + 19')],
  ['A wrong answer', type('answer', 55), click('send'), text('message', 'wrong'), num('score', 0), text('question', '12 + 19')],
  ['All right', type('answer', 56), click('send'), type('answer', 31), click('send'), text('question', '45 / 5'), type('answer', 9), click('send'), num('score', 3), text('question', 'finished')],
  ['Only the last one right', type('answer', 1), click('send'), type('answer', 1), click('send'), type('answer', 9), click('send'), num('score', 1), text('message', 'right')],
  ['Starts over', type('answer', 56), click('send'), type('answer', 31), click('send'), type('answer', 9), click('send'), click('again'), num('score', 0), text('question', '7 x 8'), type('answer', 56), click('send'), num('score', 1)],
  ['Again in the middle', type('answer', 56), click('send'), click('again'), text('question', '7 x 8'), num('score', 0)],
], `<h2 id="question"></h2><p><input id="answer" type="number"> <button id="send">Answer</button> <button id="again">Again</button></p><p id="message"></p><p>Score: <span id="score">0</span></p>`,
`const all = [['7 x 8', 56], ['12 + 19', 31], ['45 / 5', 9]];
let at = 0, score = 0;
const show = () => { $('question').textContent = at < all.length ? all[at][0] : 'Finished'; $('score').textContent = score; };
$('send').onclick = () => {
  if (at >= all.length) return;
  const ok = Number($('answer').value) === all[at][1];
  if (ok) score++;
  $('message').textContent = ok ? 'Right' : 'Wrong';
  at++; $('answer').value = ''; show();
};
$('again').onclick = () => { at = 0; score = 0; $('message').textContent = ''; show(); };
show();`, [
  { what: 'the score is never shown', from: " $('score').textContent = score;", to: '' },
  { what: 'Again keeps the score', from: 'at = 0; score = 0; $', to: 'at = 0; $' },
]);

pg('calculator', 'hard', 'Pocket calculator', 'Build me a calculator with buttons like the one on my phone.', [
  'Buttons 0 to 9, a point, Plus, Minus, Times, Divide, Equals and Clear; the display starts at 0',
  'Digits you press make a number on the display; Equals shows the result',
  'Pressing another sign after a second number first works out what is there, so 2 + 3 x 4 = gives 20',
  'Dividing by 0 shows "Error", and Clear always goes back to 0',
  'After Equals, a digit starts a new number',
], { ...Object.fromEntries([...'0123456789'].map(d => [`d${d}`, ['button', `the digit ${d}`]])), point: ['button', 'the decimal point'], plus: ['button', 'Plus'], minus: ['button', 'Minus'], times: ['button', 'Times'], divide: ['button', 'Divide'], equals: ['button', 'Equals'], clear: ['button', 'Clear'], display: ['output', 'the number now, or "Error"'] } as Record<string, [Name['is'], string]>, [
  ['Starts at 0', num('display', 0)],
  ['Makes numbers', click('d1'), click('d0'), click('d5'), num('display', 105)],
  ['Adds', click('d1'), click('d2'), click('plus'), click('d7'), click('equals'), num('display', 19)],
  ['Takes away below zero', click('d3'), click('minus'), click('d9'), click('equals'), num('display', -6)],
  ['Times and divide', click('d6'), click('times'), click('d7'), click('equals'), num('display', 42), click('clear'), click('d9'), click('divide'), click('d4'), click('equals'), num('display', 2.25)],
  ['Decimals', click('d1'), click('point'), click('d5'), click('plus'), click('d2'), click('point'), click('d2'), click('d5'), click('equals'), num('display', 3.75)],
  ['One after the other', click('d2'), click('plus'), click('d3'), click('times'), click('d4'), click('equals'), num('display', 20)],
  ['Divide by zero', click('d5'), click('divide'), click('d0'), click('equals'), text('display', 'error'), click('clear'), num('display', 0), click('d4'), num('display', 4)],
  ['A digit after Equals starts new', click('d2'), click('plus'), click('d2'), click('equals'), click('d7'), num('display', 7)],
  ['Goes on from the result', click('d2'), click('plus'), click('d2'), click('equals'), click('times'), click('d5'), click('equals'), num('display', 20)],
  ['Clear forgets the sum', click('d8'), click('plus'), click('d1'), click('clear'), click('d5'), click('equals'), num('display', 5)],
], `<p style="font-size:40px" id="display">0</p><p>${[...'7894561230'].map(d => `<button id="d${d}">${d}</button>`).join(' ')} <button id="point">.</button></p><p><button id="plus">+</button> <button id="minus">-</button> <button id="times">x</button> <button id="divide">/</button> <button id="equals">=</button> <button id="clear">C</button></p>`,
`let shown = '0', first = null, sign = null, fresh = true;
const show = () => { $('display').textContent = shown; };
const digit = d => { if (fresh) { shown = d === '.' ? '0.' : d; fresh = false; } else if (d !== '.' || !shown.includes('.')) shown = shown === '0' && d !== '.' ? d : shown + d; show(); };
const work = () => {
  if (sign === null || first === null) return;
  const b = Number(shown), a = first;
  const r = sign === '+' ? a + b : sign === '-' ? a - b : sign === 'x' ? a * b : b === 0 ? null : a / b;
  shown = r === null ? 'Error' : String(Number(r.toPrecision(12)));
};
const op = s => { if (!fresh) work(); first = Number(shown); sign = s; fresh = true; show(); };
for (const d of '0123456789') $('d' + d).onclick = () => digit(d);
$('point').onclick = () => digit('.');
$('plus').onclick = () => op('+'); $('minus').onclick = () => op('-'); $('times').onclick = () => op('x'); $('divide').onclick = () => op('/');
$('equals').onclick = () => { work(); sign = null; first = null; fresh = true; show(); };
$('clear').onclick = () => { shown = '0'; first = null; sign = null; fresh = true; show(); };`, [
  { what: 'a second sign loses the first sum', from: 'if (!fresh) work(); first', to: 'first' },
  { what: 'dividing by zero shows Infinity', from: 'b === 0 ? null : a / b', to: 'a / b' },
]);

pg('guess', 'middle', 'Guess my number', 'Make a guess the number game for two people, one types the secret number and the other one guesses.', [
  'One person types a secret number and presses Hide; the secret field becomes empty and the tries go to 0',
  'The other types a guess and presses Guess; the hint says "Too low", "Too high" or "You got it"',
  'It counts the tries; after "You got it" more guesses do not count',
], { secret: ['field', 'the secret number'], hide: ['button', 'Hide'], guess: ['field', 'the guess'], check: ['button', 'Guess'], hint: ['output', '"Too low", "Too high" or "You got it"'], tries: ['output', 'how many guesses, just the number'] }, [
  ['Too low', type('secret', 42), click('hide'), type('guess', 10), click('check'), text('hint', 'too low'), num('tries', 1)],
  ['Too high, also when it is close', type('secret', 42), click('hide'), type('guess', 43), click('check'), text('hint', 'too high')],
  ['Compares as numbers, not as words', type('secret', 100), click('hide'), type('guess', 9), click('check'), text('hint', 'too low')],
  ['Got it', type('secret', 42), click('hide'), type('guess', 50), click('check'), type('guess', 42), click('check'), text('hint', 'you got it'), num('tries', 2)],
  ['A new secret starts over', type('secret', 5), click('hide'), type('guess', 1), click('check'), type('guess', 2), click('check'), num('tries', 2), type('secret', 8), click('hide'), num('tries', 0), type('guess', 8), click('check'), text('hint', 'you got it'), num('tries', 1)],
  ['The secret is hidden', type('secret', 42), changed('secret'), click('hide'), changed('secret')],
], `<p>Secret <input id="secret" type="number"> <button id="hide">Hide</button></p><p>Guess <input id="guess" type="number"> <button id="check">Guess</button></p><p id="hint"></p><p>Tries: <span id="tries">0</span></p>`,
`let secret = null, tries = 0, over = false;
$('hide').onclick = () => { if ($('secret').value === '') return; secret = Number($('secret').value); $('secret').value = ''; tries = 0; over = false; $('tries').textContent = 0; $('hint').textContent = ''; };
$('check').onclick = () => {
  if (secret === null || over) return;
  const g = Number($('guess').value);
  tries++; $('tries').textContent = tries;
  over = g === secret;
  $('hint').textContent = over ? 'You got it' : g < secret ? 'Too low' : 'Too high';
};`, [
  { what: 'compares as words', from: 'g < secret', to: 'String(g) < String(secret)' },
  { what: 'a new secret keeps the old tries', from: "tries = 0; over = false; $('tries').textContent = 0;", to: 'over = false;' },
]);

pg('tictactoe', 'middle', 'Tic tac toe', 'I want tic tac toe for two players on one screen.', [
  'Nine squares; X begins and the players take turns; a taken square cannot be changed',
  'The status says "X to play" or "O to play", then "X wins", "O wins" or "Draw"',
  'After a win no more moves count',
  'New game empties the squares and X begins',
], { ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => [`s${i}`, ['button', `square ${i}, counted row by row; shows X, O or nothing`]])), status: ['output', 'whose turn it is or how it ended'], again: ['button', 'New game'] } as Record<string, [Name['is'], string]>, [
  ['X begins', text('status', 'x to play'), click('s5'), text('s5', 'x'), text('status', 'o to play')],
  ['Taking turns', click('s1'), click('s2'), text('s1', 'x'), text('s2', 'o'), text('status', 'x to play')],
  ['X wins across', click('s1'), click('s4'), click('s2'), click('s5'), click('s3'), text('status', 'x wins')],
  ['O wins down', click('s1'), click('s3'), click('s2'), click('s6'), click('s4'), click('s9'), text('status', 'o wins')],
  ['X wins slanting', click('s3'), click('s1'), click('s5'), click('s2'), click('s7'), text('status', 'x wins')],
  ['A draw', click('s1'), click('s2'), click('s3'), click('s5'), click('s4'), click('s6'), click('s8'), click('s7'), click('s9'), text('status', 'draw')],
  ['New game', click('s1'), click('s2'), click('again'), text('status', 'x to play'), noText('s1', 'x'), noText('s2', 'o'), click('s2'), text('s2', 'x')],
  ['New game after a win', click('s1'), click('s4'), click('s2'), click('s5'), click('s3'), click('again'), text('status', 'x to play'), click('s1'), text('s1', 'x'), text('status', 'o to play')],
  ['A taken square stays' + OFF, click('s1'), click('s1'), text('s1', 'x'), noText('s1', 'o'), text('status', 'o to play')],
  ['No moves after a win' + OFF, click('s1'), click('s4'), click('s2'), click('s5'), click('s3'), click('s9'), noText('s9', 'o'), noText('s9', 'x'), text('status', 'x wins')],
  ['No win on two', click('s1'), click('s4'), click('s2'), click('s5'), noText('status', 'wins')],
], `<div style="display:grid;grid-template-columns:repeat(3,70px);gap:4px">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => `<button id="s${i}" style="height:70px;font-size:30px"></button>`).join('')}</div><p id="status">X to play</p><button id="again">New game</button>`,
`const lines = [[1, 2, 3], [4, 5, 6], [7, 8, 9], [1, 4, 7], [2, 5, 8], [3, 6, 9], [1, 5, 9], [3, 5, 7]];
let turn = 'X', over = false;
const at = i => $('s' + i).textContent;
for (let i = 1; i <= 9; i++) $('s' + i).onclick = () => {
  if (over || at(i)) return;
  $('s' + i).textContent = turn;
  if (lines.some(l => l.every(n => at(n) === turn))) { over = true; $('status').textContent = turn + ' wins'; return; }
  if ([1, 2, 3, 4, 5, 6, 7, 8, 9].every(at)) { over = true; $('status').textContent = 'Draw'; return; }
  turn = turn === 'X' ? 'O' : 'X'; $('status').textContent = turn + ' to play';
};
$('again').onclick = () => { for (let i = 1; i <= 9; i++) $('s' + i).textContent = ''; turn = 'X'; over = false; $('status').textContent = 'X to play'; };`, [
  { what: 'one slanting line is missing', from: ', [3, 5, 7]]', to: ']' },
  { what: 'New game does nothing after a win', from: "turn = 'X'; over = false;", to: "turn = 'X';" },
]);

pg('hangman', 'hard', 'Hangman for two', 'Make hangman for two players, one types the word and the other guesses letters.', [
  'One player types a word and presses Start; the word field becomes empty and the word is shown with one _ for each letter and nothing between them',
  'The other types a letter and presses Guess; every place with that letter is shown, in small letters, and the letter field becomes empty',
  'A wrong letter takes 1 away from the lives, which start at 6; a letter already guessed costs nothing',
  'With all letters found the status says "You win"; with 0 lives it says "You lose"',
  'Capital and small letters count as the same',
], { word: ['field', 'the secret word'], start: ['button', 'Start'], letter: ['field', 'one letter'], guess: ['button', 'Guess'], shown: ['output', 'the word so far, like _a_a_a'], lives: ['output', 'lives left, just the number'], status: ['output', '"You win", "You lose" or empty'] }, [
  ['The word is hidden', type('word', 'banana'), click('start'), text('shown', '______'), num('lives', 6), noText('shown', 'b')],
  ['Every place is shown', type('word', 'banana'), click('start'), type('letter', 'a'), click('guess'), text('shown', '_a_a_a'), num('lives', 6)],
  ['A wrong letter costs a life', type('word', 'cat'), click('start'), type('letter', 'z'), click('guess'), num('lives', 5), text('shown', '___')],
  ['The same wrong letter costs only one', type('word', 'cat'), click('start'), type('letter', 'z'), click('guess'), type('letter', 'z'), click('guess'), num('lives', 5)],
  ['Capitals count as the same', type('word', 'Cat'), click('start'), type('letter', 'C'), click('guess'), type('letter', 'A'), click('guess'), text('shown', 'ca_'), num('lives', 6)],
  ['Winning', type('word', 'go'), click('start'), type('letter', 'g'), click('guess'), noText('status', 'win'), type('letter', 'o'), click('guess'), text('shown', 'go'), text('status', 'you win')],
  ['Losing', type('word', 'go'), click('start'), type('letter', 'a'), click('guess'), type('letter', 'b'), click('guess'), type('letter', 'c'), click('guess'), type('letter', 'd'), click('guess'), type('letter', 'e'), click('guess'), noText('status', 'lose'), type('letter', 'f'), click('guess'), text('status', 'you lose')],
  ['A new word starts over', type('word', 'cat'), click('start'), type('letter', 'z'), click('guess'), type('word', 'zoo'), click('start'), num('lives', 6), text('shown', '___'), type('letter', 'z'), click('guess'), text('shown', 'z__')],
], `<p>Word <input id="word" type="text"> <button id="start">Start</button></p><p>Letter <input id="letter" maxlength="1"> <button id="guess">Guess</button></p><p style="font-size:40px" id="shown"></p><p>Lives: <span id="lives">6</span></p><p id="status"></p>`,
`let word = '', tried = new Set(), lives = 6, over = true;
const show = () => { $('shown').textContent = [...word].map(c => tried.has(c) ? c : '_').join(''); $('lives').textContent = lives; };
$('start').onclick = () => {
  const w = $('word').value.trim().toLowerCase(); if (!w) return;
  word = w; tried = new Set(); lives = 6; over = false; $('word').value = ''; $('status').textContent = ''; show();
};
$('guess').onclick = () => {
  const c = $('letter').value.trim().toLowerCase(); $('letter').value = '';
  if (over || !c || tried.has(c)) return;
  tried.add(c);
  if (!word.includes(c)) lives--;
  show();
  if ([...word].every(x => tried.has(x))) { over = true; $('status').textContent = 'You win'; }
  else if (lives <= 0) { over = true; $('status').textContent = 'You lose'; }
};`, [
  { what: 'the same wrong letter costs again', from: '|| tried.has(c)) return', to: ') return' },
  { what: 'you never lose', from: 'lives <= 0', to: 'lives < 0' },
]);

pg('click-race', 'middle', 'Five second click race', 'Make a game where I click a button as fast as I can for five seconds and it keeps my best score.', [
  'Start puts the score to 0 and the time to 5; the time goes down each second',
  'Each click on Hit adds 1 to the score while the time runs',
  'When the time is 0 the status says "Finished" and clicks on Hit no longer count; before Start they do not count either',
  'Best keeps the highest score of all rounds',
], { start: ['button', 'Start'], hit: ['button', 'Hit'], score: ['output', 'the score, just the number'], time: ['output', 'seconds left, just the number'], best: ['output', 'the best score, just the number'], status: ['output', 'says "Finished" at the end'] }, [
  ['Hits count', click('start'), click('hit', 7), num('score', 7)],
  ['Hits before Start do not count' + OFF, num('score', 0), click('hit', 3), num('score', 0)],
  ['The time runs down', click('start'), wait(2500), less('time', 4), more('time', 1), noText('status', 'finished')],
  ['It ends', click('start'), click('hit', 4), wait(5000), wait(1000), text('status', 'finished'), num('time', 0), num('score', 4)],
  ['Hits after the end do not count' + OFF, click('start'), click('hit', 4), wait(5000), wait(1000), click('hit', 3), num('score', 4), num('best', 4)],
  ['The best stays, a new round starts at 0', click('start'), click('hit', 5), wait(5000), wait(1000), num('best', 5), click('start'), num('score', 0), noText('status', 'finished'), click('hit', 2), num('score', 2), wait(5000), wait(1000), num('best', 5)],
], `<p>Time: <span id="time">5</span> Score: <span id="score">0</span> Best: <span id="best">0</span></p><button id="start">Start</button> <button id="hit" style="font-size:30px">Hit</button><p id="status"></p>`,
`let score = 0, best = 0, left = 0, timer = null;
$('start').onclick = () => {
  clearInterval(timer); score = 0; left = 5; $('score').textContent = 0; $('time').textContent = 5; $('status').textContent = 'Go';
  timer = setInterval(() => {
    left--; $('time').textContent = left;
    if (left === 0) { clearInterval(timer); timer = null; best = Math.max(best, score); $('best').textContent = best; $('status').textContent = 'Finished'; }
  }, 1000);
};
$('hit').onclick = () => { if (timer === null) return; score++; $('score').textContent = score; };`, [
  { what: 'hits still count after the end', from: 'if (timer === null) return; ', to: '' },
  { what: 'best is just the last score', from: 'best = Math.max(best, score)', to: 'best = score' },
]);

// ---------- games on a canvas

pg('move-square', 'easy', 'Move the square', 'Make a page where I move a square around with the arrow keys.', [
  'A canvas 300 wide and 300 high with a filled square of 20 by 20; it starts with its top left corner at 140, 140',
  'Each press of an arrow key moves it 20 that way, and the canvas shows it there',
  'It cannot leave the canvas, so both numbers stay between 0 and 280',
  'x and y show where its top left corner is; Centre puts it back to 140, 140',
], { board: ['area', 'the canvas'], x: ['output', 'the left edge, just the number'], y: ['output', 'the top edge, just the number'], centre: ['button', 'Centre'] }, [
  ['Starts in the middle', num('x', 140), num('y', 140)],
  ['Right and left', press('ArrowRight', 2), num('x', 180), num('y', 140), press('ArrowLeft', 3), num('x', 120)],
  ['Up goes up, down goes down', press('ArrowUp'), num('y', 120), press('ArrowDown', 3), num('y', 180), num('x', 140)],
  ['The picture moves too', press('ArrowRight'), wait(100), changed('board'), press('ArrowDown'), wait(100), changed('board')],
  ['Stops at the right and bottom edge', press('ArrowRight', 12), num('x', 280), press('ArrowDown', 12), num('y', 280)],
  ['Stops at the left and top edge', press('ArrowLeft', 12), num('x', 0), press('ArrowUp', 12), num('y', 0), press('ArrowRight'), num('x', 20)],
  ['Centre', press('ArrowLeft', 2), press('ArrowUp', 2), wait(100), changed('board'), click('centre'), num('x', 140), num('y', 140), wait(100), changed('board')],
  ['The old square is wiped away', press('ArrowRight'), press('ArrowLeft'), wait(100), same('board')],
], `<canvas id="board" width="300" height="300"></canvas><p>x <span id="x">140</span> y <span id="y">140</span></p><button id="centre">Centre</button>`,
`const g = $('board').getContext('2d');
let x = 140, y = 140;
const draw = () => { g.clearRect(0, 0, 300, 300); g.fillStyle = '#c33'; g.fillRect(x, y, 20, 20); $('x').textContent = x; $('y').textContent = y; };
const keep = n => Math.min(280, Math.max(0, n));
addEventListener('keydown', e => {
  if (e.key === 'ArrowLeft') x = keep(x - 20); else if (e.key === 'ArrowRight') x = keep(x + 20);
  else if (e.key === 'ArrowUp') y = keep(y - 20); else if (e.key === 'ArrowDown') y = keep(y + 20); else return;
  e.preventDefault(); draw();
});
$('centre').onclick = () => { x = 140; y = 140; draw(); };
draw();`, [
  { what: 'leaves a trail', from: 'g.clearRect(0, 0, 300, 300); ', to: '' },
  { what: 'can leave the canvas to the right', from: 'x = keep(x + 20)', to: 'x = x + 20' },
]);

pg('snake', 'hard', 'Snake', 'Make a snake game.', [
  'A canvas with 20 by 20 squares; after Start the snake goes right from the middle of the board, about 6 squares each second, and the status says "Playing"',
  'The arrow keys turn it; turning straight back is ignored',
  'The first food lies 3 squares ahead of the snake, so it is eaten even when you press nothing; after that food comes at random places',
  'Each food adds 1 to the score and makes the snake longer',
  'Running into a wall or into itself ends the game: the status says "Game over" and nothing moves any more',
  'Start begins a new game with score 0',
], { board: ['area', 'the canvas'], start: ['button', 'Start'], score: ['output', 'the score, just the number'], status: ['output', '"Playing" or "Game over"'] }, [
  ['Nothing is over before it starts', num('score', 0), noText('status', 'game over')],
  ['It starts and moves', click('start'), text('status', 'playing'), wait(400), changed('board'), wait(400), changed('board')],
  ['The first food is eaten', click('start'), wait(1000), more('score', 0)],
  ['The wall ends it', click('start'), wait(3500), text('status', 'game over')],
  ['Nothing moves after the end', click('start'), wait(3500), changed('board'), wait(800), same('board')],
  ['Turning straight back is ignored', click('start'), wait(400), press('ArrowLeft'), wait(400), text('status', 'playing')],
  ['Turning works: up and round again lives longer', click('start'), wait(600), press('ArrowUp'), wait(600), press('ArrowLeft'), wait(1400), text('status', 'playing')],
  ['A new game starts at 0', click('start'), wait(3500), text('status', 'game over'), click('start'), text('status', 'playing'), num('score', 0), wait(1000), more('score', 0)],
], `<canvas id="board" width="300" height="300"></canvas><p>Score: <span id="score">0</span></p><p id="status">Press Start</p><button id="start">Start</button>`,
`const g = $('board').getContext('2d'), N = 20, S = 15;
let body = [], dir = [1, 0], next = [1, 0], food = null, score = 0, timer = null;
const has = (x, y) => body.some(b => b[0] === x && b[1] === y);
const draw = () => {
  g.fillStyle = '#fff'; g.fillRect(0, 0, 300, 300);
  g.fillStyle = '#c33'; g.fillRect(food[0] * S, food[1] * S, S - 1, S - 1);
  g.fillStyle = '#283'; for (const [x, y] of body) g.fillRect(x * S, y * S, S - 1, S - 1);
  $('score').textContent = score;
};
const step = () => {
  dir = next;
  const x = body[0][0] + dir[0], y = body[0][1] + dir[1];
  if (x < 0 || y < 0 || x >= N || y >= N || has(x, y)) { clearInterval(timer); $('status').textContent = 'Game over'; return; }
  body.unshift([x, y]);
  if (x === food[0] && y === food[1]) { score++; do food = [Math.floor(Math.random() * N), Math.floor(Math.random() * N)]; while (has(...food)); }
  else body.pop();
  draw();
};
$('start').onclick = () => {
  clearInterval(timer); body = [[10, 10], [9, 10], [8, 10]]; dir = next = [1, 0]; food = [13, 10]; score = 0;
  $('status').textContent = 'Playing'; draw(); timer = setInterval(step, 150);
};
const ways = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
addEventListener('keydown', e => { const w = ways[e.key]; if (!w) return; e.preventDefault(); if (w[0] !== -dir[0] || w[1] !== -dir[1]) next = w; });`, [
  { what: 'the score never moves', from: 'score++; do food', to: 'do food' },
  { what: 'the wall does not end it', from: 'x < 0 || y < 0 || x >= N || y >= N || has(x, y)', to: 'has(x, y)' },
]);

pg('catch', 'hard', 'Catch the apples', 'Make a game where apples fall down and I catch them with a basket using the arrow keys.', [
  'A canvas with a basket at the bottom, in the middle at the start; holding the left or right arrow key moves it, all the way to the side in 1 second or less',
  'After Start one apple falls at a time and takes about 1.5 seconds to come down; the first apple falls straight down the middle, the others at random places',
  'An apple that lands in the basket adds 1 to the score; one that is missed takes 1 of the 3 lives away',
  'With 0 lives the status says "Game over" and nothing moves any more; while it runs it says "Playing"',
  'Start begins a new game with score 0 and 3 lives',
], { board: ['area', 'the canvas'], start: ['button', 'Start'], score: ['output', 'the score, just the number'], lives: ['output', 'lives left, just the number'], status: ['output', '"Playing" or "Game over"'] }, [
  ['Starts', click('start'), text('status', 'playing'), num('score', 0), num('lives', 3), wait(300), changed('board')],
  ['The first apple is caught in the middle', click('start'), wait(2300), num('score', 1), num('lives', 3)],
  ['Moving away misses the first apple', click('start'), hold('ArrowLeft', 1000), wait(1300), num('score', 0), num('lives', 2)],
  ['The right key moves it too', click('start'), hold('ArrowRight', 1000), wait(1300), num('score', 0), num('lives', 2)],
  ['A new game puts all back' + OFF, click('start'), hold('ArrowLeft', 1000), wait(1300), num('lives', 2), click('start'), num('lives', 3), num('score', 0), wait(2300), num('score', 1), num('lives', 3)],
], `<canvas id="board" width="300" height="300"></canvas><p>Score: <span id="score">0</span> Lives: <span id="lives">3</span></p><p id="status">Press Start</p><button id="start">Start</button>`,
`const g = $('board').getContext('2d');
let bx = 150, ax = 150, ay = 0, score = 0, lives = 3, on = false, last = 0;
const keys = {};
const show = () => { $('score').textContent = score; $('lives').textContent = lives; };
const draw = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, 300, 300); g.fillStyle = '#852'; g.fillRect(bx - 25, 280, 50, 12); g.fillStyle = '#c33'; g.beginPath(); g.arc(ax, ay, 8, 0, 7); g.fill(); };
const step = t => {
  if (!on) return;
  const s = Math.min(0.1, (t - last) / 1000); last = t;
  if (keys.ArrowLeft) bx = Math.max(25, bx - 260 * s);
  if (keys.ArrowRight) bx = Math.min(275, bx + 260 * s);
  ay += 200 * s;
  if (ay >= 280) {
    if (Math.abs(ax - bx) <= 30) score++; else lives--;
    show(); ay = 0; ax = 15 + Math.random() * 270;
    if (lives <= 0) { on = false; $('status').textContent = 'Game over'; }
  }
  draw(); requestAnimationFrame(step);
};
$('start').onclick = () => { const was = on; bx = 150; ax = 150; ay = 0; score = 0; lives = 3; on = true; last = performance.now(); show(); $('status').textContent = 'Playing'; if (!was) requestAnimationFrame(step); };
addEventListener('keydown', e => { if (e.key.startsWith('Arrow')) { keys[e.key] = true; e.preventDefault(); } });
addEventListener('keyup', e => { keys[e.key] = false; });`, [
  { what: 'every apple counts as caught', from: 'Math.abs(ax - bx) <= 30', to: 'true' },
  { what: 'the right key does nothing', from: 'if (keys.ArrowRight) bx = Math.min(275, bx + 260 * s);', to: '' },
]);

pg('jump', 'hard', 'Jump over the box', 'Make a jumping game like the dinosaur game in Chrome when there is no internet.', [
  'A canvas with a runner on the left; after Start boxes come from the right and the status says "Playing"',
  'The first box reaches the runner between 2 and 3 seconds after Start',
  'The space key makes the runner jump, for less than 1 second',
  'Touching a box ends the game: the status says "Game over" and nothing moves any more',
  'The score goes up by 1 every second while the game runs, and stands still after the end',
  'Start begins a new game with score 0',
], { board: ['area', 'the canvas'], start: ['button', 'Start'], score: ['output', 'the seconds survived, just the number'], status: ['output', '"Playing" or "Game over"'] }, [
  ['Starts', click('start'), text('status', 'playing'), num('score', 0), wait(300), changed('board')],
  ['The score goes up', click('start'), wait(1600), more('score', 0), less('score', 3), text('status', 'playing')],
  ['Not jumping ends it', click('start'), wait(4000), text('status', 'game over')],
  ['It stands still after the end', click('start'), wait(4000), text('status', 'game over'), changed('board'), changed('score'), wait(1500), same('board'), same('score')],
  ['A jump too early does not help', click('start'), wait(300), press(' '), wait(3700), text('status', 'game over')],
  ['A new game', click('start'), wait(4000), text('status', 'game over'), click('start'), text('status', 'playing'), num('score', 0), wait(1500), text('status', 'playing')],
], `<canvas id="board" width="500" height="150"></canvas><p>Score: <span id="score">0</span></p><p id="status">Press Start</p><button id="start">Start</button>`,
`const g = $('board').getContext('2d');
let on = false, y = 0, vy = 0, box = 0, began = 0, last = 0;
const draw = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, 500, 150); g.fillStyle = '#333'; g.fillRect(40, 110 - y, 20, 30); g.fillStyle = '#c33'; g.fillRect(box, 120, 18, 20); g.fillRect(0, 140, 500, 2); };
const step = t => {
  if (!on) return;
  const s = Math.min(0.1, (t - last) / 1000); last = t;
  vy -= 900 * s; y = Math.max(0, y + vy * s); if (y === 0) vy = 0;
  box -= 180 * s; if (box < -20) box = 500 + Math.random() * 200;
  $('score').textContent = Math.max(0, Math.floor((t - began) / 1000));
  draw();
  if (box < 60 && box + 18 > 40 && y < 20) { on = false; $('status').textContent = 'Game over'; return; }
  requestAnimationFrame(step);
};
$('start').onclick = () => { const was = on; on = true; y = 0; vy = 0; box = 500; began = last = performance.now(); $('score').textContent = 0; $('status').textContent = 'Playing'; if (!was) requestAnimationFrame(step); };
addEventListener('keydown', e => { if (e.key === ' ' && on) { e.preventDefault(); if (y === 0) vy = 330; } });`, [
  { what: 'touching a box does not end it', from: 'y < 20)', to: 'y < -1)' },
  { what: 'the score never moves', from: "$('score').textContent = Math.max(0, Math.floor((t - began) / 1000));", to: '' },
]);

export const TASKS: readonly Task[] = tasks;
