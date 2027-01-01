// Abilities, "What it remembers": the owner's own list, with a box to add to it. Of other people only how much there is.
import { h, swap, api, act, toast, modal, confirmBox, plural } from './util.js';
import { locale } from './words.js';
import { icon } from './icons.js';

const LONGEST = 500, FEW = 6;          // letters in one of them, and from how many on a search box helps
const EXAMPLES = ['The bins go out on Tuesday', 'Maya is allergic to nuts', 'I take a size 11 shoe'];
const p = {};
let view = null, error = '', trouble = '', all = false, asked = 0;

async function load() {
  const mine = ++asked;
  try { const v = await api('/api/home-memory', { noPin: true }); if (mine !== asked) return; view = v; error = ''; } catch (e) { if (mine !== asked) return; error = e.message; }
  draw();
}
/** Sends one change. The answer is the whole list as it is now. */
async function send(path, opts) { const v = await api('/api/home-memory' + path, opts); asked++; view = v; draw(); return v; }

const flat = s => s.normalize('NFKC').toLowerCase();
const day = at => new Date(at).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
/** Where it was told, in words. The name of a room is the owner's own text. */
function where(m) {
  if (m.how === 'brain') return 'kept by a brain, with your yes';
  if (m.how === 'typed') return 'typed here';
  return m.place === 'home' ? 'said on the Home screen' : m.place === 'chat' ? 'said in a chat' : 'said on a screen';
}
const pic = (key, name, ico, cls, fn) => h('button', { type: 'button', class: 'btn small ghost mem-pic' + cls, title: name, 'aria-label': name, 'data-key': key, onclick: fn }, icon(ico, 16));

function row(m) {
  const box = h('input', { type: 'checkbox', id: 'mem-all-' + m.id, 'data-key': 'mem-all-' + m.id, checked: m.all });
  box.addEventListener('change', async () => {
    const on = box.checked;
    if (on && !(await sureAll())) { box.checked = false; return; }
    await act(box, () => send('/' + m.id, { method: 'PATCH', body: { all: on } })); if (view) draw();
  });
  return h('li', {}, h('div', { class: 'mem-what' }, h('span', { class: 'mem-text', dir: 'auto', translate: 'no', text: m.text }),
    h('span', { class: 'row-sub' }, h('span', { text: day(m.at) }), ', ', h('span', { text: where(m) }), m.room ? [' ', h('span', { translate: 'no', text: `(${m.room})` })] : null)),
  h('div', { class: 'mem-do' }, h('label', { class: 'check-line', for: box.id }, box, h('span', { text: 'For everyone' })),
    pic('mem-edit-' + m.id, 'Change', 'pencil', '', () => change(m)),
    pic('mem-del-' + m.id, 'Delete', 'remove', ' mem-del', async e => { const b = e.currentTarget; if (await confirmBox('Delete this?', [m.text, 'Atlas does not know it any more after that.'], 'Delete it')) act(b, async () => { await send('/' + m.id, { method: 'DELETE' }); toast('Deleted.'); }); })));
}
const sureAll = () => confirmBox('Let everyone know this?', 'Atlas may then use it for anybody you added, and say it in any chat room it is in, also with others there.', 'Yes, for everyone', false);

function change(m) {
  modal(done => {
    const text = h('textarea', { id: 'mem-new', rows: 3, maxlength: LONGEST, value: m.text, dir: 'auto' }), err = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const go = h('button', { type: 'submit', class: 'btn primary' }, h('span', { text: 'Save' }));
    // One fact is one line, as in the box where it was typed.
    text.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); text.form.requestSubmit(); } });
    return h('form', { class: 'home-box mem-box', onsubmit: async e => {
      e.preventDefault(); if (go.disabled) return; go.disabled = true; err.hidden = true; done.busy(true);
      try { await send('/' + m.id, { method: 'PATCH', body: { text: text.value } }); done(true); return; }
      catch (x) { if (!x.cancelled) { err.textContent = x.message; err.hidden = false; } done.busy(false, x.cancelled ? '' : x.message); }
      go.disabled = false;
    } }, h('h2', { id: 'dialog-title', text: 'Change what it remembers' }), h('div', { class: 'field' }, h('label', { for: 'mem-new', text: 'The words' }), text), err,
    h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }), go));
  }, { calm: true }).then(ok => { if (ok) toast('Saved.'); });
}

async function add(btn) {
  const text = p.text.value.trim(); trouble = ''; if (!text) { p.text.focus(); return; }
  if (all && !(await sureAll())) return;
  await act(btn, async () => {
    try { const v = await send('', { method: 'POST', body: { text, all } }); p.text.value = ''; p.all.checked = all = false; toast(v.had ? 'Atlas knew that already.' : 'Atlas will remember that.'); }
    catch (e) { if (!e.cancelled) trouble = e.message; }
  });
  drawTrouble(); p.text.focus();
}
function drawTrouble() { swap(p.bad, trouble ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: trouble })) : null); }

