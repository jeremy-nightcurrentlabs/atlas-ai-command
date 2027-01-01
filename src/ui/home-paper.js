// Paper trading: buying and selling stocks with pretend money at real prices. The owner's own account; others use theirs from a chat room.
import { h, swap, api, act, toast, modal, confirmBox } from './util.js';
import { need } from './page-settings.js';
import { locale } from './words.js';
import { icon } from './icons.js';
import { setupFold, steady } from './home.js';
import { lineChart } from './chart-line.js';

const M = 10_000, SHARE = 1_000_000;
const p = {}, order = { side: 'buy', by: 'money' };
const lines = new Map(), pasts = new Map();       // the charts as they are drawn, and the past prices of each stock: { read, days, error }
let view = null, error = '', said = '', trouble = '', timer = 0, live = null;

const usd = (units, sign = false) => { const n = units / M; return new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD', signDisplay: sign ? 'exceptZero' : 'auto', maximumFractionDigits: n && Math.abs(n) < 1 ? 4 : 2 }).format(n); };
const percent = n => new Intl.NumberFormat(locale(), { style: 'percent', signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n / 100);
const count = n => new Intl.NumberFormat(locale(), { maximumFractionDigits: 6 }).format(n / SHARE);
const short = units => { const n = units / M; return new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD', ...(Math.abs(n) >= 1000 ? { maximumFractionDigits: 0 } : {}) }).format(n); };
const tone = n => (n > 0 ? ' home-up' : n < 0 ? ' home-down' : '');
const away = (url, text, cls) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', class: cls || null }, text);

async function load() {
  clearTimeout(timer); if (p.root.hidden) return;
  try { view = await api('/api/home-paper', { noPin: true }); error = ''; } catch (e) { error = e.message; }
  steady(draw);
  timer = setTimeout(load, 60_000);          // fresh prices once a minute, only while this is open
}

export const paper = {
  init(el, l) {
    live = l; p.root = el;
    p.symbol = h('input', { type: 'text', id: 'pt-symbol', maxlength: 9, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'characters', 'data-key': 'pt-symbol', placeholder: 'AAPL' });
    p.amount = h('input', { type: 'number', id: 'pt-amount', min: 0, step: 'any', inputmode: 'decimal', 'data-key': 'pt-amount' });
    p.symbol.addEventListener('change', () => { if (view) steady(draw); });
    p.chart = h('div', { class: 'pt-chart' }); p.worth = h('div', { class: 'pt-chart' });
    for (const k of ['main', 'trade', 'held', 'past', 'watch', 'board']) p[k] = h('div', { class: 'panel', id: 'pt-' + k });
    p.keys = setupFold('pt-service', 'Where the prices come from', 'panel'); p.service = p.keys.el;
    p.grid = h('div', { class: 'grid home-grid pt-grid' }, h('div', { class: 'stack' }, p.main, p.held, p.past), h('div', { class: 'stack' }, p.trade, p.watch, p.board, p.service));
    el.append(
      h('div', { class: 'page-head' }, h('h1', { text: 'Paper trading' }),
        h('p', { class: 'lead', text: 'Buy and sell stocks with pretend money at real prices. Nothing is ever really bought, and nothing here is advice.' })),
      p.grid);
    let safety = ''; live.on('state', st => { const k = JSON.stringify(st.safety); if (k !== safety) { safety = k; if (view) load(); } });
  },
  show() { load(); },
};

const head = (title, meta = '') => h('div', { class: 'panel-head' }, h('h2', { text: title }), meta ? h('span', { class: 'panel-meta', text: meta }) : null);
const bad = t => h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: t }));
const button = (key, cls, word, fn, ico) => { const x = h('button', { type: 'button', class: cls, 'data-key': key }, ico ? icon(ico, 15) : null, h('span', { text: word })); x.addEventListener('click', () => fn(x)); return x; };
const seg = (label, name, list) => h('div', { class: 'field' }, h('span', { class: 'field-label', id: 'pt-l-' + name, text: label }), h('div', { class: 'seg-buttons', role: 'group', 'aria-labelledby': 'pt-l-' + name },
  list.map(([v, w]) => h('button', { type: 'button', class: `seg-btn${order[name] === v ? ' on' : ''}`, 'aria-pressed': order[name] === v ? 'true' : 'false', 'data-key': `pt-${name}-${v}`, onclick: () => { order[name] = v; trouble = said = ''; draw(); }, text: w }))));

