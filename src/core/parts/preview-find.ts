// Ctrl+F in a previewed page. The page runs closed in, so the screen around it cannot read it: this helper looks for the words inside the
// page, marks them without changing the page, and tells the screen how many there are.
//
// Like preview-report.ts it lives on the ground of a stranger, and nothing it says is trusted: the screen takes two numbers from it, for
// "2 of 5", and that the person pressed Ctrl+F while the keyboard was in the page. The page can learn which words are looked for in it, and
// has nowhere to send them.

/** Runs in the page. It must stand alone: it is sent as text, so it may use nothing from this file. */
export function finder() {
  const up = window.parent, marks = (window as any).CSS?.highlights, Mark = (window as any).Highlight;
  if (!up || up === window || !marks || !Mark) return;
  const home = location.origin, MOST = 1000;
  let words = '', found: Range[] = [], now = 0, look: HTMLStyleElement | null = null, timer = 0;
  const tell = (m: object) => { try { up.postMessage({ atlas: 'preview', ...m }, home); } catch { /* then without */ } };
  const show = (move: boolean) => {
    const r = found[now]; marks.delete('atlas-find'); marks.delete('atlas-find-now');
    if (r) { marks.set('atlas-find', new Mark(...found)); const one = new Mark(r); one.priority = 1; marks.set('atlas-find-now', one); }
    tell({ kind: 'found', n: r ? now + 1 : 0, of: found.length });
    if (!r || !move) return;
    const b = r.getBoundingClientRect(); if (b.top < 10 || b.bottom > innerHeight - 10 || b.left < 0 || b.right > innerWidth) r.startContainer.parentElement?.scrollIntoView({ block: 'center', inline: 'nearest' });
  };
  const seek = (stay: boolean) => {
    const low = (s: string) => { const l = s.toLowerCase(); return (l.length === s.length ? l : s).replace(/\s/g, ' '); }, want = low(words.trim().replace(/\s+/g, ' ')), was = now; found = [];
    if (want && document.body) {
      // Words may go on into bold letters, but never into another paragraph.
      const inline = new Map<Element, boolean>(), walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let block: Element | null = null, all = '', nodes: { n: Text; at: number }[] = [];
      const end = () => {
        const spot = (i: number) => { let k = nodes.length - 1; while (nodes[k].at > i) k--; return [nodes[k].n, i - nodes[k].at] as const; };
        for (let f = all.indexOf(want); f >= 0 && found.length < MOST; f = all.indexOf(want, f + want.length)) { const r = new Range(), a = spot(f), z = spot(f + want.length - 1); r.setStart(a[0], a[1]); r.setEnd(z[0], z[1] + 1); found.push(r); }
        all = ''; nodes = [];
      };
      for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
        const p = n.parentElement; if (!p || p.closest('script, style, noscript, textarea, select, template') || !p.getClientRects().length || getComputedStyle(p).visibility !== 'visible') continue;
        let b: Element = p; for (;;) { let i = inline.get(b); if (i === undefined) inline.set(b, i = getComputedStyle(b).display === 'inline'); if (!i || !b.parentElement) break; b = b.parentElement; }
        if (b !== block) { end(); block = b; }
        nodes.push({ n, at: all.length }); all += low(n.data);
      }
      end();
    }
    now = stay ? Math.max(0, Math.min(was, found.length - 1)) : Math.max(0, found.findIndex(r => r.getBoundingClientRect().bottom > 0));
    show(!stay);
  };
  // A page that draws itself anew is looked through again, without moving it.
  const changes = new MutationObserver(() => { clearTimeout(timer); timer = window.setTimeout(() => seek(true), 300); });
  addEventListener('message', e => {
    if (e.source !== up || e.data?.atlas !== 'find') return;
    e.stopImmediatePropagation();
    const d = e.data; clearTimeout(timer);
    if (typeof d.words !== 'string' || !d.words) { words = ''; found = []; changes.disconnect(); look?.remove(); look = null; show(false); return; }
    if (!look) { look = document.createElement('style'); look.textContent = '::highlight(atlas-find){background:#ffe08a;color:#1d2433}::highlight(atlas-find-now){background:#ff9f43;color:#1d2433}'; document.documentElement.append(look); changes.observe(document.documentElement, { childList: true, subtree: true, characterData: true }); }
    if (d.words === words && (d.step === 1 || d.step === -1)) { if (found.length) { now = (now + d.step + found.length) % found.length; show(true); } return; }
    words = d.words.slice(0, 200); seek(d.stay === true);
  }, true);
  // A page that uses Ctrl+F itself keeps it.
  addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f' && !e.defaultPrevented && e.isTrusted) { tell({ kind: 'seek' }); } });
}
