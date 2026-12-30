// Runs in the page of a PC, never in the app's own page. It adds the way back to the list, and helps with files on Android.
// It has no rights that the page itself does not have.
(() => {
  if (!/^https?:$/.test(location.protocol) || location.hostname === 'tauri.localhost' || window.top !== window) return;
  const style = (el, rules) => Object.assign(el.style, rules);

  const start = () => {
    const back = document.createElement('button');
    back.type = 'button'; back.id = 'atlas-pcs'; back.setAttribute('aria-label', 'Your PCs');
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), line = document.createElementNS(NS, 'path');
    for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '26', height: '26', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
    line.setAttribute('d', 'M15 5l-7 7 7 7'); svg.append(line); back.append(svg);
    style(back, { flex: 'none', width: '48px', height: '48px', minHeight: '48px', padding: '0', margin: '0 -4px 0 -10px', border: '0', background: 'transparent', color: 'inherit', display: 'grid', placeItems: 'center' });
    back.addEventListener('click', () => { location.href = 'atlas-pcs:'; });
    const bar = document.querySelector('header.bar');
    if (bar) bar.prepend(back);
    else { style(back, { position: 'fixed', left: '4px', bottom: '4px', zIndex: '9' }); document.body.append(back); }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  // The code that came with the link, so that nobody has to type it.
  window.atlasCode = code => {
    const fill = () => { const box = document.getElementById('code'); if (box && !box.value) box.value = code; };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fill); else fill();
  };

  let gone;
  window.atlasSay = words => {
    let box = document.getElementById('atlas-said');
    if (!box) {
      box = document.createElement('div'); box.id = 'atlas-said'; box.setAttribute('role', 'status');
      style(box, { position: 'fixed', left: '16px', right: '16px', bottom: '16px', zIndex: '10', padding: '14px 16px', borderRadius: '10px', background: '#0d1426', color: '#e8edf7', border: '1px solid #d8b46a', font: 'inherit' });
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