/** Does one thing with the account, and shows what came of it. */
async function go(btn, where, body, then) {
  trouble = said = '';
  await act(btn, async () => { try { const r = await api('/api/home-paper/' + where, { method: 'POST', body }); then?.(r); } catch (e) { if (!e.cancelled) trouble = e.message; } await load(); });
}
const sold = t => { said = t.side === 'buy' ? `Bought ${count(t.shares)} ${t.symbol} at ${usd(t.price)} for ${usd(t.money)}.` : `Sold ${count(t.shares)} ${t.symbol} at ${usd(t.price)} for ${usd(t.money)}.`; p.amount.value = ''; };

function draw() {
  p.grid.classList.toggle('pt-new', !(view?.started && view.ready));
  const v = view, rest = [p.main, p.trade, p.held, p.past, p.watch, p.board, p.service];
  if (!v) { for (const x of rest.slice(1)) x.hidden = true; swap(p.main, error ? bad(error) : h('p', { class: 'working', text: 'One moment...' })); return; }
  const a = v.account, on = v.ready && v.started;
  p.trade.hidden = p.held.hidden = !(on && a); p.past.hidden = !(v.started && v.history.length); p.watch.hidden = !v.ready; p.board.hidden = v.board.length < 2; p.service.hidden = false;
  const problem = error || v.trouble, no = !v.internet ? need('internet', 'Your safety setting keeps work off the internet, so there are no prices.', { then: load }) : null;
  if (!v.started) {
    swap(p.main, head('Your account'), no, trouble ? bad(trouble) : null, h('p', { class: 'home-p', text: 'You start with $100,000 of pretend money. Others in your home can have an account too: they send .paper start in a chat room with Atlas.' }),
      v.ready ? null : h('p', { class: 'home-p', text: 'First add a free key for the prices, on this page under "Where the prices come from".' }),
      h('div', { class: 'row end' }, (() => { const x = button('pt-start', 'btn primary', 'Start', b => go(b, 'start', {})); x.disabled = !v.ready; return x; })()));
  } else swap(p.main, head('Your account', a ? `Since ${new Date(a.since).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' })}` : ''), no, problem && !no ? bad(problem) : null,
    a ? [h('p', { class: 'pt-worth' }, h('span', { text: usd(a.worth) }), h('span', { class: 'pt-gain' + tone(a.gain), text: `${usd(a.gain, true)} (${percent(a.gainPercent)})` })),
      h('p', { class: 'row-sub', text: `${usd(a.cash)} of it is cash to spend.` }), month(v, a), p.worth,
      a.complete ? null : h('p', { class: 'row-sub', text: 'Some stocks have no price right now. They count for what you paid.' })] : null,
    h('div', { class: 'row end' }, button('pt-over', 'btn small ghost', 'Start over', async b => { if (await confirmBox('Start over with $100,000?', 'Everything you hold and all your trades are wiped.', 'Yes, start over')) go(b, 'start', { over: true }); })));
  if (on && a) {
    const buy = order.side === 'buy', money = order.by === 'money';
    swap(p.trade, head('Buy or sell'), said ? h('p', { class: 'note home-said', role: 'status', text: said }) : null, trouble ? bad(trouble) : null,
      h('form', { onsubmit: e => { e.preventDefault(); const n = Number(p.amount.value); if (!p.symbol.value.trim()) { p.symbol.focus(); return; } if (!(n > 0)) { p.amount.focus(); return; } go(e.submitter, 'order', { side: order.side, symbol: p.symbol.value, [order.by]: n }, sold); } },
        h('div', { class: 'row wrap home-segs' }, seg('What do you want to do?', 'side', [['buy', 'Buy'], ['sell', 'Sell']]), seg('How do you count?', 'by', [['money', 'In dollars'], ['shares', 'In shares']])),
        h('div', { class: 'row wrap pt-fields' }, h('div', { class: 'field' }, h('label', { for: 'pt-symbol', text: 'Short name of the stock' }), p.symbol), h('div', { class: 'field' }, h('label', { for: 'pt-amount', text: money ? 'How many dollars?' : 'How many shares?' }), p.amount)),
        h('p', { class: 'hint', text: 'Every trade happens at the last price paid. When the market is closed, that is the last one of the day.' }),
        h('div', { class: 'row end' }, h('button', { type: 'submit', class: 'btn primary', 'data-key': 'pt-go' }, h('span', { text: buy ? 'Buy' : 'Sell' })))), p.chart);
    drawWorth(v); drawPast(v, a);
    swap(p.held, head('What you hold'), a.positions.length ? h('ul', { class: 'home-list home-points' }, a.positions.map(x => h('li', {}, h('button', { type: 'button', class: 'pt-pick grow', title: `Put ${x.symbol} in the form`, 'data-key': 'pt-pick-' + x.symbol, onclick: () => choose(x.symbol, x) }, h('span', { class: 'strong', text: x.symbol }), h('span', { class: 'row-sub', text: x.price === null ? `${count(x.shares)} shares, no price right now` : `${count(x.shares)} shares at ${usd(x.price)}` })),
      h('span', { class: 'pt-num' }, h('span', { class: 'strong', text: usd(x.worth) }), x.gain === null ? null : h('span', { class: 'row-sub' + tone(x.gain), text: usd(x.gain, true) })),
      button('pt-all-' + x.symbol, 'btn small ghost', 'Sell all', async b => { if (await confirmBox(`Sell all your ${x.symbol}?`, 'It is sold at the last price, for pretend money.', 'Sell all')) go(b, 'order', { side: 'sell', symbol: x.symbol, all: true }, sold); })))) : h('p', { class: 'empty', text: 'Nothing yet. Buy something above.' }));
  }
  if (!p.past.hidden) swap(p.past, head('Your last trades'), h('ul', { class: 'home-list home-points' }, v.history.slice(0, 15).map(t => h('li', {}, h('span', { class: 'grow' }, h('span', { text: t.side === 'buy' ? `Bought ${count(t.shares)} ${t.symbol}` : `Sold ${count(t.shares)} ${t.symbol}` }), h('span', { class: 'row-sub', text: new Date(t.at).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) })),
    h('span', { class: 'pt-num' }, h('span', { text: usd(t.money) }), t.gain === null ? null : h('span', { class: 'row-sub' + tone(t.gain), text: usd(t.gain, true) }))))));
  if (v.ready) drawWatch(v);
  swap(p.board, head('Who is doing best'), h('ol', { class: 'home-list home-points' }, v.board.map(x => h('li', {}, h('span', { class: 'grow', text: x.userId === 'owner' ? 'You' : x.name }), h('span', { class: 'pt-num' }, h('span', { class: 'strong', text: usd(x.worth) }), h('span', { class: 'row-sub' + tone(x.gainPercent), text: percent(x.gainPercent) }))))));
  p.keys.need(!v.ready);
  swap(p.keys.meta, h('span', { class: `pill ${v.ready ? 'go' : 'grey'}` }, v.ready ? icon('check', 14) : null, v.ready ? v.service : 'No key yet'));
  swap(p.keys.body, h('p', { class: 'strong', text: v.service }),
    h('p', { class: 'home-p', text: 'A free account for paper trading is enough, and it needs only an email address. Alpaca gets the short names of the stocks, and nothing else about you. No order is ever sent.' }),
    h('div', { class: 'row wrap home-acts' }, button('pt-key', `btn${v.ready ? ' small' : ' primary'}`, v.ready ? 'Change the key' : 'Add the key', keyBox, 'key'),
      v.ready ? button('pt-key-off', 'btn small quiet-danger', 'Remove', async b => { if (await confirmBox('Remove the key for Alpaca?', 'There are no prices any more until you add one again. Your account stays.', 'Remove it')) act(b, async () => { await api('/api/home-paper/key', { method: 'POST', body: { id: null } }); toast('The key is removed from this PC.'); await load(); }); }) : away(v.signUp, 'Get a key', 'btn small ghost')));
}
/** A stock that is pressed goes into the form. held: what there is of it, so all of it stands ready to be sold or counted. */
function choose(symbol, held = null) {
  p.symbol.value = symbol; trouble = said = ''; p.amount.value = '';
  if (held && order.side === 'sell') { order.by = 'shares'; p.amount.value = String(held.shares / SHARE); }
  draw(); p.trade.scrollIntoView({ block: 'nearest' }); p.amount.focus({ preventScroll: true }); p.amount.select();
}

