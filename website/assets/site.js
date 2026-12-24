// The website works without this file. It adds: the menu on a phone, Copy buttons, the newest version, and the imitation of the switch.
{
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  document.documentElement.classList.add('js');

  const menu = $('.menu'), nav = $('#nav');
  menu.addEventListener('click', () => menu.setAttribute('aria-expanded', nav.classList.toggle('open')));
  const side = $('.side'); if (side && matchMedia('(max-width:900px)').matches) side.open = false;

  for (const pre of $$('pre')) {
    const box = document.createElement('div'), b = document.createElement('button');
    box.className = 'code'; b.type = 'button'; b.className = 'btn copy'; b.textContent = 'Copy';
    pre.replaceWith(box); box.append(pre, b);
    b.addEventListener('click', async () => { try { await navigator.clipboard.writeText(pre.textContent.trim()); b.textContent = 'Copied'; } catch { getSelection().selectAllChildren(pre); b.textContent = 'Selected'; } setTimeout(() => { b.textContent = 'Copy'; }, 2000); });
  }
  for (const t of $$('table.stack')) { const heads = $$('thead th', t).map(x => x.textContent); for (const r of $$('tbody tr', t)) [...r.cells].forEach((c, i) => { if (i && heads.length > 2 && heads[i]) c.dataset.l = heads[i]; }); }

  // ---- The newest version, from the releases page. What is in the page already is the newest one when the site was built.
  const REPO = 'jeremy-nightcurrentlabs/atlas-ai-command', DOWNLOADS = `https://github.com/${REPO}/releases/download/`;
  const parts = v => v.replace(/^v/, '').split(/[.-]/).map(x => (/^\d+$/.test(x) ? +x : x === 'beta' ? -1 : 0));
  const newer = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d > 0; } return false; };
  const show = r => {
    for (const e of $$('[data-since]')) e.hidden = !newer(e.dataset.since, r.tag);
    for (const e of $$('[data-unreleased]')) e.hidden = !newer(e.dataset.unreleased, r.tag);
    for (const e of $$('[data-version]')) e.textContent = r.tag.replace(/^v/, '');
    for (const a of $$('[data-file]')) { const f = r.files.find(x => x.name.endsWith(a.dataset.file)); if (!f) continue; a.href = f.url; const s = $(`[data-size="${a.dataset.file}"]`); if (s) s.textContent = (f.size / 1e9).toFixed(1) + ' GB'; }
    for (const e of $$('[data-date]')) e.textContent = new Date(r.date).toLocaleDateString('en-US', { dateStyle: 'long' });
  };
  const newest = async () => {
    const KEY = 'atlas-release', built = document.body.dataset.release;
    try { const k = JSON.parse(sessionStorage.getItem(KEY)); if (k && Date.now() - k.at < 600000 && k.r?.tag) return show(k.r); } catch {}
    try {
      const a = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=10`, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(6000) });
      if (!a.ok) return;
      const x = (await a.json()).filter(v => !v.draft && /^v[\d.]+(-beta\.\d+)?$/.test(v.tag_name) && v.assets.some(f => f.name.endsWith('.exe'))).reduce((m, v) => (!m || newer(v.tag_name, m.tag_name) ? v : m), null);
      if (!x || newer(built, x.tag_name)) return;
      const r = { tag: x.tag_name, date: x.published_at, files: x.assets.filter(f => f.browser_download_url.startsWith(DOWNLOADS)).map(f => ({ name: f.name, url: f.browser_download_url, size: +f.size })) };
      show(r); try { sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), r })); } catch {}
    } catch {}
  };
  if ($('[data-since],[data-version],[data-unreleased]')) newest();

  const ua = navigator.userAgent, sys = /Android|iPhone|iPad/.test(ua) ? '' : /Windows/.test(ua) ? 'win' : /Linux/.test(ua) ? 'linux' : '';
  const mine = sys && $(`[data-system="${sys}"] .yours`); if (mine) mine.hidden = false;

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
