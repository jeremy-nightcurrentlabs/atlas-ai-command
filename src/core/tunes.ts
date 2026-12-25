// The notes of a few tunes everybody knows, all old enough to belong to everyone. A small model knows roughly how they go and
// gets single notes and lengths wrong, so they are written down here once and checked by test/know-how.test.ts: every bar is
// full, every note is in its key. Written as the "play-tune" sheet reads them: name and octave, ":" and the beats (1 if left
// out), "|" between bars. Leave a tune out rather than have it wrong.

export type Tune = { name: string; title: string; from: string; bar: number; bpm: number; key: string; parts: { words: string; notes: string }[]; also?: { words: string; notes: string } };

export const TUNES: Tune[] = [
  { name: 'jingle-bells', title: 'Jingle Bells', from: 'James Pierpont, 1857', bar: 4, bpm: 190, key: 'C', parts: [
    { words: 'Chorus: Jingle bells, jingle bells, jingle all the way. Oh what fun it is to ride in a one-horse open sleigh, hey!', notes: 'E4 E4 E4:2 | E4 E4 E4:2 | E4 G4 C4:1.5 D4:0.5 | E4:4 | F4 F4 F4:1.5 F4:0.5 | F4 E4 E4 E4:0.5 E4:0.5 | E4 D4 D4 E4 | D4:2 G4:2' },
    { words: 'Chorus, second half: the same words, ending on "sleigh".', notes: 'E4 E4 E4:2 | E4 E4 E4:2 | E4 G4 C4:1.5 D4:0.5 | E4:4 | F4 F4 F4:1.5 F4:0.5 | F4 E4 E4 E4:0.5 E4:0.5 | G4 G4 F4 D4 | C4:4' },
  ], also: { words: 'The verse, if it is wanted too, comes before the chorus: Dashing through the snow, in a one-horse open sleigh, over the fields we go, laughing all the way. Bells on bobtail ring, making spirits bright, what fun it is to ride and sing a sleighing song tonight, oh!', notes: 'G3 E4 D4 C4 | G3:3 G3:0.5 G3:0.5 | G3 E4 D4 C4 | A3:4 | A3 F4 E4 D4 | B3:4 | G4 G4 F4 D4 | E4:4 | G3 E4 D4 C4 | G3:4 | G3 E4 D4 C4 | A3:3 A3 | A3 F4 E4 D4 | G4 G4 G4 G4 | A4 G4 F4 D4 | C4:2 G4:2' } },
  { name: 'silent-night', title: 'Silent Night', from: 'Franz Xaver Gruber, 1818', bar: 3, bpm: 100, key: 'C', parts: [
    { words: 'Silent night, holy night, all is calm, all is bright,', notes: 'G4:1.5 A4:0.5 G4 | E4:3 | G4:1.5 A4:0.5 G4 | E4:3 | D5:2 D5 | B4:3 | C5:2 C5 | G4:3' },
    { words: 'round yon virgin mother and child, holy infant so tender and mild,', notes: 'A4:2 A4 | C5:1.5 B4:0.5 A4 | G4:1.5 A4:0.5 G4 | E4:3 | A4:2 A4 | C5:1.5 B4:0.5 A4 | G4:1.5 A4:0.5 G4 | E4:3' },
    { words: 'sleep in heavenly peace, sleep in heavenly peace.', notes: 'D5:2 D5 | F5:1.5 D5:0.5 B4 | C5:3 | E5:3 | C5:2 G4 | E4:3 | G4:1.5 F4:0.5 D4 | C4:3' } ] },
  { name: 'we-wish-you-a-merry-christmas', title: 'We Wish You a Merry Christmas', from: 'English, traditional', bar: 3, bpm: 150, key: 'G', parts: [
    { words: 'We wish you a merry Christmas (three times) and a happy new year. Starts on the last beat of a bar.', notes: 'D4 | G4 G4:0.5 A4:0.5 G4:0.5 F#4:0.5 | E4 E4 E4 | A4 A4:0.5 B4:0.5 A4:0.5 G4:0.5 | F#4 D4 D4 | B4 B4:0.5 C5:0.5 B4:0.5 A4:0.5 | G4 E4 D4:0.5 D4:0.5 | E4 A4 F#4 | G4:2' },
    { words: 'Good tidings we bring to you and your kin, good tidings for Christmas and a happy new year.', notes: 'D4 | G4 G4 G4 | F#4:2 F#4 | G4 F#4 E4 | D4:2 A4 | B4 A4 G4 | D5 D4 D4:0.5 D4:0.5 | E4 A4 F#4 | G4:2' } ] },
  { name: 'deck-the-halls', title: 'Deck the Halls', from: 'Welsh, traditional (Nos Galan)', bar: 4, bpm: 150, key: 'C', parts: [
    { words: 'Deck the halls with boughs of holly, fa la la la la, la la la la. (Play this part twice.)', notes: 'G4:1.5 F4:0.5 E4 D4 | C4 D4 E4 C4 | D4:0.5 E4:0.5 F4:0.5 D4:0.5 E4:1.5 D4:0.5 | C4 B3 C4:2' },
    { words: 'Don we now our gay apparel, fa la la, la la la, la la la.', notes: 'D4:1.5 E4:0.5 F4 D4 | E4:1.5 F4:0.5 G4 D4 | E4:0.5 F#4:0.5 G4 A4:0.5 B4:0.5 C5 | B4 A4 G4:2' },
    { words: 'Troll the ancient Yuletide carol, fa la la la la, la la la la.', notes: 'G4:1.5 F4:0.5 E4 D4 | C4 D4 E4 C4 | A4:0.5 A4:0.5 A4:0.5 A4:0.5 G4:1.5 F4:0.5 | E4 D4 C4:2' } ] },
  { name: 'joy-to-the-world', title: 'Joy to the World', from: 'Lowell Mason, 1839', bar: 4, bpm: 170, key: 'C', parts: [
    { words: 'Joy to the world, the Lord is come, let earth receive her King.', notes: 'C5:2 B4:1.5 A4:0.5 | G4:3 F4 | E4:2 D4:2 | C4:3 G4 | A4:3 A4 | B4:3 B4 | C5:3 C5' },
    { words: 'Let every heart prepare him room, and heaven and nature sing, and heaven and nature sing,', notes: 'C5 B4 A4 G4 | G4:1.5 F4:0.5 E4 C5 | C5 B4 A4 G4 | G4:1.5 F4:0.5 E4 E4 | E4 E4 E4 E4:0.5 F4:0.5 | G4:3 F4:0.5 E4:0.5 | D4 D4 D4 D4:0.5 E4:0.5' },
    { words: 'and heaven, and heaven and nature sing.', notes: 'F4:3 E4:0.5 D4:0.5 | C4 C5:2 A4 | G4:1.5 F4:0.5 E4 F4 | E4:2 D4:2 | C4:4' } ] },
  { name: 'ode-to-joy', title: 'Ode to Joy', from: 'Ludwig van Beethoven, 1824', bar: 4, bpm: 130, key: 'C', parts: [
    { words: 'First line, played twice with two endings.', notes: 'E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4:1.5 D4:0.5 D4:2 | E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:1.5 C4:0.5 C4:2' },
    { words: 'Middle, then the first line once more.', notes: 'D4 D4 E4 C4 | D4 E4:0.5 F4:0.5 E4 C4 | D4 E4:0.5 F4:0.5 E4 D4 | C4 D4 G3:2 | E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:1.5 C4:0.5 C4:2' } ] },
  { name: 'twinkle-twinkle', title: 'Twinkle, Twinkle, Little Star', from: 'French, 1761 (Ah! vous dirai-je, maman)', bar: 4, bpm: 110, key: 'C', parts: [
    { words: 'Twinkle, twinkle, little star, how I wonder what you are.', notes: 'C4 C4 G4 G4 | A4 A4 G4:2 | F4 F4 E4 E4 | D4 D4 C4:2' },
    { words: 'Up above the world so high, like a diamond in the sky. (Then the first part again.)', notes: 'G4 G4 F4 F4 | E4 E4 D4:2 | G4 G4 F4 F4 | E4 E4 D4:2' } ] },
  { name: 'happy-birthday', title: 'Happy Birthday to You', from: 'Mildred and Patty Hill, 1893', bar: 3, bpm: 110, key: 'C', parts: [
    { words: 'Happy birthday to you (twice), happy birthday dear ..., happy birthday to you. Starts on the last beat of a bar.', notes: 'G4:0.75 G4:0.25 | A4 G4 C5 | B4:2 G4:0.75 G4:0.25 | A4 G4 D5 | C5:2 G4:0.75 G4:0.25 | G5 E5 C5 | B4 A4 F5:0.75 F5:0.25 | E5 C5 D5 | C5:2' } ] },
  { name: 'frere-jacques', title: 'Frère Jacques (Brother John)', from: 'French, traditional', bar: 4, bpm: 120, key: 'C', parts: [
    { words: 'Frère Jacques, Frère Jacques, dormez-vous, dormez-vous?', notes: 'C4 D4 E4 C4 | C4 D4 E4 C4 | E4 F4 G4:2 | E4 F4 G4:2' },
    { words: 'Sonnez les matines, sonnez les matines, ding dang dong, ding dang dong.', notes: 'G4:0.5 A4:0.5 G4:0.5 F4:0.5 E4 C4 | G4:0.5 A4:0.5 G4:0.5 F4:0.5 E4 C4 | C4 G3 C4:2 | C4 G3 C4:2' } ] },
  { name: 'mary-had-a-little-lamb', title: 'Mary Had a Little Lamb', from: 'American, 1830s', bar: 4, bpm: 120, key: 'C', parts: [
    { words: 'Mary had a little lamb, little lamb, little lamb, Mary had a little lamb, its fleece was white as snow.', notes: 'E4 D4 C4 D4 | E4 E4 E4:2 | D4 D4 D4:2 | E4 G4 G4:2 | E4 D4 C4 D4 | E4 E4 E4 E4 | D4 D4 E4 D4 | C4:4' } ] },
  { name: 'london-bridge', title: 'London Bridge Is Falling Down', from: 'English, traditional', bar: 4, bpm: 120, key: 'C', parts: [
    { words: 'London Bridge is falling down, falling down, falling down, London Bridge is falling down, my fair lady.', notes: 'G4:1.5 A4:0.5 G4 F4 | E4 F4 G4:2 | D4 E4 F4:2 | E4 F4 G4:2 | G4:1.5 A4:0.5 G4 F4 | E4 F4 G4:2 | D4:2 G4:2 | E4 C4:3' } ] },
];