/** The chart of these points. The same one stays on the screen while nothing in it changed, so the pointer and an open table are not lost. */
function chart(key, name, points) {
  const now = JSON.stringify([name, points, locale()]), had = lines.get(key); if (had?.now === now) return had.el;
  const el = lineChart({ points, name, say: usd, side: short }); if (had?.el.querySelector('details').open) el.querySelector('details').open = true;
  lines.set(key, { now, el }); return el;
}
const dayOf = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
/** What the account was worth on the days Atlas wrote down, from the day it was started. Nothing is guessed in between. */
function drawWorth(v) {
  const days = v.days.map(d => ({ day: d.day, value: d.worth })), began = dayOf(v.account.since);
  if (days.length && days[0].day > began && v.now - v.account.since < 90 * 86_400_000) days.unshift({ day: began, value: v.start * M });
  swap(p.worth, h('h3', { class: 'home-sub', text: 'What it was worth' }), days.length > 1 ? chart('worth', 'What your account was worth', days) : h('p', { class: 'row-sub', text: 'A line is drawn here from the second day on.' }));
}
/** The last three months of the stock in the form, or else of the biggest one held, or the first one watched. */
function drawPast(v, a) {
  const typed = p.symbol.value.trim().replace(/^\$/, '').toUpperCase().replace('-', '.'), symbol = typed ? (/^[A-Z]{1,5}(?:\.[A-Z]{1,2})?$/.test(typed) ? typed : '') : a.positions[0]?.symbol ?? v.watch[0]?.symbol ?? '';
  p.chart.hidden = !symbol || !v.internet; if (p.chart.hidden) return;
  const had = pasts.get(symbol);
  if (!had || (Date.now() - had.read > 3_600_000 && !had.busy) || (had.error && Date.now() - had.read > 50_000 && !had.busy)) {
    const one = { ...had, busy: true, read: Date.now() }; pasts.set(symbol, one);
    api('/api/home-paper/past', { method: 'POST', body: { symbol }, noPin: true }).then(r => { one.days = r.days.map(d => ({ day: d.day, value: d.price })); one.error = ''; }, e => { one.error = e.message; }).finally(() => { one.busy = false; if (view && !p.root.hidden) steady(draw); });
  }
  const now = pasts.get(symbol);
  swap(p.chart, h('h3', { class: 'home-sub' }, h('span', { translate: 'no', text: symbol }), ' ', h('span', { class: 'row-sub', text: 'Last three months' })),
    now.days?.length > 1 ? chart('past', `The price of ${symbol}`, now.days) : now.busy ? h('p', { class: 'working', text: 'One moment...' }) : h('p', { class: 'row-sub', text: now.error || `There are no earlier prices for ${symbol}.` }));
}
/** How it went over the days Atlas wrote down. */
function month(v, a) { const d = v.days[0]; if (!d || v.days.length < 2 || d.worth === v.start * M) return null; const n = a.worth - d.worth; return h('p', { class: 'row-sub', text: `${usd(n, true)} since ${new Date(d.day + 'T12:00:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short' })}` }); }

