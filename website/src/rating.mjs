// The rating of Atlas on privacyratings.com. The website loads nothing from other places, so the badges are files of its own in
// assets/badges/, exactly as Privacy Ratings draws them, and the numbers are in src/rating.json. src/refresh.mjs fetches both when GitHub
// builds the website, so the grade and the place in the list stay right by themselves, also when they get worse.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { badgeText } from './badges.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), FILE = path.join(here, 'rating.json'), DIR = path.join(here, '../assets/badges');
const HOME = 'https://privacyratings.com', KIND = 'ai-assistants', NAME = 'atlas-ai-command';
export const RATING = `${HOME}/${KIND}/${NAME}/`;
const FILES = { privacy: '', 'privacy-card': '-card', 'privacy-card-dark': '-card-dark' };

export async function fetchRating() {
  try {
    const get = async u => { const r = await fetch(HOME + u, { signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(`${u} answered ${r.status}`); return r; };
    const { entries } = await (await get('/api/ratings.json')).json(), all = entries.filter(x => x.category === KIND && Number.isInteger(x.score) && /^[A-F][+-]?$/.test(x.grade)), own = all.find(x => x.slug === NAME);
    if (!own?.answers) throw new Error('Atlas is not in the list');
    // The page has one row for each question. With other questions than these, it needs a new row first.
    const known = Object.keys(JSON.parse(fs.readFileSync(FILE, 'utf8')).answers), missing = known.filter(k => !own.answers[k]);
    if (missing.length) throw new Error(`the questions have changed, ${missing.join(' and ')} is not there`);
    const pictures = await Promise.all(Object.entries(FILES).map(async ([f, end]) => { const s = await (await get(`/badge/${KIND}/${NAME}${end}.svg`)).text(); if (!badgeText(s)?.includes(`${own.score} out of 100`)) throw new Error(`the badge ${f} is not a plain drawing of this score`); return [f, s]; }));
    for (const [f, s] of pictures) fs.writeFileSync(path.join(DIR, f + '.svg'), s);
    const list = all.sort((a, b) => b.score - a.score || (b === own) - (a === own) || a.name.localeCompare(b.name)).map(x => [x.name.slice(0, 40), x.grade, x.score]);
    fs.writeFileSync(FILE, JSON.stringify({ day: new Date().toISOString().slice(0, 10), grade: own.grade, score: own.score, answers: Object.fromEntries(Object.entries(own.answers).map(([k, v]) => [k, v.answer ?? v])), list }) + '\n');
    console.log(`Privacy rating: ${own.grade}, ${own.score}`);
  } catch (e) { console.log(`Privacy rating: ${e.message}. The one from ${JSON.parse(fs.readFileSync(FILE, 'utf8')).day} stays.`); }
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** What the pages say. day: a function that writes a date. The elements with data-n and data-names are not translated. */
export function rating({ day, problem }) {
  const r = JSON.parse(fs.readFileSync(FILE, 'utf8')), own = 'Atlas AI Command', n = x => `<bdi data-n>${esc(x)}</bdi>`, names = l => `<bdi data-names="${esc(l.join('|'))}">${esc(new Intl.ListFormat('en').format(l))}</bdi>`;
  const best = Math.max(...r.list.map(x => x[2])), top = r.score === best, tied = r.list.filter(x => x[2] === r.score && x[0] !== own).map(x => x[0]);
  const yes = Object.values(r.answers).filter(x => x === 'yes').length, count = Object.values(r.answers).filter(x => /^(yes|no|partial)$/.test(x)).length;
  const alt = `Atlas AI Command privacy rating: ${r.grade} (${r.score}/100)`;
  for (const f of Object.keys(FILES)) if (!badgeText(fs.readFileSync(path.join(DIR, f + '.svg'), 'utf8'))?.includes(`${r.score} out of 100`)) problem(`assets/badges/${f}.svg does not show the score of src/rating.json`);
  const place = !top ? `Atlas has ${n(r.score)} of 100 points on Privacy Ratings, which rates ${n(r.list.length)} AI assistants by the same questions.`
    : tied.length ? `Of the ${n(r.list.length)} AI assistants on Privacy Ratings, none has a higher score than Atlas. It shares first place with ${names(tied)}.`
      : `Of the ${n(r.list.length)} AI assistants on Privacy Ratings, Atlas has the highest score.`;
  const card = `<a class="rating-card" href="${RATING}"><picture><source srcset="/assets/badges/privacy-card.svg" media="(prefers-color-scheme: light)" data-day><img src="/assets/badges/privacy-card-dark.svg" alt="${alt}" width="280" height="64"></picture></a>`;
  return {
    score: n(r.score), grade: n(r.grade), count: n(r.list.length), yes: n(yes), questions: n(count), day: `<time datetime="${r.day}">${day(r.day)}</time>`, place, card,
    head: !top ? 'How private is it?' : tied.length ? 'Joint top score for privacy' : 'Top score for privacy',
    small: `<a class="rated" href="${RATING}"><img src="/assets/badges/privacy.svg" alt="${alt}" width="191" height="20" loading="lazy"></a>`,
    table: `<div class="table"><table><thead><tr><th scope="col">AI assistant</th><th scope="col">Grade</th><th scope="col">Points of 100</th></tr></thead><tbody>${r.list.map(([a, g, s]) => `<tr${a === own ? ' class="own"' : ''}><th scope="row">${n(a)}</th><td>${n(g)}</td><td>${n(s)}</td></tr>`).join('')}</tbody></table></div>`,
    answer: k => ({ yes: 'Yes', no: 'No', partial: 'Partly' })[r.answers[k]] ?? (problem(`src/rating.json has no answer for ${k}`), ''),
  };
}
