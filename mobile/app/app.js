// The app's own page: the PCs you use, and adding one. The list stays on this phone.
'use strict';
const $ = id => document.getElementById(id);
const { invoke } = window.__TAURI__.core;

const KEY = 'pcs';
/** The PC used last comes first. */
function pcs() {
  try { const l = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(l) ? l.filter(p => p && typeof p.address === 'string') : []; } catch { return []; }
}
const keep = list => localStorage.setItem(KEY, JSON.stringify(list.slice(0, 50)));

const WHY = {
  address: 'That is not the address of a PC on a private network. It looks like 100.101.102.103:47800.',
  refused: 'The PC is there, but Atlas does not let people in right now. On the PC, open Atlas and look at People, under “How people reach this rig”.',
  code: 'This PC encrypts the line with a certificate of its own. Type the code from the PC below, so that the app can check that it is really your PC.',
  changed: 'This does not look like the PC you used before: its certificate is another one. If you changed something on the PC, make a new code there and type it below. If not, do not go on, and look at the PC first.',
  proof: 'The PC could not prove that it is yours with this code. A code works once and not for long, so look at it again, or make a new one. The PC needs the newest Atlas too.',
  half: 'That is not a whole code. It looks like ABCD-EFGH-2345-WXYZ, and the one for your own phone begins with MINE.',
  other: 'Something answers at that address, but it is not Atlas. Look at the link once more.',
};
function whySilent(address) {
  return address.startsWith('100.')
    ? 'The PC does not answer. Is it on, with Atlas open? This address belongs to Tailscale, so Tailscale has to be on, on this phone and on the PC.'
    : 'The PC does not answer. Is it on, with Atlas open? This phone has to be on the same network, and its settings have to let Atlas use the local network.';
}