function drawWatch(v) {
  p.add ||= h('input', { type: 'text', id: 'pt-add', maxlength: 9, autocomplete: 'off', spellcheck: 'false', 'data-key': 'pt-add', placeholder: 'MSFT' });
  swap(p.watch, head('Stocks you watch'), p.watchBad ? bad(p.watchBad) : null,
    v.watch.length ? h('ul', { class: 'home-list home-points' }, v.watch.map(q => h('li', {}, view.started ? h('button', { type: 'button', class: 'pt-pick grow strong', title: `Put ${q.symbol} in the form`, 'data-key': 'pt-look-' + q.symbol, onclick: () => choose(q.symbol) }, q.symbol) : h('span', { class: 'grow strong', text: q.symbol }), h('span', { class: 'pt-num' }, h('span', { text: q.price ? usd(q.price) : 'No price' }), q.price && q.before ? h('span', { class: 'row-sub' + tone(q.price - q.before), text: percent((q.price - q.before) / q.before * 100) }) : null),
      (() => { const x = button('pt-un-' + q.symbol, 'btn small ghost', 'Remove', b => watch(b, q.symbol, true).then(ok => { if (ok) toast(`${q.symbol} is off your list.`, { undo: () => watch(null, q.symbol, false, true) }); })); x.setAttribute('aria-label', `Stop watching ${q.symbol}`); return x; })()))) : h('p', { class: 'empty', text: 'None yet.' }),
    h('form', { class: 'pt-add', onsubmit: e => { e.preventDefault(); if (p.add.value.trim()) watch(e.submitter, p.add.value.trim(), false); else p.add.focus(); } }, h('div', { class: 'field' }, h('label', { for: 'pt-add', text: 'Watch another stock' }), h('div', { class: 'row' }, p.add, h('button', { type: 'submit', class: 'btn small', 'data-key': 'pt-add-go' }, h('span', { text: 'Add' }))))));
}
/** back: put on the list again by Undo, so what is typed in the box stays. Gives true when it worked. */
const watch = (btn, symbol, off, back = false) => act(btn, async () => { let ok = false; p.watchBad = ''; try { await api('/api/home-paper/watch', { method: 'POST', body: { symbol, off } }); ok = true; if (!off && !back) p.add.value = ''; } catch (e) { if (!e.cancelled) p.watchBad = e.message; } await load(); return ok; });

