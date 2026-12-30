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
  proof: 'The PC could not prove that it is yours with this code. Look at the code once more. It works once and not for long, so you may need a new one. The PC needs the newest Atlas too.',
  half: 'That is not a whole code. It looks like ABCD-EFGH-2345-WXYZ, and the one for your own phone begins with MINE.',
  other: 'Something answers at that address, but it is not Atlas. Look at the link once more.',
};
function whySilent(address) {
  return address.startsWith('100.')
    ? 'The PC does not answer. Is it on, with Atlas open? This address belongs to Tailscale, so Tailscale has to be on, on this phone and on the PC.'
    : 'The PC does not answer. Is it on, with Atlas open? This phone has to be on the same network, and Atlas has to be allowed to use the local network in the settings of this phone.';
}

let turn = 0;                                   // a later press, or Cancel, makes an earlier one count for nothing
function problem(words) { $('problem').textContent = words ?? ''; $('problem').hidden = !words; }
/** The field for the code is only there when the app itself needs it. Otherwise the page of the PC asks. */
function needCode(on) { $('code-field').hidden = !on; if (!on) $('app-code').value = ''; }
function adding(on) {
  const none = !pcs().length;
  if (!on) needCode(false);
  $('add').hidden = !(on || none); $('more').hidden = on || none; $('help').hidden = !(on || none);
}
function draw() {
  const list = pcs(), ul = $('pcs');
  $('title').textContent = list.length ? 'Your PCs' : 'Connect to your Atlas PC';
  $('intro').hidden = list.length > 0; ul.hidden = !list.length; ul.textContent = '';
  for (const pc of list) {
    const li = document.createElement('li'), open = document.createElement('button'), remove = document.createElement('button');
    const name = document.createElement('span'), where = document.createElement('span');
    li.className = 'pc'; open.type = remove.type = 'button'; open.className = 'open'; remove.className = 'remove'; where.className = 'where';
    name.textContent = pc.name || 'Atlas PC'; where.textContent = pc.address; open.append(name, where);
    open.addEventListener('click', () => connect(pc));
    remove.textContent = 'Remove'; remove.setAttribute('aria-label', `Remove ${name.textContent}`);
    remove.addEventListener('click', () => {
      if (!remove.classList.contains('sure')) { remove.classList.add('sure'); remove.textContent = 'Really?'; remove.setAttribute('aria-label', `Really remove ${name.textContent}?`); return; }
      keep(pcs().filter(p => p.address !== pc.address)); invoke('forget', { pc: pc.address }).catch(() => {}); problem(); draw();
    });
    li.append(open, remove); ul.append(li);
  }
  adding(false);
}
function waiting(words) {
  $('opening').hidden = !words; $('opening-words').textContent = words ?? '';
  if (words) for (const id of ['pcs', 'more', 'add', 'help']) $(id).hidden = true;
}
/** Opens a PC, or says why it can not be opened. Only a PC that answered is kept. */
async function connect(pc, code) {
  const mine = ++turn;
  problem(); waiting(`Looking for ${pc.name || pc.address}.`);
  let found = 'silent';
  try { found = await invoke('look', { pc: pc.address, code: code ?? null }); } catch { /* counts as no answer */ }
  if (mine !== turn) return;
  if (found === 'atlas') {
    keep([{ address: pc.address, name: pc.name }, ...pcs().filter(p => p.address !== pc.address)]);
    $('add').reset();
    try { await invoke('open_pc', { pc: pc.address, code: code ?? null }); return; } catch { found = 'address'; }
  }
  const ask = ['code', 'changed', 'proof'].includes(found);
  waiting(); const typed = $('app-code').value; draw();
  if (ask && !$('link').value) { $('link').value = pc.address; $('name').value = pc.name ?? ''; }
  if (code || $('link').value) adding(true);
  if (ask) { needCode(true); $('app-code').value = typed || (code ?? ''); $('app-code').focus(); }
  problem(WHY[found] ?? whySilent(pc.address));
}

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
$('more').addEventListener('click', () => { problem(); adding(true); $('link').focus(); });
$('cancel').addEventListener('click', () => { turn++; waiting(); draw(); });
// Coming back with the back gesture shows this page as it was left, while it was still opening a PC.
addEventListener('pageshow', e => { if (e.persisted) { turn++; waiting(); draw(); } });

draw();
invoke('first_start').then(first => { const [last] = pcs(); if (first && last) connect(last); });