let turn = 0;                                   // a later press, or Cancel, makes an earlier one count for nothing
/** Amber for what can happen any day, red for what may be somebody else's PC. */
function problem(words, bad) { $('problem').textContent = words ?? ''; $('problem').hidden = !words; $('problem').classList.toggle('bad', !!bad); }
/** The field for the code is only there when the app itself needs it. Otherwise the page of the PC asks. */
function needCode(on) { $('code-field').hidden = !on; if (!on) $('app-code').value = ''; }
function naming(on) { $('name-field').hidden = !on; $('name-open').hidden = on; }
/** The field for the link is one line, and as high as it needs to be for a whole message. */
function fit() { const l = $('link'); l.style.height = 'auto'; l.style.height = l.value ? `${Math.min(l.scrollHeight + 2, 124)}px` : ''; }
function emptied() { $('add').reset(); naming(false); fit(); }
/** Either the list, or the page with the link. Without a PC there is only the second one. */
function adding(on, title) {
  const none = !pcs().length, form = on || none;
  if (!on) needCode(false);
  $('add').hidden = $('help').hidden = !form; $('pcs').hidden = $('more').hidden = form;
  $('back').hidden = !on || none; $('intro').hidden = !none; $('head').classList.toggle('slim', !none);
  $('title').textContent = none ? 'Connect to your Atlas PC' : (on ? title ?? 'Add a PC' : 'Your PCs');
  fit();
}
function icon(d, size, name) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), line = document.createElementNS(NS, 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, class: name, 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  line.setAttribute('d', d); svg.append(line); return svg;
}
function row(pc) {
  const li = document.createElement('li'), open = document.createElement('button'), remove = document.createElement('button');
  const name = document.createElement('span'), where = document.createElement('span');
  li.className = 'pc'; open.type = remove.type = 'button'; open.className = 'open'; remove.className = 'icon-btn remove'; name.className = 'name'; where.className = 'where';
  name.textContent = pc.name || 'Atlas PC'; where.textContent = pc.address; open.append(name, where);
  open.addEventListener('click', () => connect(pc));
  const quiet = () => { remove.classList.remove('sure'); remove.textContent = ''; remove.append(icon('M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', 18, '')); remove.setAttribute('aria-label', `Remove ${name.textContent}`); };
  quiet(); remove.addEventListener('blur', quiet);
  remove.addEventListener('click', () => {
    if (!remove.classList.contains('sure')) { remove.classList.add('sure'); remove.textContent = 'Remove?'; remove.setAttribute('aria-label', `Really remove ${name.textContent}?`); remove.focus(); return; }
    keep(pcs().filter(p => p.address !== pc.address)); invoke('forget', { pc: pc.address }).catch(() => {}); problem(); draw();
  });
  li.append(open, remove, icon('M9 6l6 6-6 6', 18, 'chevron')); return li;
}
function rows() { $('pcs').textContent = ''; $('pcs').append(...pcs().map(row)); }
function draw() { rows(); adding(false); }
/** Looking for a PC: shown in its row, or in place of the button that was pressed. */
function waiting(pc) {
  const words = pc ? `Looking for ${pc.name || pc.address}` : '', inForm = !$('add').hidden;
  $('live').textContent = words && `${words}.`; $('opening-words').textContent = words;
  $('opening').hidden = !(pc && inForm); $('connect').hidden = !!pc && inForm; $('pcs').classList.toggle('busy', !!pc);
  if (!pc || inForm) return;
  rows();                                       // an earlier search in another row ends here
  const li = $('pcs').children[pcs().findIndex(p => p.address === pc.address)];
  if (!li) return;
  const spin = document.createElement('span'), cancel = document.createElement('button');
  spin.className = 'spin'; cancel.type = 'button'; cancel.className = 'text-btn cancel'; cancel.textContent = 'Cancel'; cancel.addEventListener('click', stop);
  li.classList.add('busy'); li.querySelector('.where').textContent = 'Looking for it'; li.querySelector('.open').disabled = true;
  li.querySelector('.remove').remove(); li.querySelector('.chevron').replaceWith(spin, cancel);
}
/** Cancel: back to what was there before. */
function stop() { const form = !$('add').hidden; turn++; waiting(); if (!form) draw(); }
/** Opens a PC, or says why it can not be opened. Only a PC that answered is kept. */
async function connect(pc, code) {
  const mine = ++turn;
  problem(); waiting(pc);
  let found = 'silent';
  try { found = await invoke('look', { pc: pc.address, code: code ?? null }); } catch { /* counts as no answer */ }
  if (mine !== turn) return;
  if (found === 'atlas') {
    keep([{ address: pc.address, name: pc.name }, ...pcs().filter(p => p.address !== pc.address)]);
    emptied();
    try { await invoke('open_pc', { pc: pc.address, code: code ?? null }); return; } catch { found = 'address'; }
  }
  const ask = ['code', 'changed', 'proof'].includes(found);
  waiting(); const typed = $('app-code').value; draw();
  if (ask && !$('link').value) { $('link').value = pc.address; $('name').value = pc.name ?? ''; }
  const known = pcs().some(p => p.address === pc.address);
  if (code || $('link').value) { adding(true, known ? `Connect to ${pc.name || pc.address}` : undefined); if (known) $('name-open').hidden = true; }
  if (ask) { needCode(true); $('app-code').value = typed || (code ?? ''); $('app-code').focus(); }
  problem(WHY[found] ?? whySilent(pc.address), ['changed', 'proof'].includes(found));
}
/** Away from the page with the link, and what was typed there is gone. */
function toList() { turn++; waiting(); problem(); emptied(); draw(); }

$('add').addEventListener('submit', async e => {
  e.preventDefault(); problem();
  const found = await invoke('read_address', { text: $('link').value });
  if (!found) { problem(WHY.address); return; }
  let code = found.code;
  if ($('app-code').value.trim()) { code = await invoke('tidy_code', { text: $('app-code').value }); if (!code) { problem(WHY.half); return; } }
  const known = pcs().find(p => p.address === found.address);
  connect({ address: found.address, name: $('name').value.trim() || known?.name || '' }, code);
});
$('link').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('add').requestSubmit(); } });
$('link').addEventListener('input', fit); addEventListener('resize', fit);
$('name-open').addEventListener('click', () => { naming(true); $('name').focus(); });
$('more').addEventListener('click', () => { turn++; waiting(); problem(); adding(true); $('link').focus(); });
$('back').addEventListener('click', toList);
$('cancel').addEventListener('click', stop);
/** Android's own way back (MainActivity.kt). True: there was something to go back from here. Otherwise the app is left. */
window.atlasBack = () => {
  if (!$('opening').hidden || $('pcs').classList.contains('busy')) stop();
  else if ($('back').hidden) return false;
  else toList();
  return true;
};
/** A notification was touched (MainActivity.kt). Only a PC that is on the list is opened. */
window.atlasOpen = address => {
  const pc = pcs().find(p => p.address === address);
  if (pc) connect(pc);
  return !!pc;
};
// Coming back with the back gesture shows this page as it was left, while it was still opening a PC.
addEventListener('pageshow', e => { if (e.persisted) { turn++; waiting(); draw(); } });

draw();
invoke('first_start').then(first => { const [last] = pcs(); if (first && last && !turn) connect(last); });
