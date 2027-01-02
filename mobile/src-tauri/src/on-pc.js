// Runs in the page of a PC, never in the app's own page. It adds the way back to the list, and helps with files on Android.
// It has no rights that the page itself does not have.
(() => {
  if (!/^https?:$/.test(location.protocol) || location.hostname === 'tauri.localhost' || window.top !== window) return;
  // How a page gets the microphone in this app: Android's app records by itself (Ear.kt), and an iPhone gives it to a page that came over https.
  // An app from before this does not say it, and has no permission for it (src/ui/member/voice.js).
  window.atlasMic = /Android/.test(navigator.userAgent) ? 'app' : 'web';

  const style = (el, rules) => Object.assign(el.style, rules);

  const start = () => {
    const back = document.createElement('button');
    back.type = 'button'; back.id = 'atlas-pcs'; back.setAttribute('aria-label', 'Your PCs');
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), line = document.createElementNS(NS, 'path');
    for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '24', height: '24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
    line.setAttribute('d', 'M15 5l-7 7 7 7'); svg.append(line); back.append(svg);
    // The arrow itself, and not the 44 px around it, stands at the edge where the words of the page begin. The page may be older than the app.
    style(back, { flex: 'none', width: '44px', height: '44px', minHeight: '44px', minWidth: '44px', padding: '0', margin: '0', marginInlineStart: '-10px', marginInlineEnd: '-6px', border: '0', borderRadius: '50%', background: 'transparent', color: 'var(--text-2, inherit)', display: 'grid', placeItems: 'center' });
    // The words of the page, and with them its direction, may come later.
    const turn = () => { svg.style.transform = document.documentElement.dir === 'rtl' ? 'scaleX(-1)' : ''; };
    turn(); new MutationObserver(turn).observe(document.documentElement, { attributes: true, attributeFilter: ['dir'] });
    back.addEventListener('click', () => { location.href = 'atlas-pcs:'; });
    const bar = document.querySelector('header.bar');
    if (bar) bar.prepend(back);
    else { style(back, { position: 'fixed', left: '4px', bottom: '4px', zIndex: '9' }); document.body.append(back); }
    if (/Android/.test(navigator.userAgent)) notifying();
  };

  // A row in the menu that switches notifications for this PC, on the owner's own page only. Android itself does the work and checks it
  // (MainActivity.kt). An iPhone lets no app hold a line open, so there it is missing.
  const notifying = () => {
    const menu = document.getElementById('menu'), list = document.getElementById('menu-list');
    if (!menu || !list) return;
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), line = document.createElementNS(NS, 'path');
    const row = document.createElement('button'), words = document.createElement('span'), name = document.createElement('span'), caption = document.createElement('span');
    for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '20', height: '20', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
    line.setAttribute('d', 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4'); svg.append(line);
    row.type = 'button'; row.id = 'atlas-notify'; row.className = 'sheet-row'; row.setAttribute('role', 'switch');
    name.textContent = 'Notifications'; caption.className = 'small'; words.append(name, caption); row.append(svg, words);
    let on = false;
    window.atlasNotify = now => { on = now === true; caption.textContent = on ? 'On' : 'Off'; row.setAttribute('aria-checked', String(on)); };
    window.atlasNotify(false);
    row.addEventListener('click', () => { location.href = on ? 'atlas-notify:off' : 'atlas-notify:on'; });
    new MutationObserver(() => {
      if (!menu.hasAttribute('open')) return;
      if (!document.body.dataset.page) { row.remove(); return; }       // a guest
      if (list.lastChild !== row) list.append(row);
      location.href = 'atlas-notify:ask';
    }).observe(menu, { attributes: true, attributeFilter: ['open'] });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  // The code that came with the link, so that nobody has to type it.
  window.atlasCode = code => {
    const fill = () => { const box = document.getElementById('code'); if (box && !box.value) box.value = code; };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fill); else fill();
  };

  // Android's own way back (MainActivity.kt). True: something that lay over the page is closed. Otherwise the app goes to the list.
  window.atlasBack = () => {
    const open = document.querySelectorAll('dialog[open]'), top = open[open.length - 1];
    if (!top) return false;
    // As with Escape: the page may have something to say to it.
    if (top.dispatchEvent(new Event('cancel', { cancelable: true }))) top.close();
    return true;
  };

  let gone;
  window.atlasSay = words => {
    let box = document.getElementById('atlas-said');
    if (!box) {
      box = document.createElement('div'); box.id = 'atlas-said'; box.setAttribute('role', 'status');
      style(box, {
        position: 'fixed', left: '16px', right: '16px', zIndex: '10', maxWidth: '480px', margin: '0 auto', padding: '10px 16px', borderRadius: '16px', textAlign: 'center',
        background: 'var(--surface-3, var(--surface-2, #1f2b4a))', color: 'var(--text, #eaeef7)', font: '500 15px/1.4 var(--font, system-ui, sans-serif)', boxShadow: '0 4px 16px rgba(0, 0, 0, .3)',
      });
      // Above the line to type in, so that it covers neither that nor the keyboard.
      box.style.bottom = '88px'; box.style.bottom = 'calc(88px + env(safe-area-inset-bottom, 0px))';
      document.body.append(box);
    }
    box.textContent = words; box.hidden = false;
    clearTimeout(gone); gone = setTimeout(() => { box.hidden = true; }, 6000);
  };

  // Android hands the app only the address of a download. A file the page made itself (a blob) has none that works
  // outside the page, so its content and its name travel in the address. The page may not fetch a blob (its own rules
  // forbid it), so the blobs it makes are kept here until the page lets go of them.
  if (/Android/.test(navigator.userAgent)) {
    const made = new Map(), create = URL.createObjectURL, forget = URL.revokeObjectURL;
    URL.createObjectURL = b => { const url = create.call(URL, b); made.set(url, b); return url; };
    URL.revokeObjectURL = url => { made.delete(url); forget.call(URL, url); };
    document.addEventListener('click', e => {
      const a = e.target instanceof Element && e.target.closest('a[download]'), blob = a && made.get(a.href);
      if (!blob) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const name = a.download, r = new FileReader();
      r.onload = () => {
        const to = document.createElement('a');
        to.href = `data:application/octet-stream;name=${encodeURIComponent(name)};base64,${r.result.slice(r.result.indexOf(',') + 1)}`;
        to.download = name; to.hidden = true; document.body.append(to); to.click(); to.remove();
      };
      r.onerror = () => window.atlasSay('The file could not be saved. Use Copy instead.');
      r.readAsDataURL(blob);
    }, true);
  }
})();
