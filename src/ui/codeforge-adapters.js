// CodeForge Adapters: the add-ons on this PC, their versions and test results, and turning them on for a brain. The rules are in the core
// (core/parts/adapters.ts): what this screen does not offer, the core refuses as well.
import { h, swap, api, act, toast, confirmBox, bytes, num, when } from './util.js';
import { icon } from './icons.js';
import { prepare } from './codeforge-benchmarks.js';

export const ready = true;
const SETUPS = [['stock', 'Without anything'], ['runtime', 'With CodeForge Runtime'], ['adapter', 'With the adapter'], ['both', 'With both']];
const VERDICT = { better: ['go', 'Better'], worse: ['stop', 'Worse'], unclear: ['finish', 'No clear difference'], 'too-small': ['finish', 'Too few tasks to tell'] };
const EVENT = { added: 'Added', on: 'Turned on', off: 'Turned off', back: 'Went back to it', deleted: 'Deleted', stopped: 'Turned off by Atlas' };
let el, data = null, error = '', isOn = false, busy = '', asked = 0;
const picked = new Map(), open = new Set();       // what is chosen and unfolded, so that drawing the screen again does not lose it

export function init(box, live) { el = box; let seen = ''; live.on('state', st => { const k = JSON.stringify((st.brains || []).map(b => [b.id, b.name, b.config?.lora?.id])); if (k !== seen) { seen = k; if (isOn && el.offsetParent) load(); } }); }
export function show(on) { isOn = on; if (on) return load(); else { data = null; swap(el); } }

export async function review({ref, brainId, strength}) {
  const key = ref.replace('@', '-');
  picked.set(key, {brain: brainId, strength});
  await load();
  const target = el.querySelector(`[data-key="ad-on-${CSS.escape(key)}"]`);
  if (!target || target.disabled) return toast('Check that this version and model are still available and the adapter is off.', true);
  target.closest('li').scrollIntoView({block:'center'});
  target.focus({preventScroll:true});
}
const changed = () => el.dispatchEvent(new CustomEvent('adapter-change',{bubbles:true}));

async function load() {
  const mine = ++asked;
  try { const d = await api('/api/adapters'); if (mine !== asked) return; data = d; error = ''; } catch (e) { if (mine !== asked) return; error = e.message; }
  render();
}
const send = (btn, path, opts, done) => act(btn, async () => { data = await api(`/api/adapters${path}`, opts); asked++; render(); changed(); toast(done); });
const percent = n => `${num(n * 100)}%`;
const nameOf = id => data.brains.find(b => b.id === id)?.name ?? '';

async function take(file, to) {
  if (!/\.gguf$/i.test(file.name)) { toast('This is not an adapter that Atlas can use. It takes adapters of the kind LoRA, as a .gguf file.', true); return; }
  busy = file.name; render();
  try {
    const { id } = await api('/api/adapters/import', { method: 'POST', body: { name: '', bytes: file.size, ...(to ? { to } : {}) } });
    const out = await api(`/api/adapters/import/${id}`, { method: 'POST', file, noPin: true });
    data = out.view; asked++; changed(); toast(`Added ${out.added.name}, version ${out.added.version}. It is off.`);
  } catch (e) { toast(e.message, true); }
  busy = ''; render();
}
function choose(key, words, to) {
  const file = h('input', { type: 'file', accept: '.gguf', hidden: true, 'aria-label': words });
  file.addEventListener('change', () => { if (file.files[0]) take(file.files[0], to); });
  return [file, h('button', { type: 'button', class: to ? 'btn small' : 'btn primary', 'data-key': key, disabled: !!busy, onclick: () => file.click() }, icon('upload', 15), h('span', { text: words }))];
}
function fold(key, title, ...inside) {
  const d = h('details', { class: 'tech', open: open.has(key) }, h('summary', { 'data-key': key, text: title }), inside);
  d.addEventListener('toggle', () => { if (d.open) open.add(key); else open.delete(key); }); return d;
}

