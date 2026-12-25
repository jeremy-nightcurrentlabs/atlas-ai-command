// The table of the page models.html: every model in Atlas's own list, and what Atlas says about it for a few kinds of PC.
// Nothing is worked out here. Atlas's own code (src/core/catalog.ts) is asked, as its Models screen asks it, about each pretend PC.
// Node.js 22.18 or newer can read that file as it is. The list is only read, and nothing is written or fetched.
import { Catalog } from '../../src/core/catalog.ts';

export const CARDS = [0, 6, 8, 12, 16, 24], MEMORY = [16, 32, 64], START = { card: 8, memory: 32 };
// The words are those of FIT in src/ui/models.js. test/models.test.mjs says when they no longer are.
export const FIT = { great: 'Runs well', ok: 'Fits, only just', shared: 'Shares card and memory', mixed: 'Slower, uses memory too', slow: 'Slow, no graphics card', no: 'Too big for this computer' };

/** A PC with nothing else on its graphics card. */
export const pc = (card, memory) => ({ gpu: { found: card > 0, name: card ? 'card' : 'none', totalMb: card * 1024, otherProgramsMb: 0, exact: true }, ramMb: memory * 1024, ramFreeMb: memory * 512, cpu: { name: '', cores: 8 }, diskFreeMb: 1e6, system: '' });

/** What Atlas's Models screen would get for this PC, with the settings that Atlas starts with. */
export async function ask(card, memory) {
  const nowhere = '/no-such-folder', c = new Catalog({ store: { getSetting: (k, start) => start }, paths: { root: nowhere, models: nowhere }, gpu: {}, brains: { list: () => [] }, atlasLoadedMb: () => 0, allowed: () => false });
  c.hardware = async () => pc(card, memory);
  const l = await c.list(); if (!l.models.length) throw new Error('models.mjs: Atlas\'s list of models could not be read');
  return l;
}

// Counted as Atlas counts (bytes() in src/ui/util.js), and always in GB, which the other languages can write their own way.
const memory = mb => `${(mb / 1024).toFixed(1)} GB`, size = b => memory(b / 1024 ** 2);
const word = v => (v.fit === 'mixed' && v.experts ? 'shared' : v.fit);

const asked = []; for (const c of CARDS) for (const m of MEMORY) asked.push(await ask(c, m));
const start = CARDS.indexOf(START.card) * MEMORY.length + MEMORY.indexOf(START.memory);
/** One line for each model: the different answers, and which of them each PC gets (cards first, then memory). */
export const updatedAt = asked[0].updatedAt, rows = asked[0].models.map((m, i) => {
  const answers = [], at = asked.map(a => {
    const x = a.models[i], v = x.variants.find(v => v.file === x.best), fit = word(v); if (!FIT[fit]) throw new Error(`models.mjs: Atlas has a verdict that this page does not know: ${fit}`);
    const s = [fit, size(v.downloadBytes), memory(v.needMb)].join('|'); if (!answers.includes(s)) answers.push(s); return answers.indexOf(s);
  });
  return { ...m, answers, at, least: Math.min(...m.variants.map(v => v.downloadBytes)) };
}).sort((a, b) => a.least - b.least);

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]), name = s => `<code class="plain">${esc(s)}</code>`;
const line = r => {
  const [fit, download, need] = r.answers[r.at[start]].split('|');
  const what = r.kind === 'picture' ? 'Pictures' : r.kind === 'video' ? 'Videos' : r.readsPictures ? 'Text, reads pictures' : 'Text';
  const licence = r.licence === 'not stated' ? 'Not stated' : r.licence === 'other' ? 'Its own' : name(r.licence);
  return `<tr data-kind="${r.kind}" data-answers="${esc(r.answers.join(';'))}" data-at="${r.at.join(' ')}"><th scope="row">${name(r.name)}${r.untried ? ' <span class="state standin">Not tried by us</span>' : ''}</th><td><span class="state fit-${fit}">${FIT[fit]}</span></td><td>${what}</td><td><span data-size="">${download}</span></td><td><span data-size="">${need}</span></td><td>${licence}${r.terms ? ' <span class="state planned">Limits for business</span>' : ''}</td></tr>`;
};
const table = l => `<div class="table"><table class="stack"><thead><tr>${['Model', 'On this PC', 'For', 'Download', 'Graphics memory', 'License'].map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>\n${l.map(line).join('\n')}\n</tbody></table></div>`;
const pick = (key, label, options) => `<label>${label}<select name="${key}" autocomplete="off">${options.map(([v, n, on]) => `<option value="${v}"${on ? ' selected' : ''}>${n}</option>`).join('')}</select></label>`;

const parts = {
  date: () => `<time datetime="${updatedAt.slice(0, 10)}">${new Date(updatedAt).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' })}</time>`,
  choose: () => `<form class="choose js-only" id="models-choose" data-cards="${CARDS.join(' ')}" data-memory="${MEMORY.join(' ')}">${pick('card', 'Graphics memory in GB', CARDS.map(n => [n, n || 'None', n === START.card]))}${pick('memory', 'Ordinary memory in GB', MEMORY.map(n => [n, n, n === START.memory]))}${pick('kind', 'Kind of model', [['all', 'All'], ['text', 'Text'], ['picture', 'Pictures'], ['video', 'Videos']])}<label class="tick"><input type="checkbox" name="fits" autocomplete="off"><span>Hide models that are too big</span></label><p role="status"></p></form>
<p class="no-js">The table is for a graphics card with ${name(START.card + ' GB')} and a PC with ${name(START.memory + ' GB')} of ordinary memory.</p>`,
  table: () => table(rows.filter(r => !r.abliterated)),
  abliterated: () => table(rows.filter(r => r.abliterated)),
};
/** The parts of the page: {{models.date}}, {{models.choose}}, {{models.table}} and {{models.abliterated}}. */
export const models = part => parts[part]?.() ?? `{{models.${part}}}`;
