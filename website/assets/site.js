// The website works without this file. It adds: the menu on a phone, the colors button, search, Copy buttons,
// hints for this computer, the newest version, and the imitation of the switch.
{
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const make = (tag, props = {}, ...inside) => { const e = Object.assign(document.createElement(tag), props); e.append(...inside); return e; };
  const root = document.documentElement, up = document.body.dataset.up ?? '';
  const live = make('div', { className: 'sr', role: 'status' }); document.body.append(live);
  const say = t => { live.textContent = ''; setTimeout(() => { live.textContent = t; }, 50); };

  // ---- The menu and the list of guides on a narrow screen.
  const menu = $('.menu'), nav = $('#nav');
  const fold = (open, back) => { nav.classList.toggle('open', open); menu.setAttribute('aria-expanded', open); if (back) menu.focus(); };
  if (menu && nav) {
    menu.addEventListener('click', () => fold(!nav.classList.contains('open')));
    nav.addEventListener('click', e => { if (e.target.closest('a:not(.find)')) fold(false); });
    document.addEventListener('click', e => { if (!e.composedPath().some(x => x.matches?.('.top,dialog'))) fold(false); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && nav.classList.contains('open') && !$('dialog[open]')) fold(false, true); });
  }
  const side = $('.side'); if (side && matchMedia('(max-width:56.25em)').matches) side.open = false;
  else if (side) { const a = $('[aria-current]', side); if (a && a.offsetTop > side.clientHeight * .7) side.scrollTop = a.offsetTop - side.clientHeight / 2; }
  // "On this page" marks the part that is being read.
  const toc = $$('.toc a').map(a => [a, document.getElementById(decodeURIComponent(a.hash.slice(1)))]).filter(x => x[1]);
  if (toc.length) {
    let due = false;
    const spot = () => {
      due = false; const at = scrollY > 0 && scrollY + innerHeight >= root.scrollHeight - 4 ? toc.length - 1 : toc.findLastIndex(([, h]) => h.getBoundingClientRect().top < innerHeight * .3);
      toc.forEach(([a], i) => { i === at ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current'); });
    };
    addEventListener('scroll', () => { if (!due) { due = true; requestAnimationFrame(spot); } }, { passive: true }); spot();
  }

  // ---- Colors: as on this device, light or dark. The script in the head sets data-theme before the page is drawn.
  const KEY = 'atlas-site-theme', LOOKS = {
    system: ['as on this device', 'light', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 2v14a7 7 0 0 0 0-14Z'],
    light: ['light', 'dark', 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10ZM11 1h2v4h-2ZM11 19h2v4h-2ZM1 11h4v2H1ZM19 11h4v2h-4ZM3.5 4.9l1.4-1.4 2.8 2.8-1.4 1.4ZM16.3 17.7l1.4-1.4 2.8 2.8-1.4 1.4ZM19.1 3.5l1.4 1.4-2.8 2.8-1.4-1.4ZM6.3 16.3l1.4 1.4-2.8 2.8-1.4-1.4Z'],
    dark: ['dark', 'system', 'M10 3a9 9 0 1 0 11 11A8 8 0 0 1 10 3Z'] };
  const themer = $('button.theme'), now = () => (root.dataset.theme in LOOKS ? root.dataset.theme : 'system');
  const paint = () => {
    const t = now();
    for (const s of $$('source[data-day]')) s.media = t === 'system' ? '(prefers-color-scheme: light)' : t === 'light' ? 'all' : 'not all';
    for (const m of $$('meta[name="theme-color"]')) { m.dataset.of ??= /light/.test(m.media) ? 'light' : 'dark'; m.media = t === 'system' ? `(prefers-color-scheme: ${m.dataset.of})` : t === m.dataset.of ? 'all' : 'not all'; }
    if (!themer) return;
    const [name, next, d] = LOOKS[t], svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(svg.namespaceURI, 'path');
    for (const [k, v] of [['viewBox', '0 0 24 24'], ['fill', 'currentColor'], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
    p.setAttribute('d', d); p.setAttribute('fill-rule', 'evenodd'); svg.append(p);
    themer.replaceChildren(svg, make('span', { textContent: `Colors: ${name}` }));
    themer.ariaLabel = themer.title = `Colors: ${name}. Change to ${LOOKS[next][0]}`; themer.hidden = false;
  };
  themer?.addEventListener('click', () => {
    const t = LOOKS[now()][1];
    if (t === 'system') delete root.dataset.theme; else root.dataset.theme = t;
    try { t === 'system' ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, t); } catch {}
    paint(); say(`Colors: ${LOOKS[t][0]}`);
  });
  paint();
  // A picture opens in the colors and the full size of what is shown.
  document.addEventListener('click', e => { const a = e.target.closest('.shot a'), i = a && $('img', a); if (i?.currentSrc) a.href = i.currentSrc.replace(/-720(\.\w+)$/, '$1'); }, true);

  // ---- The answer that the address names is opened. All answers are open on paper.
  const reveal = () => {
    let e, shut = false; try { e = document.getElementById(decodeURIComponent(location.hash.slice(1))); } catch {}
    for (let d = e?.closest('details:not(.side)'); d; d = d.parentElement.closest('details')) { shut ||= !d.open; d.open = true; }
    if (shut) e.scrollIntoView();
  };
  reveal(); addEventListener('hashchange', reveal);
  document.addEventListener('click', e => { if (e.target.closest('a[href*="#"]')) setTimeout(reveal); });
  let opened = [];
  addEventListener('beforeprint', () => { opened = $$('details:not([open])'); for (const d of opened) d.open = true; });
  addEventListener('afterprint', () => { for (const d of opened) d.open = false; });

  // ---- Copy buttons.
  const copier = (from, name) => {
    const b = make('button', { type: 'button', className: 'btn copy', textContent: 'Copy', ariaLabel: name });
    b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(from.textContent.trim()); b.textContent = 'Copied'; } catch { getSelection().selectAllChildren(from); b.textContent = 'Selected'; }
      say(b.textContent); setTimeout(() => { b.textContent = 'Copy'; }, 2000);
    });
    return b;
  };
  for (const pre of $$('pre')) { const box = make('div', { className: 'code' }), t = pre.textContent.trim().split('\n')[0]; pre.replaceWith(box); box.append(pre, copier(pre, `Copy: ${t.length > 50 ? t.slice(0, 50) + '…' : t}`)); }
  for (const c of $$('.hash')) c.after(copier(c, `Copy the fingerprint${c.dataset.hash ? ` of the ${c.dataset.hash} file` : ''}`));

  // ---- A table that is wider than the screen can be moved with the keyboard.
  const wide = new ResizeObserver(all => { for (const { target: t } of all) {
    const on = t.scrollWidth > t.clientWidth + 1; t.tabIndex = on ? 0 : -1; if (!on) { for (const a of ['tabindex', 'role', 'aria-label']) t.removeAttribute(a); continue; }
    let h = t; while (h && !/^H[1-3]$/.test(h.tagName)) h = h.previousElementSibling ?? h.parentElement;
    t.role = 'region'; t.ariaLabel = `Table: ${($('caption', t) ?? h)?.textContent.trim() ?? 'more to the side'}`;
  } });
  for (const t of $$('.table')) wide.observe(t);

  // ---- Search. The list is loaded when somebody searches, and the words stay in this browser.
  const plain = s => (s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  let list; const load = () => list ??= fetch(`${up}search.json`).then(r => { if (!r.ok) throw r; return r.json(); }).then(all => all.map(x => ({ ...x, in: [[plain(x.t), 10], [plain(x.k), 6], [plain(x.p), 3], [plain(x.d), 1.5], [plain(x.x), 1]] }))).catch(() => { list = null; throw new Error('no list'); });
  // Words that say little, and other words for the same thing.
  const SMALL = new Set('a am an and are at atlas be can do does for from how i in is it me my of on or per the to what when why with you your'.split(' '));
  const SAME = { gpu: 'graphics card', vram: 'graphics memory', ram: 'memory', uninstall: 'remove', delete: 'remove', login: 'sign-in', invite: 'invitation', photo: 'picture', image: 'picture', wifi: 'wi-fi', sha256: 'sha-256', kids: 'child', hot: 'temperature', cost: 'price', free: 'cost' };
  const find = (all, q) => {
    let words = plain(q).split(/[^\p{L}\p{N}]+/u).filter(Boolean); const big = words.filter(w => !SMALL.has(w)); if (big.length) words = big; if (!words.length) return { hits: [] };
    // A whole word counts for more than the start of one, and that for more than a part.
    const tests = words.map(w => { const s = w.length > 4 ? w.replace(/(e|es|s)$/, '') : w.replace(/(?<=...)s$/, ''), no = '[^\\p{L}\\p{N}]', re = t => new RegExp(t, 'u');
      return [[re(`${no}${s}(e|es|s|ed|ing)?${no}`), 1], [re(`${no}${s}`), .7], ...(SAME[w] ? [[re(no + SAME[w]), .9]] : []), ...(s.length > 3 ? [[re(s), .4]] : [])]; });
    const rated = all.map(x => {
      let sum = x.u.includes('#') ? 0 : 2, n = 0;
      for (const t of tests) { const best = Math.max(...x.in.map(([text, worth]) => worth * Math.max(0, ...t.filter(([r]) => r.test(` ${text} `)).map(([, part]) => part)))); if (best) n++; sum += best; }
      return { x, n, sum };
    });
    // When nothing has all the words, the places with most of them are shown.
    const most = Math.max(...rated.map(r => r.n)), hits = most * 2 < words.length || !most ? [] : rated.filter(r => r.n === most).sort((a, b) => b.sum - a.sum || a.x.t.length - b.x.t.length).map(r => r.x);
    return { hits, near: most < words.length };
  };
  const searcher = (id, most, done) => {
    const box = make('div', { className: 'found', id, role: 'listbox', ariaLabel: 'Results' }), told = make('p', { className: 'search-say', role: 'status' });
    const input = make('input', { type: 'search', ariaLabel: 'Search the site', placeholder: 'For example: remove Atlas', autocomplete: 'off', spellcheck: false, enterKeyHint: 'go', role: 'combobox', ariaExpanded: 'false', ariaAutoComplete: 'list' });
    input.setAttribute('aria-controls', id);
    let at = -1, turn = 0, timer = 0;
    const pick = i => { at = i; [...box.children].forEach((a, n) => { a.ariaSelected = n === i; if (n === i) a.scrollIntoView({ block: 'nearest' }); }); i < 0 ? input.removeAttribute('aria-activedescendant') : input.setAttribute('aria-activedescendant', box.children[i].id); };
    const run = async () => {
      const mine = ++turn, q = input.value.trim(); let hits = [], text = '';
      if (q) try { const r = find(await load(), q), n = r.hits.length; hits = r.hits; text = !n ? 'Nothing found. Try one other word.' : `${r.near ? 'No place has all of these words. The closest: ' : ''}${n} ${n === 1 ? 'result' : 'results'}${n > most ? `, the best ${most} are shown` : ''}`; } catch { text = 'The search list could not be loaded. The Guides page lists every guide.'; }
      if (mine !== turn) return;
      box.replaceChildren(...hits.slice(0, most).map((x, i) => { const a = make('a', { id: `${id}-${i}`, role: 'option', tabIndex: -1, href: up + x.u.slice(1), ariaSelected: 'false' }, make('b', { textContent: x.t })); if (x.p && x.p !== x.t) a.append(make('small', { textContent: x.p }), ' '); if (x.d) a.append(x.d); return a; }));
      input.ariaExpanded = hits.length > 0; box.scrollTop = 0; pick(-1); clearTimeout(timer); timer = setTimeout(() => { told.textContent = text; }, hits.length ? 250 : 0);
    };
    input.addEventListener('input', run);
    input.addEventListener('keydown', e => {
      const n = box.children.length; if (e.isComposing) return;
      if (e.key === 'ArrowDown' && n) pick((at + 1) % n); else if (e.key === 'ArrowUp' && n) pick(at <= 0 ? n - 1 : at - 1); else if (e.key === 'Enter' && n) box.children[Math.max(at, 0)].click(); else return;
      e.preventDefault();
    });
    box.addEventListener('click', e => { if (e.target.closest('a') && !e.ctrlKey && !e.metaKey) done?.(); });
    return { input, run, part: make('div', { className: 'search', role: 'search' }, make('div', { className: 'search-row' }, input), told, box) };
  };
  let ask;
  if (/\/search(\.html)?$/.test(location.pathname)) {
    const s = searcher('found', 40), q = new URLSearchParams(location.hash.slice(1)).get('q') ?? new URLSearchParams(location.search).get('q');
    const place = $('#search'); place ? place.replaceWith(s.part) : ($('main .prose') ?? $('main')).append(s.part);
    // The words are kept behind the # of the address. A browser never sends that part.
    s.input.addEventListener('input', () => history.replaceState(null, '', location.pathname + (s.input.value ? `#q=${encodeURIComponent(s.input.value)}` : '')));
    if (q) { s.input.value = q; s.input.dispatchEvent(new Event('input')); }
    ask = () => { s.input.focus(); s.input.select(); }; ask();
  } else {
    let box, s;
    ask = () => {
      if (!box) {
        box = make('dialog', { className: 'search-box', ariaLabel: 'Search' }); s = searcher('found', 12, () => box.close());
        const x = make('button', { type: 'button', className: 'btn', textContent: 'Close' }); x.addEventListener('click', () => box.close()); $('.search-row', s.part).append(x);
        box.addEventListener('click', e => { if (e.target === box) box.close(); }); box.append(s.part); document.body.append(box);
      }
      if (!box.open) box.showModal(); s.input.focus(); s.input.select(); load().catch(() => {});
    };
  }
  for (const a of $$('a.find')) a.addEventListener('click', e => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); ask(); });
  document.addEventListener('keydown', e => {
    const typing = e.target.closest?.('input,textarea,select,[contenteditable]');
    if ((e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey)) { e.preventDefault(); ask(); }
  });

  // ---- The newest version, from the releases page. What is in the page already is the newest one when the site was built.
  const REPO = 'jeremy-nightcurrentlabs/atlas-ai-command', DOWNLOADS = `https://github.com/${REPO}/releases/download/`, built = document.body.dataset.release;
  const parts = v => v.replace(/^v/, '').split(/[.-]/).map(x => (/^\d+$/.test(x) ? +x : x === 'beta' ? -1 : 0));
  const newer = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d > 0; } return false; };
  const show = r => {
    const file = end => r.files.find(x => x.name.endsWith(end));
    for (const e of $$('[data-since]')) e.hidden = !newer(e.dataset.since, r.tag);
    for (const e of $$('[data-unreleased]')) e.hidden = !newer(e.dataset.unreleased, r.tag);
    for (const e of $$('[data-version]')) e.textContent = r.tag.replace(/^v/, '');
    for (const a of $$('[data-file]')) { const f = file(a.dataset.file); if (!f) continue; a.href = f.url; const s = $(`[data-size="${a.dataset.file}"]`); if (s) s.textContent = (f.size / 1e9).toFixed(1) + ' GB'; }
    // A fingerprint is shown only beside the file that it belongs to.
    for (const e of $$('[data-hash]')) { const f = file(e.dataset.hash), h = /^sha256:([0-9a-f]{64})$/i.exec(f?.digest)?.[1]; if (h) e.textContent = h; else if (f && r.tag !== built) for (const x of [e.closest('[data-hash-box],details,p') ?? e, e.nextElementSibling]) if (x) x.hidden = true; }
    for (const e of $$('[data-date]')) e.textContent = new Date(r.date).toLocaleDateString('en-US', { dateStyle: 'long' });
  };
  const newest = async () => {
    const KEPT = 'atlas-release-2';
    try { const k = JSON.parse(sessionStorage.getItem(KEPT)); if (k && Date.now() - k.at < 600000 && k.r?.tag && !newer(built, k.r.tag)) return show(k.r); } catch {}
    try {
      const a = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=10`, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(6000) });
      if (!a.ok) return;
      const x = (await a.json()).filter(v => !v.draft && /^v[\d.]+(-beta\.\d+)?$/.test(v.tag_name) && ['.exe', '.deb', '.AppImage'].every(end => v.assets.some(f => f.name.endsWith(end)))).reduce((m, v) => (!m || newer(v.tag_name, m.tag_name) ? v : m), null);
      if (!x || newer(built, x.tag_name)) return;
      const r = { tag: x.tag_name, date: x.published_at, files: x.assets.filter(f => f.browser_download_url.startsWith(DOWNLOADS)).map(f => ({ name: f.name, url: f.browser_download_url, size: +f.size, digest: f.digest })) };
      show(r); try { sessionStorage.setItem(KEPT, JSON.stringify({ at: Date.now(), r })); } catch {}
    } catch {}
  };
  if ($('[data-since],[data-version],[data-unreleased],[data-hash]')) newest();

  // ---- Hints for this computer. Only what the browser says about its system is used, and nothing leaves the page.
  const ua = navigator.userAgent, phone = navigator.userAgentData?.mobile || /Android|iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const sys = phone ? 'phone' : /Macintosh/.test(ua) ? 'mac' : /Windows/.test(ua) ? 'win' : /Linux/.test(ua) ? 'linux' : '';
  const hint = k => { for (const e of $$(`[data-for="${k}"]`)) e.hidden = false; }, mine = $(`[data-system="${sys}"] .yours`);
  if (sys) hint(sys); if (mine) mine.hidden = false;
  if ((sys === 'win' || sys === 'linux') && $('[data-for="arm"]')) (async () => {
    const h = await navigator.userAgentData?.getHighEntropyValues?.(['architecture']).catch(() => null);
    if (h?.architecture === 'arm' || /aarch64|arm64/i.test(ua)) { hint('arm'); if (mine) mine.hidden = true; }
  })();
  for (const a of $$('[data-file]')) a.addEventListener('click', () => { const next = $(`[data-after="${a.dataset.file}"]`); if (next?.hidden) { next.hidden = false; say('The next steps are now shown on this page.'); } });

  // ---- The imitation of the owner switch on the front page.
  const panel = $('figure#switch');
  if (panel) {
    const TEXT = $('.words', panel).dataset.text.split(' '), words = $('.words', panel), status = $('.status', panel), use = $('.use', panel), free = $('.free', panel), keys = $$('button', panel);
    const LEN = use.getTotalLength(), calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let n = 14, state = 'open', loaded = true, timer = 0, last = false;
    use.style.strokeDasharray = LEN;
    const dial = () => { use.style.strokeDashoffset = LEN * (loaded ? .32 : 1); free.textContent = loaded ? '5.1 GB' : '16 GB'; };
    const draw = t => { words.textContent = TEXT.slice(0, n).join(' ') + (n < TEXT.length && state !== 'stop' ? ' ▍' : ''); if (t) status.textContent = t; dial(); for (const k of keys) k.setAttribute('aria-pressed', k.dataset.to === state); };
    const tick = () => {
      if (n >= TEXT.length) { if (last) { loaded = false; state = 'finish'; return draw('Held. The answer was finished, and the card is free.'); } return draw('The answer is finished.'); }
      n = calm ? TEXT.length : n + 1; draw(); timer = setTimeout(tick, 170);
    };
    const go = to => {
      clearTimeout(timer); const was = state; state = to; last = to === 'finish';
      if (to === 'open') { if (n >= TEXT.length || was === 'stop') n = 0; const wait = !loaded; loaded = true; draw(wait ? (n ? 'Loading the model again, then on from the same word.' : 'Loading the model for a new answer.') : 'Writing an answer.'); timer = setTimeout(() => { status.textContent = 'Writing an answer.'; tick(); }, wait ? 1300 : 200); }
      if (to === 'pause') { loaded = false; draw('Paused. The card is free and the place is kept.'); }
      if (to === 'finish') { if (n >= TEXT.length || !loaded) { loaded = false; draw('Held. Nothing new starts.'); } else { draw('Finishing this answer. Nothing new starts.'); timer = setTimeout(tick, 200); } }
      if (to === 'stop') { loaded = false; draw('Stopped. This answer is over, and the card is free.'); }
    };
    for (const k of keys) k.addEventListener('click', () => go(k.dataset.to));
    draw('Writing an answer.'); if (!calm) timer = setTimeout(tick, 900);
  }
}