function table(s) {
  const kinds = [...new Set(SETUPS.flatMap(([k]) => Object.keys(s.setups[k]?.byCategory ?? {})))].sort(), said = s.finished ? VERDICT[s.against?.adapter?.verdict] : null, a = s.against?.adapter;
  return h('div', { class: 'adapter-score' },
    h('p', { class: 'row-sub' }, h('span', { class: `pill ${said ? said[0] : 'grey'}`, text: said ? said[1] : 'Not finished' }), ' ', h('span', { text: `${s.brainName}, strength ${percent(s.strength)}, ${when(s.at)}` })),
    a && s.finished ? h('p', { class: 'row-sub', text: `Tasks: ${num(s.tasks)}. Solved only with the adapter: ${num(a.gained)}. Solved only without it: ${num(a.lost)}.` }) : null,
    h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, ['Setup', 'Solved', 'At the first try', 'Tokens for each try', 'Seconds for each try', ...kinds].map(t => h('th', { scope: 'col', text: t })))),
      h('tbody', {}, SETUPS.filter(([k]) => s.setups[k]).map(([k, words]) => { const x = s.setups[k]; return h('tr', {}, h('th', { scope: 'row', text: words }), h('td', { class: 'fig', text: `${num(x.solved)}/${num(x.of)}` }), h('td', { class: 'fig', text: num(x.firstTry) }), h('td', { class: 'fig', text: num(x.tokens) }), h('td', { class: 'fig', text: num(x.seconds) }),
        kinds.map(c => h('td', { class: 'fig', text: x.byCategory?.[c] ? `${num(x.byCategory[c].solved)}/${num(x.byCategory[c].of)}` : '' }))); })))));
}

function version(a, v) {
  const key = `${a.id}-${v.version}`, on = data.brains.filter(b => b.active?.id === a.id && b.active.version === v.version), fit = data.brains.filter(b => v.fits.includes(b.id));
  const good = Object.values(v.passed).some(l => l.length), p = picked.get(key) ?? {}, brain = fit.find(b => b.id === p.brain) ?? fit.find(b => v.passed[b.id]?.length) ?? fit[0];
  const strength = p.strength ?? (brain && (v.passed[brain.id].includes(1) ? 1 : v.passed[brain.id][0])) ?? 1, may = !!brain && v.passed[brain.id].includes(strength), now = brain?.active;
  const same = now?.id === a.id && now.version === v.version && now.strength === strength, back = now?.id === a.id && now.version > v.version;
  const pick = (id, label, list, value, words, set) => { const sel = h('select', { id, 'data-key': id }, list.map(x => h('option', { value: String(x), selected: x === value, text: words(x) }))); sel.addEventListener('change', () => { picked.set(key, { brain: brain.id, strength, ...set(sel.value) }); render(); }); return h('div', { class: 'field' }, h('label', { for: id, text: label }), sel); };
  const go = h('button', { type: 'button', class: 'btn primary', 'data-key': `ad-on-${key}`, disabled: !may || same }, icon(back ? 'history' : 'check', 15), h('span', { text: back ? 'Go back to this version' : 'Turn on' }));
  go.addEventListener('click', async () => {
    const s = v.scores.find(x => x.models.includes(brain.id) && x.strength === strength && x.finished && x.against?.adapter?.verdict === 'better'), t = s?.setups;
    if (!(await confirmBox(`Turn on ${a.name}, version ${v.version}, for ${brain.name}?`, [t?.stock && t.adapter ? `In its test it solved ${num(t.adapter.solved)} of ${num(t.adapter.of)} tasks, and ${num(t.stock.solved)} without the adapter.` : '', now ? 'It takes the place of the adapter that is on now.' : '', 'The model file stays as it is. You can turn the adapter off at any time.'].filter(Boolean), 'Yes, turn it on', false))) return;
    send(go, `/${a.id}/${v.version}/on`, { method: 'POST', body: { brainId: brain.id, strength, approve: true } }, 'The adapter is on. The brain uses it from its next start.');
  });
  const rm = h('button', { type: 'button', class: 'btn small quiet-danger', 'data-key': `ad-rm-${key}`, disabled: !!on.length }, icon('remove', 14), h('span', { text: 'Delete' }));
  rm.addEventListener('click', async () => { if (await confirmBox(`Delete ${a.name}, version ${v.version}?`, 'The file is deleted from this PC and cannot be brought back. Export it first if you want to keep a copy.', 'Delete it')) send(rm, `/${a.id}/${v.version}`, { method: 'DELETE' }, 'Deleted.'); });
  const i = v.info, facts = [i.base ? `Made for: ${i.base}` : `Kind of model: ${i.architecture}`, i.author ? `By: ${i.author}` : '', i.licence ? `Licence: ${i.licence}` : '', `Changes these parts: ${i.places.join(', ')}`, `Rank: ${num(i.rank)}`, `SHA-256: ${v.sha256}`].filter(Boolean);
  return h('li', { 'data-key': `ad-${key}` }, h('div', { class: 'grow' },
    h('div', { class: 'tune-name' }, h('span', { class: 'strong', text: `Version ${v.version}` }), h('span', { class: `pill ${on.length || good ? 'go' : 'grey'}`, text: on.length ? `On for ${on.map(b => b.name).join(', ')}` : good ? 'Passed its test' : v.scores.length ? 'Has not passed a test' : 'Not tested' }), h('span', { class: 'row-sub', text: `${bytes(v.bytes)}, ${when(v.addedAt)}` })),
    fit.length ? h('div', { class: 'tune-own' }, pick(`ad-brain-${key}`, 'Brain', fit.map(b => b.id), brain.id, nameOf, x => ({ brain: x, strength: undefined })), pick(`ad-strength-${key}`, 'Strength', data.strengths, strength, n => (v.passed[brain.id].includes(n) ? `${percent(n)} (passed)` : percent(n)), x => ({ strength: Number(x) })))
      : h('p', { class: 'row-sub', text: 'It fits none of your brains.' }),
    fit.length && !may ? h('p', { class: 'row-sub', text: 'Turn on becomes available if this version clearly beats the base model at this strength.' }) : null,
    fit.length ? h('button', {class:'btn small',type:'button',text:'Compare this version','data-key':'ad-test-'+key,
      onclick:()=>prepare(a.id+'@'+v.version,brain.id,strength)}) : null,
    v.scores.length ? fold(`ad-scores-${key}`, 'Test results', v.scores.map(table)) : null,
    fold(`ad-facts-${key}`, 'What the file says about itself', i.about ? h('p', { class: 'details', translate: 'no', text: i.about }) : null, facts.map(t => h('p', { class: 'details', text: t })))),
  h('div', { class: 'tune-do' }, fit.length ? go : null, h('a', { class: 'btn small', href: `/api/adapters/${a.id}/${v.version}/file`, download: '', 'data-key': `ad-save-${key}` }, icon('download', 14), h('span', { text: 'Export' })), rm));
}