function keyBox() {
  return modal(done => {
    const id = h('input', { type: 'text', id: 'pk-id', autocomplete: 'off', spellcheck: 'false', maxlength: 320 }), secret = h('input', { type: 'password', id: 'pk-secret', autocomplete: 'off', spellcheck: 'false', maxlength: 320 });
    const err = h('p', { class: 'pin-error', role: 'alert', hidden: true }), save = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'pk-go' }, h('span', { text: 'Save the key' }));
    return h('form', { class: 'home-box', onsubmit: async e => {
      e.preventDefault(); save.disabled = true; err.hidden = true; done.busy(true);
      try { await api('/api/home-paper/key', { method: 'POST', body: { id: id.value, secret: secret.value } }); secret.value = ''; done(true); return; }
      catch (x) { if (!x.cancelled) { err.textContent = x.message; err.hidden = false; } done.busy(false, x.cancelled ? '' : x.message); }
      save.disabled = false;
    } }, h('h2', { id: 'dialog-title', text: 'Your key for Alpaca' }),
      h('p', { class: 'home-p' }, 'Make a free account on ', away(view.signUp, 'the page of Alpaca'), ', choose paper trading there, and make a key. It has two parts. Both stay in a file on this PC and are only sent to Alpaca.'),
      h('div', { class: 'field' }, h('label', { for: 'pk-id', text: 'The key' }), id), h('div', { class: 'field' }, h('label', { for: 'pk-secret', text: 'Its secret' }), secret), err,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }), save));
  }, { calm: true }).then(ok => { if (ok) { toast('Saved.'); load(); } });
}
