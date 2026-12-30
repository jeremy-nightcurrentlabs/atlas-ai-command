// What Atlas runs inside a page: it reads what a person would see, numbers what can be used, and says where it is.
//
// It runs in a world of its own (an "isolated world"): it sees the page, but the page's scripts can neither see nor change it.
// It is handed over as text, so it uses nothing from outside its own braces.

/** What Atlas knows about one thing on the page that can be used. */
export type Thing = { role: string; name: string; submits?: boolean; post?: boolean; search?: boolean; secret?: boolean; file?: boolean };
export type Seen = { title: string; lines: string[]; things: Record<string, Thing>; frames: string[]; url?: string };

export function inPage(): void {
  const g = globalThis as any; if (g.atlasEyes) return;
  const refs = new Map<number, any>(), nums = new WeakMap<any, number>(); let last = 0, changed = Date.now();
  const tidy = (s: any, n = 120) => { const t = String(s ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
  const tag = (el: any) => String(el.tagName).toLowerCase(), at = (el: any, k: string) => el.getAttribute?.(k) ?? '';
  const watch = (doc: any) => { try { new MutationObserver(() => { changed = Date.now(); }).observe(doc, { childList: true, subtree: true, characterData: true, attributes: true }); } catch { /* read without it */ } };
  watch(document);
  const kind = (el: any): string => {
    const t = tag(el), r = at(el, 'role').toLowerCase().split(' ')[0], type = String(el.type ?? '').toLowerCase();
    if (t === 'input') return type === 'hidden' ? '' : ['submit', 'button', 'image', 'reset'].includes(type) ? 'button' : ['checkbox', 'radio'].includes(type) ? type : type === 'file' ? 'file' : ['range', 'color'].includes(type) ? 'slider' : 'field';
    if (t === 'textarea') return 'field'; if (t === 'select') return 'choice'; if (t === 'button' || t === 'summary') return 'button';
    if (el.isContentEditable && !el.parentElement?.isContentEditable) return 'field';
    if (['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'option', 'menuitemcheckbox', 'menuitemradio', 'treeitem'].includes(r)) return r;
    if (['textbox', 'searchbox'].includes(r)) return 'field';
    if (t === 'a' && el.hasAttribute('href')) return /^(#$|javascript:)/i.test(at(el, 'href').trim()) ? 'button' : 'link';      // a link that leads nowhere does something, like a button
    if ((el.hasAttribute?.('onclick') || (at(el, 'tabindex') === '0' && getComputedStyle(el).cursor === 'pointer')) && !el.querySelector('a[href],button,input,select,textarea,[role=button]')) return 'button';
    return '';
  };
  const nameOf = (el: any): string => {
    const by = at(el, 'aria-labelledby').split(/\s+/).filter(Boolean).map((id: string) => el.getRootNode().getElementById?.(id)?.textContent ?? '').join(' ');
    const label = el.labels ? [...el.labels].map((l: any) => { const c = l.cloneNode(true); for (const x of c.querySelectorAll('select,textarea,input,button,script,style')) x.remove(); return c.textContent; }).join(' ') : '';
    const t = tag(el), own = t === 'input' ? (['submit', 'button', 'reset'].includes(el.type) ? el.value || el.type : '') : t === 'select' || t === 'textarea' || el.isContentEditable ? '' : el.innerText;
    const pic = [...(el.querySelectorAll?.('img[alt],svg title,[aria-label]') ?? [])].map((p: any) => at(p, 'alt') || at(p, 'aria-label') || p.textContent).join(' ');
    return [by, at(el, 'aria-label'), label, own, at(el, 'placeholder'), at(el, 'alt'), pic, at(el, 'title'), at(el, 'name')].map(v => tidy(v)).find(Boolean) ?? '';
  };
  const about = (el: any) => {
    const role = kind(el), t = tag(el), type = String(el.type ?? '').toLowerCase(), form = el.form ?? el.closest?.('form'), name = nameOf(el);
    const words = [at(el, 'name'), el.id, at(el, 'autocomplete'), name].join(' ').toLowerCase();
    const post = !!form && String(el.formMethod && el.hasAttribute('formmethod') ? el.formMethod : form.getAttribute('method') ?? '').toLowerCase() === 'post';
    const out: any = { role, name };
    if (role === 'button' && form && (type === 'submit' || type === 'image')) out.submits = true;
    if (post) out.post = true;
    if (role === 'field' && !post && (type === 'search' || at(el, 'role') === 'searchbox' || at(form ?? el, 'role') === 'search' || /^(q|query|search|s|keywords?)$/i.test(at(el, 'name')) || (form && String(form.getAttribute('method')).toLowerCase() === 'get'))) out.search = true;
    if (role === 'field' && (type === 'password' || /\bcc-|one-time-code|(current|new)-password|passw(or)?d|passcode|\bcvv\b|\bcvc\b|security.?code|card.?num|\biban\b|\bssn\b|social.?security|\bpin\b/.test(words))) out.secret = true;
    if (role === 'file') out.file = true;
    return { out, t, type };
  };
  const shown = (el: any) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
  g.atlasEyes = {
    quiet: () => Date.now() - changed,
    read(): Seen {
      const lines: string[] = [], things: Record<string, any> = {}, frames: string[] = []; let line = ''; refs.clear();
      const end = () => { const l = tidy(line, 2000); if (l && l !== lines.at(-1)) lines.push(l); line = ''; };
      // What the page is about comes first, and its menus after that: a model may only read the first part.
      let left = 40_000, first: any = null;
      const walk = (node: any, inline: boolean) => {
        if (left-- < 0) return;
        if (node.nodeType === 3) { if (/\S/.test(node.data) && node.parentElement && shown(node.parentElement)) line += node.data; else if (line) line += ' '; return; }
        if (node.nodeType !== 1) { for (const c of node.childNodes) walk(c, inline); return; }
        const el = node, t = tag(el);
        if (['script', 'style', 'noscript', 'template', 'svg', 'head', 'canvas', 'video', 'audio'].includes(t)) return;
        const css = el.ownerDocument.defaultView.getComputedStyle(el); if (css.display === 'none') return;
        const role = kind(el), tick = role === 'checkbox' || role === 'radio' || role === 'file';
        if (Number(css.opacity) < 0.05 && !tick) return;
        if (Number.parseFloat(css.fontSize) < 3 && !tick) return;
        if (!tick && css.overflow !== 'visible' && css.display !== 'contents' && !shown(el)) return;      // folded up, such as a closed menu
        if (el === first) return;
        if (t === 'iframe' || t === 'frame') {
          if (!shown(el)) return; end(); let doc: any = null; try { doc = el.contentDocument; } catch { /* another site */ }
          if (doc?.documentElement) { watch(doc); walk(doc.documentElement, false); end(); } else { let from = ''; try { from = new URL(el.src).hostname; } catch { /* no address */ } if (from) frames.push(from); }
          return;
        }
        if (role && css.visibility === 'visible' && (tick || shown(el))) {
          const { out, type } = about(el); let n = nums.get(el); if (!n) { n = ++last; nums.set(el, n); }
          refs.set(n, el); things[n] = out;
          let more = '';
          if (role === 'field') more = out.secret ? ' (private: only the owner fills this in)' : ` = "${tidy(el.isContentEditable ? el.innerText : el.value, 80)}"`;
          else if (role === 'choice') more = ` = "${tidy(el.selectedOptions?.[0]?.label, 60)}", choices: ${[...el.options].slice(0, 25).map((o: any) => tidy(o.label, 40)).join(' | ')}${el.options.length > 25 ? ' | …' : ''}`;
          else if (tick && role !== 'file') more = el.checked || at(el, 'aria-checked') === 'true' ? ' (on)' : ' (off)';
          else if (at(el, 'aria-checked')) more = at(el, 'aria-checked') === 'true' ? ' (on)' : ' (off)';
          else if (at(el, 'aria-selected') === 'true') more = ' (chosen)';
          if (el.disabled || at(el, 'aria-disabled') === 'true') more += ' (cannot be used now)';
          end(); lines.push(`[${n}] ${role}${type === 'password' ? ' for a password' : ''} "${out.name}"${more}`); return;
        }
        const block = !css.display.startsWith('inline') && css.display !== 'contents'; if (block || t === 'br') end();
        if (/^h[1-6]$/.test(t)) line += '# '; if (t === 'img' && at(el, 'alt') && shown(el)) line += ` (picture: ${tidy(at(el, 'alt'), 80)}) `;
        if (t === 'td' || t === 'th') line += ' ';
        const kids = el.shadowRoot ? [el.shadowRoot] : t === 'slot' && el.assignedNodes().length ? el.assignedNodes() : el.childNodes;
        if (css.visibility === 'visible' || el.children.length) for (const c of kids) { if (c.nodeType === 3 && (css.visibility !== 'visible' || (t === 'label' && el.control))) continue;      // the words of a label stand at its field
          walk(c, !block); }
        if (block) end();
      };
      const main: any = document.querySelector('main,[role=main]');
      if (main && shown(main)) { walk(main, false); end(); if (lines.length > 3) { first = main; lines.push('--- Around it: menus and the like ---'); } else lines.length = 0; }
      if (document.body) walk(document.body, false); end();
      // The search field of the whole site stands among the menus, but is what is needed most.
      const cut = first ? lines.findIndex(l => l.startsWith('--- Around it')) : -1;
      if (cut > 0) { const at2 = lines.findIndex((l, i) => i > cut && things[/^\[(\d+)\]/.exec(l)?.[1] ?? '']?.search); if (at2 > 0) lines.unshift(...lines.splice(at2, 1)); }
      return { title: tidy(document.title, 200), lines, things, frames: [...new Set(frames)], url: location.href };
    },
    /** Brings a thing into view and says where its middle is, and what it is right now. */
    find(n: number) {
      const el = refs.get(n); if (!el?.isConnected) return null;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      let r = el.getBoundingClientRect(); let hidden = '';
      if (r.width <= 1 || r.height <= 1) { const l = el.labels?.[0]; if (l) r = l.getBoundingClientRect(); }
      let x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = el.getRootNode().elementFromPoint?.(x, y);
      if (hit && hit !== el && !el.contains(hit) && !hit.contains(el) && ![...(el.labels ?? [])].some((l: any) => l.contains(hit))) hidden = tidy(hit.innerText || nameOf(hit) || tag(hit), 80) || 'something else';
      const { out } = about(el);
      for (let w = el.ownerDocument.defaultView; w && w !== globalThis && w.frameElement; w = w.parent) { const f = w.frameElement.getBoundingClientRect(); x += f.left + w.frameElement.clientLeft; y += f.top + w.frameElement.clientTop; }
      return { x, y, w: r.width, h: r.height, hidden, thing: out, disabled: !!el.disabled, multi: tag(el) === 'textarea' || !!el.isContentEditable };
    },
    /** Marks what stands in a field, so that what is typed next takes its place. */
    pick(n: number) {
      const el = refs.get(n); if (!el?.isConnected) return false; el.focus();
      if (el.isContentEditable) { const s = el.ownerDocument.getSelection(); s.selectAllChildren(el); } else { try { el.select(); } catch { /* some kinds of field have no marking */ } }
      let on = el.getRootNode().activeElement; return on === el || el.contains(on);
    },
    /** Fields that take no typing (dates and the like) are set, and the page is told. */
    set(n: number, text: string) {
      const el = refs.get(n); if (!el?.isConnected) return 'gone';
      if (tag(el) === 'select') {
        const want = text.trim().toLowerCase(), all = [...el.options] as any[], o = all.find(x => x.label.trim().toLowerCase() === want || x.value.toLowerCase() === want) ?? all.find(x => x.label.toLowerCase().includes(want));
        if (!o || o.disabled) return 'none'; o.selected = true;
      } else el.value = text;
      for (const e of ['input', 'change']) el.dispatchEvent(new Event(e, { bubbles: true })); return 'ok';
    },
    where() { return location.href; },
    typed(n: number) { return refs.get(n)?.type ?? ''; },
    scroll(n: number) { const before = scrollY; scrollBy({ top: innerHeight * 0.85 * n, behavior: 'instant' }); return before !== scrollY; },
  };
}