/** A tune as the sheet a model reads: ready to copy into a page. */
export function tuneSheet(t: Tune): string {
  const first = t.parts[0].notes.replace(/\|/g, '').split(/\s+/).filter(Boolean).slice(0, 7).map(n => n.split(':')[0]).join(' ');
  return [`${t.title}: the correct notes`, `${t.from}. ${t.bar} beats in a bar, about ${t.bpm} beats a minute${t.key === 'C' ? '' : `, in ${t.key} major`}.`,
    'Copy the notes exactly as they stand; do not change any from memory. They are played by playTune of how_to "play-tune". A note is name and octave, then ":" and its beats (1 when left out); "|" stands between bars.',
    '\n```js', 'const TUNE = [', ...t.parts.flatMap(p => [`  // ${p.words}`, `  '${p.notes}',`]), `].join(' ');`,
    ...(t.also ? [`// ${t.also.words}`, `const VERSE = '${t.also.notes}';`] : []), `// playTune(TUNE, ${t.bpm});`, '```',
    `\nTo check: the first notes must be ${first}.`].join('\n');
}

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** "F#4" as a number, one for each key of a piano. null: not a note. */
const pitch = (n: string) => { const m = /^([A-G])(#|b)?(\d)/.exec(n); return m ? STEP[m[1]] + (m[2] === '#' ? 1 : m[2] ? -1 : 0) + 12 * Number(m[3]) : null; };
const written = (s: string) => s.replace(/\|/g, ' ').split(/\s+/).filter(Boolean).map(n => n.split(':')[0]);
export type Compared = { tune: Tune; same: number; of: number; wrong: { at: number; plays: string; is: string }[] };
/** What a page played, held against the tunes above, in whatever key and octave. null: it is like none of them, or too short to say.
 *  A tune may be played in part or more than once, so only what was played is compared. */
export function compareTune(played: string[]): Compared | null {
  const got = played.map(n => ({ name: n.split(' ')[0], p: pitch(n) })).filter((n): n is { name: string; p: number } => n.p !== null).slice(0, 80);
  if (got.length < 10) return null;
  let best: Compared | null = null;
  for (const tune of TUNES) {
    const parts = tune.parts.map(p => written(p.notes)), whole = parts.flat(), verse = tune.also ? written(tune.also.notes) : [];
    const starts = [whole, ...parts.map((_, i) => parts.slice(i).flat()), ...(verse.length ? [[...verse, ...whole]] : [])];
    for (const start of starts) {
      const want: string[] = []; while (want.length < got.length + 12) want.push(...(want.length ? whole : start));
      const w = want.map(n => pitch(n)!), shifts = new Map<number, number>();
      for (let i = 0; i < Math.min(12, got.length); i++) { const d = got[i].p - w[i]; shifts.set(d, (shifts.get(d) ?? 0) + 1); }
      for (const [shift] of [...shifts].sort((a, b) => b[1] - a[1]).slice(0, 2)) {
        // The fewest notes that were changed, left out or put in, with the end of the tune left free.
        const n = got.length, m = w.length, cost = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, k) => (i ? (k ? 0 : i) : k)));
        for (let i = 1; i <= n; i++) for (let k = 1; k <= m; k++) cost[i][k] = Math.min(cost[i - 1][k - 1] + (got[i - 1].p - w[k - 1] === shift ? 0 : 1), cost[i - 1][k] + 1, cost[i][k - 1] + 1);
        let k = cost[n].indexOf(Math.min(...cost[n])), i = n; const faults = cost[n][k]; if (best && n - faults <= best.same) continue;
        const wrong: Compared['wrong'] = [], here = (k: number) => { const p = w[k] + shift; return `${['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][((p % 12) + 12) % 12]}${Math.floor(p / 12)}`; };
        while (i > 0 || k > 0) {
          const hit = i > 0 && k > 0 && got[i - 1].p - w[k - 1] === shift;
          if (i > 0 && k > 0 && cost[i][k] === cost[i - 1][k - 1] + (hit ? 0 : 1)) { if (!hit) wrong.unshift({ at: i, plays: got[i - 1].name, is: here(k - 1) }); i--; k--; }
          else if (i > 0 && cost[i][k] === cost[i - 1][k] + 1) { wrong.unshift({ at: i, plays: got[i - 1].name, is: '' }); i--; }
          else { wrong.unshift({ at: i + 1, plays: '', is: here(k - 1) }); k--; }
        }
        best = { tune, same: n - faults, of: n, wrong };
      }
    }
  }
  return best && best.same >= best.of * 0.6 ? best : null;
}
/** The comparison in words. */
export function tuneSays(c: Compared): string {
  if (!c.wrong.length) return `They are the notes of ${c.tune.title}: all ${c.of} agree.`;
  const some = c.wrong.slice(0, 3).map(w => (w.plays && w.is ? `note ${w.at} is ${w.plays} and should be ${w.is}` : w.plays ? `note ${w.at} (${w.plays}) is one too many` : `before note ${w.at} the note ${w.is} is missing`));
  return `Compared with ${c.tune.title}, ${c.wrong.length} of ${c.of} notes are wrong: ${some.join('; ')}${c.wrong.length > 3 ? '; and more' : ''}. how_to "tune-${c.tune.name}" has the right notes: copy them exactly`;
}
