// The website works without this file. It adds: the menu on a phone, the colors button, sharing, search, Copy buttons,
// hints for this computer, the newest version, and the imitation of the switch.
{
  // Every text that this file writes. The same list is JS_STRINGS in src/top.mjs. A page in another language has a block
  // <script type="application/json" id="t"> that maps the English text to its own.
  const T = {
    auto: 'Colors: Auto, as on this device', light: 'Colors: Light', dark: 'Colors: Dark',
    toAuto: 'Colors: Auto, as on this device. Press to change.', toLight: 'Colors: Light. Press to change.', toDark: 'Colors: Dark. Press to change.',
    copy: 'Copy', copied: 'Copied', selected: 'Selected', copyText: 'Copy: {text}', copyHash: 'Copy the fingerprint', copyFileHash: 'Copy the fingerprint of the {file} file',
    table: 'Table: {name}', wideTable: 'A table that goes on to the side',
    alsoIn: 'This page is also in {language}.', close: 'Close', server: 'Type the address of your server, such as mastodon.social',
    search: 'Search', searchSite: 'Search the site', example: 'For example: remove Atlas', results: 'Results', count: 'Results: {count}', countOf: 'Results: {count}. The best {shown} are shown.',
    near: 'No place has all of these words. These come closest.', nothing: 'Nothing found. Try one other word.', noList: 'The search list could not be loaded. The Guides page lists every guide.',
    next: 'The next steps are now shown on this page.',
    writing: 'Writing an answer.', finished: 'The answer is finished.', heldDone: 'Held. The answer was finished, and the card is free.', held: 'Held. Nothing new starts.', finishing: 'Finishing this answer. Nothing new starts.',
    again: 'Loading the model again, then on from the same word.', loading: 'Loading the model for a new answer.', paused: 'Paused. The card is free and the place is kept.', stopped: 'Stopped. This answer is over, and the card is free.',
  };
  let own = {}; try { own = JSON.parse(document.getElementById('t')?.textContent || '{}') ?? {}; } catch {}
  const t = (text, values = {}) => (Object.hasOwn(own, text) && own[text] || text).replace(/\{(\w+)\}/g, (m, k) => values[k] ?? m);
  const LANG = document.documentElement.lang || 'en', number = n => n.toLocaleString(LANG);
  const gb = (n, digits = 1) => new Intl.NumberFormat(LANG, { style: 'unit', unit: 'gigabyte', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
  const keep = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };

  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const make = (tag, props = {}, ...inside) => { const e = Object.assign(document.createElement(tag), props); e.append(...inside); return e; };
  const root = document.documentElement, up = document.body.dataset.up ?? '';
  const live = make('div', { className: 'sr', role: 'status' }); document.body.append(live);
  const say = text => { live.textContent = ''; setTimeout(() => { live.textContent = text; }, 50); };

  // ---- The menu and the list of guides on a narrow screen.
  const menu = $('.menu'), nav = $('#nav');
  const fold = (open, back) => { nav.classList.toggle('open', open); menu.setAttribute('aria-expanded', open); if (back) menu.focus(); };
  if (menu && nav) {
    menu.addEventListener('click', () => fold(!nav.classList.contains('open')));
    nav.addEventListener('click', e => { if (e.target.closest('a')) fold(false); });
    // The tab key goes from the Menu button straight into the menu, so on a narrow screen the menu stands behind it.
    const slim = matchMedia('(max-width:72em)'), tools = $('.tools'), place = () => (slim.matches ? menu.after(nav) : tools.before(nav));
    place(); slim.addEventListener('change', () => { fold(false); place(); });
    document.addEventListener('click', e => { if (!e.composedPath().some(x => x.matches?.('#nav,.menu,dialog'))) fold(false); });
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
  // Which sun, moon and word the button shows is in the style, so that they are right before this file has run.
  const KEY = 'atlas-site-theme', themer = $('button.theme'), night = matchMedia('(prefers-color-scheme: dark)');
  const now = () => (/^(light|dark)$/.test(root.dataset.theme) ? root.dataset.theme : 'auto');
  const paint = () => {
    const c = now();
    for (const s of $$('source[data-day]')) s.media = c === 'auto' ? '(prefers-color-scheme: light)' : c === 'light' ? 'all' : 'not all';
    for (const m of $$('meta[name="theme-color"]')) { m.dataset.of ??= /light/.test(m.media) ? 'light' : 'dark'; m.media = c === 'auto' ? `(prefers-color-scheme: ${m.dataset.of})` : c === m.dataset.of ? 'all' : 'not all'; }
    if (themer) themer.ariaLabel = themer.title = t({ auto: T.toAuto, light: T.toLight, dark: T.toDark }[c]);
  };
  themer?.addEventListener('click', () => {
    // From Auto the first press always changes what is seen: to the opposite of this device, then back, then Auto.
    const same = night.matches ? 'dark' : 'light', other = night.matches ? 'light' : 'dark', c = { auto: other, [other]: same, [same]: 'auto' }[now()];
    if (c === 'auto') delete root.dataset.theme; else root.dataset.theme = c;
    keep.set(KEY, c === 'auto' ? null : c); paint(); say(t(T[c]));
  });
  paint();

  // ---- Languages. A choice is kept in this browser. Nobody is sent to another page: one line offers it.
  const LANG_KEY = 'atlas-site-lang', tongues = $$('#site-languages a[hreflang]'), here = tongues.find(a => a.hasAttribute('aria-current'));
  for (const a of tongues) a.addEventListener('click', () => { keep.set(LANG_KEY, a.hreflang); if (location.hash) a.hash = location.hash; });
  if (here && !keep.get(LANG_KEY)) {
    const full = code => { try { const l = new Intl.Locale(code.replace(/^no\b/i, 'nb')).maximize(); return [`${l.language}-${l.script}`, l.region]; } catch { return []; } };
    let offer;
    for (const want of navigator.languages ?? []) {
      const [l, r] = full(want), fit = l ? tongues.filter(a => full(a.hreflang)[0] === l) : []; if (!fit.length) continue;
      if (!fit.includes(here)) offer = fit.find(a => full(a.hreflang)[1] === r) ?? fit[0]; break;
    }
    if (offer) {
      const [before, after = ''] = t(T.alsoIn).split('{language}'), a = make('a', { href: offer.href, lang: offer.lang, hreflang: offer.hreflang, dir: offer.dir, textContent: offer.textContent });
      const x = make('button', { type: 'button', className: 'btn', textContent: t(T.close) }), tip = make('div', { className: 'tip' }, make('div', { className: 'wrap' }, make('p', {}, before, a, after), x));
      a.addEventListener('click', () => { keep.set(LANG_KEY, a.hreflang); if (location.hash) a.hash = location.hash; });
      x.addEventListener('click', () => { keep.set(LANG_KEY, here.hreflang); tip.remove(); });
      $('.top')?.after(tip);
    }
  }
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
  const copy = async (text, from) => { try { await navigator.clipboard.writeText(text); return t(T.copied); } catch { from.select ? from.select() : getSelection().selectAllChildren(from); return t(T.selected); } };
  const copier = (from, name) => {
    const b = make('button', { type: 'button', className: 'btn copy', textContent: t(T.copy), ariaLabel: name });
    b.addEventListener('click', async () => {
      b.textContent = await copy(from.textContent.trim(), from);
      say(b.textContent); setTimeout(() => { b.textContent = t(T.copy); }, 2000);
    });
    return b;
  };
  for (const pre of $$('pre')) { const box = make('div', { className: 'code' }), first = pre.textContent.trim().split('\n')[0]; pre.replaceWith(box); box.append(pre, copier(pre, t(T.copyText, { text: first.length > 50 ? first.slice(0, 50) + '…' : first }))); }
  for (const c of $$('.hash')) c.after(copier(c, c.dataset.hash ? t(T.copyFileHash, { file: c.dataset.hash }) : t(T.copyHash)));

  // ---- The Share panel. The other places in it are plain links.
  const share = $('#share-page');
  if (share) {
    const address = $('.address', share), link = $('.copy-link', share), app = $('.share-app', share), form = $('.mastodon', share), word = link.textContent;
    address.addEventListener('focus', () => address.select());
    link.addEventListener('click', async () => { link.textContent = await copy(address.value, address); say(link.textContent); setTimeout(() => { link.textContent = word; }, 2000); });
    if (navigator.share) { app.hidden = false; app.addEventListener('click', () => navigator.share({ title: app.dataset.title, url: address.value }).catch(() => {})); }
    // "@me@example.social" and "https://example.social/home" are understood as well.
    const server = $('input', form); server.addEventListener('input', () => server.setCustomValidity(''));
    form.addEventListener('submit', e => {
      e.preventDefault(); let host = '';
      try { host = new URL(`https://${server.value.trim().replace(/^https?:\/\//i, '').replace(/[/?#].*$/, '').replace(/^.*@/, '')}`).hostname; } catch {}
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || /^[\d.]+$/.test(host)) { server.setCustomValidity(t(T.server)); return server.reportValidity(); }
      open(`https://${host}/share?text=${encodeURIComponent(form.dataset.text)}`, '_blank', 'noopener,noreferrer');
    });
  }

  // ---- A table that is wider than the screen can be moved with the keyboard.
  const wide = new ResizeObserver(all => { for (const { target: box } of all) {
    const on = box.scrollWidth > box.clientWidth + 1; box.tabIndex = on ? 0 : -1; if (!on) { for (const a of ['tabindex', 'role', 'aria-label']) box.removeAttribute(a); continue; }
    let h = box; while (h && !/^H[1-3]$/.test(h.tagName)) h = h.previousElementSibling ?? h.parentElement;
    const name = ($('caption', box) ?? h)?.textContent.trim(); box.role = 'region'; box.ariaLabel = name ? t(T.table, { name }) : t(T.wideTable);
  } });
  for (const box of $$('.table')) wide.observe(box);

  // ---- Search. The list is loaded when somebody searches, and the words stay in this browser.
  const plain = s => (s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  // Each language has a list of its own. An address from the top of the site is made to fit this page, like every other.
  const LIST = (document.body.dataset.search || '/search.json').replace(/^\//, up);
  let list; const load = () => list ??= fetch(LIST).then(r => { if (!r.ok) throw r; return r.json(); }).then(all => all.map(x => ({ ...x, in: [[plain(x.t), 10], [plain(x.k), 6], [plain(x.p), 3], [plain(x.d), 1.5], [plain(x.x), 1]] }))).catch(() => { list = null; throw new Error('no list'); });
  // Words that say little, and other words for the same thing.
  const SMALL = new Set('a am an and are at atlas be can do does for from how i in is it me my of on or per the to what when why with you your'.split(' '));
  const SAME = { gpu: 'graphics card', vram: 'graphics memory', ram: 'memory', uninstall: 'remove', delete: 'remove', login: 'sign-in', invite: 'invitation', photo: 'picture', image: 'picture', wifi: 'wi-fi', sha256: 'sha-256', kids: 'child', hot: 'temperature', cost: 'price', free: 'cost' };
  const SOLID = /[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Thai}]/u;
  const find = (all, q) => {
    // Chinese, Japanese and Thai have no spaces between the words, so the browser finds them.
    const parts = SOLID.test(q) && globalThis.Intl?.Segmenter ? [...new Intl.Segmenter(LANG, { granularity: 'word' }).segment(q)].filter(x => x.isWordLike).map(x => x.segment).join(' ') : q;
    let words = plain(parts).split(/[^\p{L}\p{N}]+/u).filter(Boolean); const big = words.filter(w => !SMALL.has(w)); if (big.length) words = big; if (!words.length) return { hits: [] };
    // A whole word counts for more than the start of one, and that for more than a part.
    const tests = words.map(w => { const s = w.length > 4 ? w.replace(/(e|es|s)$/, '') : w.replace(/(?<=...)s$/, ''), no = '[^\\p{L}\\p{N}]', re = x => new RegExp(x, 'u');
      return [[re(`${no}${s}(e|es|s|ed|ing)?${no}`), 1], [re(`${no}${s}`), .7], ...(SAME[w] ? [[re(no + SAME[w]), .9]] : []), ...(SOLID.test(s) ? [[re(s), .9]] : s.length > 3 ? [[re(s), .4]] : [])]; });
    const rated = all.map(x => {
      let sum = x.u.includes('#') ? 0 : 2, n = 0;
      for (const test of tests) { const best = Math.max(...x.in.map(([text, worth]) => worth * Math.max(0, ...test.filter(([r]) => r.test(` ${text} `)).map(([, part]) => part)))); if (best) n++; sum += best; }
      return { x, n, sum };
    });
    // When nothing has all the words, the places with most of them are shown.
    const most = Math.max(...rated.map(r => r.n)), hits = most * 2 < words.length || !most ? [] : rated.filter(r => r.n === most).sort((a, b) => b.sum - a.sum || a.x.t.length - b.x.t.length).map(r => r.x);
    return { hits, near: most < words.length };
  };
  const searcher = (id, most, done) => {
    const box = make('div', { className: 'found', id, role: 'listbox', ariaLabel: t(T.results) }), told = make('p', { className: 'search-say', role: 'status' });
    const input = make('input', { type: 'search', ariaLabel: t(T.searchSite), placeholder: t(T.example), autocomplete: 'off', spellcheck: false, enterKeyHint: 'go', role: 'combobox', ariaExpanded: 'false', ariaAutoComplete: 'list' });
    input.setAttribute('aria-controls', id);
    let at = -1, turn = 0, timer = 0;
    const pick = i => { at = i; [...box.children].forEach((a, n) => { a.ariaSelected = n === i; if (n === i) a.scrollIntoView({ block: 'nearest' }); }); i < 0 ? input.removeAttribute('aria-activedescendant') : input.setAttribute('aria-activedescendant', box.children[i].id); };
    const run = async () => {
      const mine = ++turn, q = input.value.trim(); let hits = [], text = '';
      if (q) try { const r = find(await load(), q), n = r.hits.length; hits = r.hits; text = !n ? t(T.nothing) : [r.near && t(T.near), n > most ? t(T.countOf, { count: number(n), shown: number(most) }) : t(T.count, { count: number(n) })].filter(Boolean).join(' '); } catch { text = t(T.noList); }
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
        box = make('dialog', { className: 'search-box', ariaLabel: t(T.search) }); s = searcher('found', 12, () => box.close());
        const x = make('button', { type: 'button', className: 'btn', textContent: t(T.close) }); x.addEventListener('click', () => box.close()); $('.search-row', s.part).append(x);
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
    for (const a of $$('[data-file]')) { const f = file(a.dataset.file); if (!f) continue; a.href = f.url; const s = $(`[data-size="${a.dataset.file}"]`); if (s) s.textContent = gb(f.size / 1e9); }
    // A fingerprint is shown only beside the file that it belongs to.
    for (const e of $$('[data-hash]')) { const f = file(e.dataset.hash), h = /^sha256:([0-9a-f]{64})$/i.exec(f?.digest)?.[1]; if (h) e.textContent = h; else if (f && r.tag !== built) for (const x of [e.closest('[data-hash-box],details,p') ?? e, e.nextElementSibling]) if (x) x.hidden = true; }
    for (const e of $$('[data-date]')) e.textContent = new Date(r.date).toLocaleDateString(LANG, { dateStyle: 'long', timeZone: 'UTC' });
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
  for (const a of $$('[data-file]')) a.addEventListener('click', () => { const next = $(`[data-after="${a.dataset.file}"]`); if (next?.hidden) { next.hidden = false; say(t(T.next)); } });

  // ---- The imitation of the owner switch on the front page.
  const panel = $('figure#switch');
  if (panel) {
    const TEXT = $('.words', panel).dataset.text.split(' '), words = $('.words', panel), status = $('.status', panel), use = $('.use', panel), free = $('.free', panel), keys = $$('button', panel);
    const LEN = use.getTotalLength(), calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let n = 14, state = 'open', loaded = true, timer = 0, last = false;
    use.style.strokeDasharray = LEN;
    const dial = () => { use.style.strokeDashoffset = LEN * (loaded ? .32 : 1); free.textContent = loaded ? gb(5.1) : gb(16, 0); };
    const draw = text => { words.textContent = TEXT.slice(0, n).join(' ') + (n < TEXT.length && state !== 'stop' ? ' ▍' : ''); if (text) status.textContent = t(text); dial(); for (const k of keys) k.setAttribute('aria-pressed', k.dataset.to === state); };
    const tick = () => {
      if (n >= TEXT.length) { if (last) { loaded = false; state = 'finish'; return draw(T.heldDone); } return draw(T.finished); }
      n = calm ? TEXT.length : n + 1; draw(); timer = setTimeout(tick, 170);
    };
    const go = to => {
      clearTimeout(timer); const was = state; state = to; last = to === 'finish';
      if (to === 'open') { if (n >= TEXT.length || was === 'stop') n = 0; const wait = !loaded; loaded = true; draw(wait ? (n ? T.again : T.loading) : T.writing); timer = setTimeout(() => { status.textContent = t(T.writing); tick(); }, wait ? 1300 : 200); }
      if (to === 'pause') { loaded = false; draw(T.paused); }
      if (to === 'finish') { if (n >= TEXT.length || !loaded) { loaded = false; draw(T.held); } else { draw(T.finishing); timer = setTimeout(tick, 200); } }
      if (to === 'stop') { loaded = false; draw(T.stopped); }
    };
    for (const k of keys) k.addEventListener('click', () => go(k.dataset.to));
    draw(T.writing); if (!calm) timer = setTimeout(tick, 900);
  }
}