function drawList() {
  const list = view.mine, q = flat(p.find.value).split(/\s+/).filter(Boolean), some = q.length ? list.filter(m => q.every(w => flat(m.text).includes(w))) : list;
  p.find.hidden = list.length < FEW && !p.find.value;
  swap(p.list, list.length ? some.length ? h('ul', { class: 'home-list mem-list' }, some.map(row)) : h('p', { class: 'empty', text: 'None of them has these words.' })
    : [h('p', { class: 'empty', text: 'Nothing yet. Press one of these to begin with it, or write your own.' }),
      h('div', { class: 'row wrap mem-ideas' }, EXAMPLES.map((t, i) => h('button', { type: 'button', class: 'btn small', 'data-key': 'mem-idea-' + i, onclick: () => {
        // An example never takes the place of words the person typed.
        if (p.text.value.trim() && !EXAMPLES.includes(p.text.value)) toast('Your words are still in the box. Send them or clear them first.'); else p.text.value = t;
        p.text.focus();
      } }, h('span', { text: t }))))]);
}
function draw() {
  if (!view) { p.body.hidden = true; swap(p.wait, error ? h('p', { class: 'note bad', text: error }) : h('p', { class: 'working', text: 'One moment...' })); return; }
  p.body.hidden = false; swap(p.wait, error ? h('p', { class: 'note bad', text: error }) : null);
  p.meta.textContent = view.mine.length ? plural(view.mine.length, 'thing') : '';
  drawTrouble(); drawList();
  p.others.hidden = !view.others.length;
  swap(p.others, h('h3', { class: 'home-sub', text: 'Other people' }), h('p', { class: 'home-p', text: 'They can ask Atlas to remember things too. You see how many there are, but not what they say.' }),
    h('ul', { class: 'home-list home-points' }, view.others.map(o => h('li', {}, h('span', { class: 'grow' }, h('span', { translate: 'no', text: o.name })), h('span', { class: 'row-sub', text: plural(o.count, 'thing') }),
      h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'mem-wipe-' + o.id, onclick: async e => {
        const b = e.currentTarget; if (!(await confirmBox(`Delete everything Atlas remembers for ${o.name}?`, 'It cannot be undone. You may want to ask them first.', 'Delete all of it'))) return;
        act(b, async () => { await send('/delete-all', { method: 'POST', body: { userId: o.id } }); toast('Deleted.'); });
      } }, h('span', { text: 'Delete all' }))))));
}

/** One panel of the Abilities tab. */
export const panel = {
  init(live) {
    p.text = h('input', { type: 'text', id: 'mem-text', maxlength: LONGEST, autocomplete: 'off', dir: 'auto', 'data-key': 'mem-text' });
    p.all = h('input', { type: 'checkbox', id: 'mem-all', 'data-key': 'mem-all' }); p.all.addEventListener('change', () => { all = p.all.checked; });
    p.find = h('input', { type: 'search', id: 'mem-find', placeholder: 'Search', 'aria-label': 'Search what it remembers', autocomplete: 'off', 'data-key': 'mem-find', hidden: true, oninput: () => drawList() });
    for (const k of ['wait', 'bad', 'list', 'others']) p[k] = h('div', { class: 'mem-' + k });
    p.meta = h('span', { class: 'panel-meta' });
    p.body = h('div', { hidden: true },
      h('form', { class: 'mem-add', onsubmit: e => { e.preventDefault(); add(e.submitter); } }, h('div', { class: 'field' }, h('label', { for: 'mem-text', text: 'What should it remember?' }),
        h('div', { class: 'mem-line' }, p.text, h('button', { type: 'submit', class: 'btn', 'data-key': 'mem-go' }, h('span', { text: 'Remember' })))),
      h('label', { class: 'check-line', for: 'mem-all' }, p.all, h('span', { text: 'For everyone in the household' }))),
      p.bad, p.find, p.list, p.others,
      h('p', { class: 'hint mem-kept', text: 'All of it is kept on this PC until you delete it. A brain that answers you in a chat is given what fits your question. When that brain runs in the cloud or on another PC, it goes there with the question. Do not put passwords here.' }));
    p.root = h('section', { class: 'panel', id: 'home-memory', 'aria-labelledby': 'mem-title' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'mem-title', text: 'What it remembers' }), p.meta),
      h('p', { class: 'home-p', text: 'Tell your assistant a fact once, and later answers fit you. In a chat you can write "remember that" and the fact.' }), p.wait, p.body);
    let was = ''; live.on('state', st => { const k = JSON.stringify(st.parts?.memory ?? null); if (k !== was) { was = k; if (view && p.root.isConnected && p.root.offsetParent) load(); } });
    return p.root;
  },
  show() { load(); },
};
