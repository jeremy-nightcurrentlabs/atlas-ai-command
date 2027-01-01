// What a previewed page tells the Workspace screen around it: the faults it runs into, and the thing the person points at.
// This runs inside the page (see standIn in preview.ts), before the page's own scripts.
//
// The page is a stranger, and this helper lives on its ground: the page can change it or send the same messages itself.
// So nothing here is trusted. The screen checks every message again (src/ui/point-words.js) and treats it as words from the page.
// In the other direction the screen sends two fixed words, "start pointing" and "stop pointing", and the words the person looks for on the page
// (preview-find.ts). The page learns nothing else.

/** Runs in the page. It must stand alone: it is sent as text, so it may use nothing from this file. before: how many lines were put in front of the page's own. */
export function report(before = 0) {
  const up = window.parent;
  if (!up || up === window) return;
  const home = location.origin;
  const sent = { fault: 0, thing: 0, over: 0 };      // a fault at every picture of a game must not use up what pointing needs
  const cut = (s: unknown, n: number) => String(s ?? '').slice(0, n);
  // Only to the screen at Atlas's own address: if the window around the page is ever something else, nothing arrives.
  const tell = (m: Record<string, string | number>) => { if (sent[m.kind as 'fault']++ < 60) try { up.postMessage({ atlas: 'preview', ...m }, home); } catch { /* then without */ } };

  // Faults: a script that stops, a file that does not load, and something the preview refused to load.
  addEventListener('error', (e: any) => {
    const t = e.target;
    if (t && t !== window && t.nodeType === 1) tell({ kind: 'fault', what: 'load', text: cut(t.currentSrc || t.src || t.href || t.data, 300), tag: cut(t.localName, 20) });
    // In the page's own text the lines are counted without the lines that were put in front of it.
    else tell({ kind: 'fault', what: 'error', text: cut(e.message, 300), file: cut(e.filename, 300), line: (e.lineno | 0) - (e.filename === location.href.split('#')[0] && e.lineno > before ? before : 0) });
  }, true);
  addEventListener('unhandledrejection', (e: any) => tell({ kind: 'fault', what: 'error', text: cut(e.reason?.message ?? e.reason, 300), file: '', line: 0 }));
  document.addEventListener('securitypolicyviolation', (e: any) => tell({ kind: 'fault', what: 'blocked', text: cut(e.blockedURI, 300), tag: cut(e.effectiveDirective, 20) }));

  // Pointing: the thing under the pointer gets a frame, a click chooses it, Escape leaves. The page gets none of these clicks.
  let ring: HTMLElement | null = null, look: HTMLElement | null = null, on = false;
  const name = (x: Element) => x.localName + (x.id ? '#' + x.id : '') + [...x.classList].slice(0, 3).map(c => '.' + c).join('');
  const under = (e: MouseEvent): Element | null => { let x = document.elementFromPoint(e.clientX, e.clientY); while (x?.shadowRoot?.elementFromPoint(e.clientX, e.clientY) && x.shadowRoot.elementFromPoint(e.clientX, e.clientY) !== x) x = x.shadowRoot.elementFromPoint(e.clientX, e.clientY); return x; };
  const move = (e: MouseEvent) => {
    const x = under(e); if (!x || !ring) return;
    const r = x.getBoundingClientRect();
    ring.style.cssText = `all:initial;position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;outline:2px solid #1f6feb;outline-offset:1px;background:#1f6feb22;border-radius:3px`;
  };
  const pick = (e: MouseEvent) => {
    const x = under(e); if (!x) return;
    const r = x.getBoundingClientRect(), cs = getComputedStyle(x), any = x as any, like = x.parentElement ? [...x.parentElement.children].filter(c => c.localName === x.localName) : [x];
    const path: string[] = []; for (let p = x.parentElement; p && path.length < 4 && p !== document.documentElement; p = p.parentElement) path.unshift(name(p));
    const m: Record<string, string | number> = { kind: 'thing', tag: cut(x.localName, 40), id: cut(x.id, 80), classes: cut([...x.classList].join(' '), 200),
      text: cut(String(any.innerText || any.value || any.alt || x.getAttribute('aria-label') || x.getAttribute('title') || '').trim().replace(/\s+/g, ' '), 120),
      path: cut(path.join(' > '), 300), attr: cut(['src', 'href', 'type', 'name'].filter(a => x.getAttribute(a)).map(a => `${a}="${cut(x.getAttribute(a), 60)}"`).join(' '), 200),
      styles: cut(['color', 'background-color', 'font-size', 'font-weight', 'font-family', 'display', 'position', 'padding', 'margin', 'border-radius'].map(k => `${k}: ${cs.getPropertyValue(k)}`).join('; '), 500),
      x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), vw: innerWidth, vh: innerHeight, nth: like.indexOf(x) + 1, of: like.length };
    // A canvas has no parts inside, so the point in it is told, counted in its own drawing size.
    if (x.localName === 'canvas' && r.width && r.height) Object.assign(m, { px: Math.round((e.clientX - r.left) * any.width / r.width), py: Math.round((e.clientY - r.top) * any.height / r.height), cw: any.width | 0, ch: any.height | 0 });
    tell(m);
  };
  const KINDS = ['mousemove', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'keydown'];
  const each = (e: any) => {
    if (e.type === 'keydown') { if (e.key !== 'Escape') return; stop(); tell({ kind: 'over' }); }
    else if (e.type === 'mousemove') return move(e);
    else if (e.type === 'click') { pick(e); stop(); }
    if (e.cancelable) e.preventDefault(); e.stopImmediatePropagation();
  };
  const start = () => {
    if (on) return; on = true;
    ring = document.createElement('div'); look = document.createElement('style'); look.textContent = '*{cursor:crosshair!important}';
    (document.body || document.documentElement).append(ring, look);
    for (const k of KINDS) addEventListener(k, each, { capture: true, passive: false });
  };
  const stop = () => { if (!on) return; on = false; ring?.remove(); look?.remove(); ring = look = null; for (const k of KINDS) removeEventListener(k, each, { capture: true }); };
  addEventListener('message', e => {
    if (e.source !== up || (e.data !== 'atlas-point-on' && e.data !== 'atlas-point-off')) return;
    e.stopImmediatePropagation();
    if (e.data === 'atlas-point-on') start(); else stop();
  }, true);
}