function render() {
  if (!isOn) return;
  if (error || !data) { swap(el, h('p', { class: error ? 'note bad' : 'muted', text: error || 'Loading...' })); return; }
  const active = data.brains.filter(b => b.active || b.problem);
  swap(el, h('p', { class: 'question-sub adapter-lead', text: 'A new adapter is always off. It can only be turned on after it did clearly better in a test on this PC, and after you said yes. A brain uses one adapter at a time.' }),
    active.length ? h('ul', { class: 'share-rows' }, active.map(b => {
      const off = h('button', { type: 'button', class: 'btn', 'data-key': `ad-off-${b.id}`, text: b.active ? 'Turn off' : 'OK' }), a = data.adapters.find(x => x.id === b.active?.id) ?? { name: '' };
      off.addEventListener('click', () => send(off, '/off', { method: 'POST', body: { brainId: b.id } }, b.active ? 'The adapter is off.' : 'Saved.'));
      return h('li', {}, h('div', { class: 'grow' }, h('div', { class: 'strong', translate: 'no', text: b.name }), h('div', { class: 'row-sub', text: b.active ? `${a.name}, version ${b.active.version}, strength ${percent(b.active.strength)}` : b.problem })), off);
    })) : null,
    h('div', { class: 'row wrap adapter-add' }, choose('ad-import', 'Add an adapter file')), busy ? h('p', { class: 'row-sub', role: 'status', text: `Copying and checking ${busy}...` }) : null,
    data.adapters.length ? data.adapters.map(a => h('div', { class: 'adapter', 'data-key': `ad-box-${a.id}` }, h('div', { class: 'adapter-head' }, h('h3', { translate: 'no', text: a.name }), choose(`ad-new-${a.id}`, 'Add a newer version', a.id)),
      h('ul', { class: 'share-rows tune-rows' }, [...a.versions].reverse().map(v => version(a, v))),
      fold(`ad-log-${a.id}`, 'History', h('ul', { class: 'adapter-log' }, [...a.log].reverse().map(e => h('li', { class: 'row-sub' }, h('span', { text: when(e.at) }), ' ', h('span', { text: `Version ${e.version}` }), ' ', h('span', { text: EVENT[e.what] ?? '' }), e.brain ? [' ', h('span', { text: e.strength ? `${e.brain}, strength ${percent(e.strength)}` : e.brain })] : null)))))) : h('p', { class: 'empty', text: 'No adapters yet.' }));
}
