// Reads the Markdown of an answer and draws it, also while the answer is still being written.
// Nothing in a text is ever treated as HTML: every word becomes a text node, links go to web and mail addresses only,
// and pictures are never loaded. It works in three steps: lines become blocks, blocks become a light tree of plain
// objects, and the tree is compared with the one drawn before, so that only what changed is touched. What a reader has
// selected, scrolled or opened further up stays as it is.
//   render(el, text, { code, live })   code(lang, text, before) gives the box for a finished piece of code
// Every step walks the text once: a strange answer may look plain, but it can't make the phone hang.

const DEEP = 12;      // lists and quotes inside each other; further down it is plain text
const MARKS = 16;     // open ** and * that are remembered in a row
const COLUMNS = 100;

const words = text => ({ text });
const tag = (name, attrs, kids) => ({ tag: name, attrs, kids });
const plain = kids => kids.map(k => k.text ?? (k.tag === 'br' ? ' ' : plain(k.kids))).join('');
const isAddress = href => /^https?:\/\/[^\s/?#]/i.test(href) || /^mailto:[^\s@]+@[^\s@]/i.test(href);
const anchor = (href, kids) => tag('a', { href, target: '_blank', rel: 'noopener noreferrer' }, kids);

/* ---- words in a line ---- */

const SPECIAL = /[\\`*_~[\]!<&$\n]|\bhttps?:\/\/|\bwww\.(?=[\w-]+\.)/gi;
const BARE = /[^\s<>"`[\]|\\\u2018-\u201F\u3000-\u303F\uFF00-\uFFEF]+/y;
const ANGLE = /<((?:https?:\/\/|mailto:)[^\s<>]{1,2000}|[\w.+-]{1,64}@[\w.-]{1,250})>/iy;
const ENTITY = /&(amp|lt|gt|quot|nbsp|#39);/y, ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00A0', '#39': '\'' };
const BREAK = /<br ?\/?>/iy;
const TITLE = /[ \t]{0,20}(?:[ \t]"[^"]*"|[ \t]'[^']*')?[ \t]{0,20}\)/y;
const isPunct = c => /[\p{P}\p{S}\uD800-\uDFFF]/u.test(c);
const at = (re, s, i) => { re.lastIndex = i; return re.exec(s); };

/** A web address without the full stop, comma or bracket that belongs to the sentence around it. */
function trimAddress(url) {
  let open = 0, end = url.length;
  for (const c of url) if (c === '(') open++; else if (c === ')') open--;
  for (; end > 0; end--) {
    const c = url[end - 1];
    if (c === ')' && open < 0) open++; else if (!'.,;:!?\'*_~…'.includes(c)) break;
  }
  return url.slice(0, end);
}

/** What stands in the round brackets of a link. null: it is no link. cut: the text ends in the middle of it. */
function target(s, i, img) {
  if (img && s.startsWith('data:', i)) { const end = s.indexOf(')', i); return end < 0 ? { cut: true } : { href: s.slice(i, i + 24) + '…', end: end + 1 }; }
  while (s[i] === ' ') i++;
  let j = i, href;
  const most = Math.min(s.length, i + 2000);
  if (s[i] === '<') {
    while (j < most && s[j] !== '>' && s[j] !== '\n') j++;
    if (j >= s.length) return { cut: true };
    if (s[j] !== '>') return null;
    href = s.slice(i + 1, j++);
  } else {
    let deep = 0;
    for (; j < most && !/\s/.test(s[j]); j++) {
      if (s[j] === '\\' && j + 1 < most) j++; else if (s[j] === '(') { if (++deep > 32) return null; } else if (s[j] === ')' && deep-- === 0) break;
    }
    if (j >= s.length) return { cut: true };
    href = s.slice(i, j);
  }
  const m = at(TITLE, s, j);
  if (m) return { href: href.replace(/\\([!-/:-@[-`{-~])/g, '$1'), end: j + m[0].length };
  return s.indexOf('\n', j) < 0 && s.indexOf(')', j) < 0 ? { cut: true } : null;
}

/** Cuts a text into words, code, addresses and marks, and finds out which brackets are links. */
function pieces(s, live) {
  const out = [], brackets = [], ticks = new Map(), formula = { '(': -2, '[': -2 }, lastRound = s.lastIndexOf(')');
  let buf = '', i = 0;
  const flush = () => { if (buf) out.push({ k: 'text', v: buf }); buf = ''; };
  const add = piece => { flush(); out.push(piece); return piece; };
  // Where the runs of ticks are, by their length, so that no run is ever looked for twice.
  const runs = s.includes('`') ? s.matchAll(/`+/g) : [];
  for (const m of runs) { const n = m[0].length; if (!ticks.has(n)) ticks.set(n, { at: 0, all: [] }); ticks.get(n).all.push(m.index); }
  const isFormula = t => t.length <= 1000 && /[\\^_{}=]/.test(t) && !t.includes('`') && !t.includes('**');

  while (i < s.length) {
    const m = at(SPECIAL, s, i);
    if (!m) { buf += s.slice(i); break; }
    buf += s.slice(i, m.index); i = m.index;
    const c = s[i], next = s[i + 1] ?? '';
    if (m[0].length > 1) {   // an address without brackets around it
      const url = trimAddress(at(BARE, s, i)[0]), href = /^www/i.test(url) ? 'https://' + url : url;
      if (isAddress(href)) add({ k: 'a', href, v: url }); else buf += url || c;
      i += url.length || 1;
    } else if (c === '\n') { add({ k: 'br' }); i++; }
    else if (c === '\\') {
      if (next === '(' || next === '[') {
        const close = next === '(' ? '\\)' : '\\]';
        if (formula[next] !== -1 && formula[next] < i) formula[next] = s.indexOf(close, i + 2);
        const end = formula[next];
        if (end > 0 && isFormula(s.slice(i + 2, Math.min(end, i + 1003)))) { buf += s.slice(i, end + 2); i = end + 2; continue; }
      }
      if (next === '\n') { add({ k: 'br' }); i += 2; }
      else if (next && /[!-/:-@[-`{-~]/.test(next)) { buf += next; i += 2; }
      else { if (next || !live) buf += c; i++; }
    } else if (c === '`') {
      let n = 1; while (s[i + n] === '`') n++;
      const same = ticks.get(n), from = i + n;
      while (same && same.at < same.all.length && same.all[same.at] < from) same.at++;
      const end = same?.all[same.at];
      if (end !== undefined) {
        let v = s.slice(from, end).replaceAll('\n', ' ');
        if (v.length > 2 && v.startsWith(' ') && v.endsWith(' ') && v.trim()) v = v.slice(1, -1);
        add({ k: 'code', v }); i = end + n;
      } else if (live && s.length - from <= 200 && !/\w/.test(s[i - 1] ?? '') && s.indexOf('\n', from) < 0) {
        // The closing tick is still to come.
        let v = s.slice(from); while (v.endsWith('`')) v = v.slice(0, -1);
        if (v.trim()) add({ k: 'code', v: v.trimStart() });
        i = s.length;
      } else { buf += s.slice(i, from); i = from; }
    } else if (c === '*' || c === '_' || c === '~') {
      let n = 1; while (s[i + n] === c) n++;
      const before = s[i - 1] ?? '', after = s[i + n] ?? '';
      if (n > 6 || (c === '~' && n !== 2 && !(live && !after))) buf += s.slice(i, i + n); else add({ k: 'mark', c, n, before, after, letter: s[i - 2] ?? '', last: live && !after });
      i += n;
    } else if (c === '[' || (c === '!' && next === '[')) {
      flush();
      const piece = { k: '[', img: c === '!', v: c === '!' ? '![' : '[', from: i, before: s[i - 1] ?? '' };
      out.push(piece); brackets.push(piece); if (brackets.length > 100) brackets.shift();
      i += piece.v.length;
    } else if (c === ']') {
      const open = brackets.pop();
      if (live && open && i === s.length - 1 && !open.off && !/\w/.test(open.before)) { open.v = ''; i++; continue; }   // "(" may follow
      const to = open && !open.off && next === '(' && (live || lastRound > i) ? target(s, i + 2, open.img) : null;
      if (to?.cut && live) { open.v = ''; break; }
      if (to && !to.cut) {
        open.link = to.href; add({ k: ']' }); i = to.end;
        if (!open.img) for (const b of brackets) if (!b.img) b.off = true;   // no link inside a link
      } else { buf += c; i++; }
    } else if (c === '<') {
      const a = at(ANGLE, s, i), br = a ? null : at(BREAK, s, i);
      if (a) add({ k: 'a', href: /^(?:https?|mailto):/i.test(a[1]) ? a[1] : 'mailto:' + a[1], v: a[1].replace(/^mailto:/i, '') }); else if (br) add({ k: 'br' }); else buf += c;
      i += (a ?? br)?.[0].length ?? 1;
    } else if (c === '&') {
      const e = at(ENTITY, s, i); buf += e ? ENTITIES[e[1]] : c; i += e?.[0].length ?? 1;
    } else if (c === '$') {
      // $x_1$ and $$...$$ stay as they were written. "$5 and $6" is money.
      const two = next === '$' ? 2 : 1, end = s.indexOf(two === 2 ? '$$' : '$', i + two), inner = end < 0 ? '' : s.slice(i + two, Math.min(end, i + 1003));
      if (inner && isFormula(inner) && (two === 2 || (!/^\s|\s$/.test(inner) && !/\d/.test(s[end + 1] ?? '')))) { buf += s.slice(i, end + two); i = end + two; } else { buf += s.slice(i, i + two); i += two; }
    } else { buf += c; i++; }
  }
  flush();
  // "[the pag": the words are shown, the bracket is not, until it is clear what it is.
  const open = live ? brackets.pop() : null;
  if (open && !open.off && s.length - open.from < 200 && !/\w/.test(open.before)) open.v = '';
  return out;
}

/** Whether a mark may open and may close: "2*3*4", "snake_case" and "a ** b" are no marks. */
function sides({ c, n, before, after, letter }) {
  const gapBefore = !before || /\s/.test(before), gapAfter = !after || /\s/.test(after), dotBefore = !gapBefore && isPunct(before), dotAfter = !gapAfter && isPunct(after);
  const left = !gapAfter && (!dotAfter || gapBefore || dotBefore), right = !gapBefore && (!dotBefore || gapAfter || dotAfter);
  if (c === '_') return { opens: left && (!right || dotBefore), closes: right && (!left || dotAfter), either: left && right };
  const inWord = /\w/.test(before) && /\w/.test(after);
  if (inWord && n === 1) return {};
  const sum = inWord && (/\d/.test(before) || /\d/.test(after) || !/\w/.test(letter));   // x**2
  return {
    opens: left && !sum, closes: right, either: left && right,
    // Without spaces between words, as in Chinese, or in "**Note:**text", the strict rule would leave the stars standing.
    mayClose: left && !right && !/[([{<"'“‘«「『（【《]/.test(before) && (n > 1 || after > '\u02FF'),
    mayOpen: right && !left && dotAfter && before > '\u02FF',
  };
}

/** The words of one paragraph, heading or cell as a tree. live: more may follow, so open marks are closed. */
function inline(s, live = false) {
  let frame = { out: [], marks: [] }, links = 0;
  const frames = [];
  const settle = kids => {   // marks that found no partner are words
    const done = [];
    for (const k of kids) {
      const kid = k.mark ? words(k.c.repeat(k.n)) : k, last = done[done.length - 1];
      if (kid.text === '') continue;
      if (kid.text !== undefined && last?.text !== undefined) last.text += kid.text; else done.push(kid.text === undefined ? kid : words(kid.text));
    }
    return done;
  };
  const wrap = (where, use) => {
    const { out, marks } = frame, open = marks[where], kids = settle(out.splice(open.at + 1));
    // __init__ is a name and not a bold word.
    if (open.c === '_' && use === 2 && kids.length === 1 && /^[a-z][a-z\d_]*$/.test(kids[0].text ?? '')) { marks.length = where; out.push(...kids); return false; }
    marks.length = where + 1; open.n -= use;
    if (open.n === 0) { marks.pop(); out.pop(); }
    if (kids.length > 0) out.push(tag(open.c === '~' ? 's' : use === 2 ? 'strong' : 'em', {}, kids));
    return true;
  };
  const mark = p => {
    const { out, marks } = frame, { opens, closes, either, mayClose, mayOpen } = sides(p);
    const partner = strict => {
      for (let i = marks.length - 1; i >= 0; i--) {
        const o = marks[i];
        if (o.c === p.c && (p.c !== '~' || o.n === p.n) && (strict || o.n >= p.n) && !((either || o.either) && (o.size + p.n) % 3 === 0 && (o.size % 3 !== 0 || p.n % 3 !== 0))) return i;
      }
      return -1;
    };
    let n = p.n;
    if (p.last) {   // the end of what is written so far: half a mark is not shown
      const i = closes ? partner(true) : -1;
      if (i < 0 || marks[i].n > n) return;
    }
    if (closes || mayClose) {
      while (n > 0) {
        const i = partner(closes); if (i < 0) break;
        const use = n > 1 && marks[i].n > 1 ? 2 : 1;
        if (!wrap(i, use)) { out.push(words(p.c.repeat(n))); return; }
        n -= use;
      }
    }
    if (n === 0) return;
    if (opens || (mayOpen && n === p.n)) {
      out.push({ mark: true, c: p.c, n, size: n, either, at: out.length }); marks.push(out[out.length - 1]);
      if (marks.length > MARKS) marks.shift();
    } else out.push(words(p.c.repeat(n)));
  };

  for (const p of pieces(s, live)) {
    const { out } = frame;
    if (p.k === 'text') out.push(words(p.v));
    else if (p.k === 'br') out.push(tag('br', {}, []));
    else if (p.k === 'code') out.push(tag('code', { dir: 'ltr', translate: 'no' }, [words(p.v)]));
    else if (p.k === 'a') out.push(links > 0 ? words(p.v) : anchor(p.href, [words(p.v)]));
    else if (p.k === 'mark') mark(p);
    else if (p.k === '[') {
      if (p.link === undefined) out.push(words(p.v));
      else { frames.push(frame); frame = { out: [], marks: [], open: p }; if (!p.img) links++; }
    } else {
      const { open } = frame, kids = settle(out), href = open.link; frame = frames.pop();
      if (!open.img) links--;
      if (open.img && isAddress(href)) { const name = words(plain(kids) || href); frame.out.push(links === 0 ? anchor(href, [name]) : name); }
      else if (isAddress(href)) frame.out.push(anchor(href, kids.length > 0 ? kids : [words(href)]));
      // A place that can't be opened from here, such as a file on the PC: its name stays, as words.
      else if (kids.length === 0) frame.out.push(words(href));
      else frame.out.push(...kids, words(!href || href.startsWith('#') || href === plain(kids) || (open.img && href.startsWith('data:')) ? '' : ` (${href})`));
    }
  }
  if (live) while (frame.marks.length > 0) { const i = frame.marks.length - 1; wrap(i, frame.marks[i].n > 1 ? 2 : 1); }
  return settle(frame.out);
}

/* ---- lines and blocks ---- */

const LEAF = { translate: 'no' };   // an answer is never put into another language by words.js; the buttons of a code box are
const leaf = (name, s, live, attrs) => { const kids = inline(s, live); return kids.length > 0 ? tag(name, { ...LEAF, ...attrs }, kids) : null; };

function indent(line) {
  let n = 0;
  for (const c of line) if (c === ' ') n++; else if (c === '\t') n += 4 - n % 4; else break;
  return n;
}
/** Takes up to n columns of empty space off the front of a line. */
function strip(line, n) {
  let col = 0, i = 0;
  while (col < n && (line[i] === ' ' || line[i] === '\t')) col += line[i++] === ' ' ? 1 : 4 - col % 4;
  return ' '.repeat(Math.max(0, col - n)) + line.slice(i);
}
const fenceOf = line => { const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(line); return m && (m[1].startsWith('~') || !m[2].includes('`')) ? { mark: m[1], lang: m[2].trim().split(/\s/, 1)[0], indent: indent(line) } : null; };
const closes = (line, mark) => { const t = line.trim(); return t.length >= mark.length && t === mark[0].repeat(t.length); };
const isRule = line => /^\s*[-*_]/.test(line) && /^(?:-{3,}|\*{3,}|_{3,})$/.test(line.replace(/[ \t]/g, ''));
const headingOf = line => /^\s*(#{1,6})[ \t]+\S/.exec(line);
const isQuote = line => /^\s*>/.test(line);
function itemOf(line) {
  const m = /^\s*(?:[-*+]|(\d{1,9})[.)])(?=\s|$)/.exec(line);
  if (!m || isRule(line)) return null;
  const rest = line.slice(m[0].length), from = indent(line), gap = indent(rest), width = m[0].trim().length;
  const space = rest.trim() && gap <= 4 ? gap : 1;
  return { from, number: m[1] === undefined ? null : Number(m[1]), content: from + width + space, gap: space, rest };
}
/** The number of a list may stand at the start of a line by chance: "It was in\n2024. Then". */
const breaksText = line => { const it = itemOf(line); return !!it && !!it.rest.trim() && (it.number === null || it.number < 100); };
const startsBlock = line => !!fenceOf(line) || !!headingOf(line) || isQuote(line) || isRule(line);
/** The start of a mark on the last line, before it is clear what it will be. */
const isHalf = (line, first) => /^(?:[-+>|]|--|#{1,6}|\*{1,3}|_{1,3}|~{1,3}|`{1,2}|={1,3})$/.test(line.trim()) || (!first && /^\d{1,3}[.)]?$/.test(line.trim()));

/** The cells of a row. A | inside ticks or after a backslash belongs to the words. */
function cells(line) {
  let s = line.trim(); const out = [];
  if (s.startsWith('|')) s = s.slice(1);
  const lastTick = s.lastIndexOf('`');
  let cell = '', from = 0;
  for (const m of s.matchAll(/\\\||\||`[^`]*`/g)) {
    if (m.index < from) continue;
    if (m[0] === '|' && out.length < COLUMNS - 1) { out.push((cell + s.slice(from, m.index)).trim()); cell = ''; from = m.index + 1; }
    else if (m[0] === '\\|') { cell += s.slice(from, m.index) + '|'; from = m.index + 2; }
    else if (m[0].startsWith('`') && m.index < lastTick) { cell += s.slice(from, m.index) + m[0].replaceAll('\\|', '|'); from = m.index + m[0].length; }
  }
  cell = (cell + s.slice(from)).trim();
  if (cell || out.length === 0) out.push(cell);
  return out;
}
/** How many lines the head of a table takes at this place; 0 when there is none. */
function tableHead(lines, i, live) {
  if (!lines[i].includes('|')) return 0;
  const under = lines[i + 1], bar = lines[i].trimStart().startsWith('|');
  if (under === undefined) return live && bar && lines[i].trim() !== '|' ? 1 : 0;
  if (live && bar && i + 2 === lines.length && /^[|:\-\s]+$/.test(under) && /^\s*[|:-]/.test(under)) return 2;
  if (!under.includes('-') || !under.includes('|') || !/^[|:\-\s]+$/.test(under)) return 0;
  return cells(under).every(c => /^:?-+:?$/.test(c)) ? 2 : 0;
}

function table(lines, head, live) {
  const side = head === 2 ? cells(lines[1]).map(c => (c.endsWith(':') ? (c.startsWith(':') && c.length > 1 ? 'md-center' : 'md-end') : '')) : [];
  const row = (line, name, last) => tag('tr', {}, cells(line).map((c, i, all) => tag(name, side[i] ? { class: side[i] } : {}, inline(c, last && i === all.length - 1))));
  const body = lines.slice(head); if (live && body[body.length - 1]?.trim() === '|') body.pop();
  const kids = [tag('thead', {}, [row(lines[0], 'th', live && body.length === 0)])];
  if (body.length > 0) kids.push(tag('tbody', {}, body.map((l, i) => row(l, 'td', live && i === body.length - 1))));
  // The box around it scrolls sideways, so it can be reached with the keyboard and has a name.
  return tag('div', { class: 'md-table', tabindex: '0', role: 'group', 'aria-label': 'Table' }, [tag('table', LEAF, kids)]);
}

/** The words above line i, up to the code before it: that is where an answer names the file. */
function above(lines, i, before) {
  let from = i;
  while (from > 0 && i - from < 8 && !fenceOf(lines[from - 1])) from--;
  return ((from === 0 ? before + '\n' : '') + lines.slice(from, i).join('\n')).slice(-400);
}

/** The line that closes the code opened on line i, or -1. */
function closeOf(lines, i, mark) {
  for (let j = i + 1; j < lines.length; j++) if (closes(lines[j], mark)) return j;
  return -1;
}
/** For the lines of one text: the shortest marks of code that were looked for down to the last line and never closed. No later list looks for them again. */
const unclosed = new WeakMap();
/** Finds the items of the list that begins on line i: where each begins and ends, without empty lines at its end. */
function findItems(lines, i, live) {
  const items = [], dead = unclosed.get(lines) ?? {}; unclosed.set(lines, dead);
  let it = null, text = true;   // text: the line above is words that may go on without being indented
  for (let j = i; j < lines.length; j++) {
    const line = lines[j];
    if (!line.trim()) { text = false; continue; }
    const inside = it && indent(line) >= Math.min(it.content, it.from + 2), next = inside ? null : itemOf(line);
    if (next) {
      if (it && (next.number === null) !== (it.number === null)) break;
      it = { ...next, line: j, end: j + 1 }; items.push(it);
    } else if (!inside && (!text || startsBlock(line))) break;
    // Many write what belongs to "1. " with two spaces in front and not three.
    if (inside) it.inner ??= Math.min(it.content, indent(line));
    text = true; it.end = j + 1;
    const fence = fenceOf(next ? next.rest : line);
    if (!fence) continue;
    // Code inside an item belongs to it as a whole, also when its lines are not indented.
    text = false;
    const kind = fence.mark[0], close = dead[kind] <= fence.mark.length ? -1 : closeOf(lines, j, fence.mark);
    if (close >= 0) { j = close; it.end = j + 1; } else if (live) { it.end = lines.length; break; } else dead[kind] = fence.mark.length;
  }
  return items;
}

function list(lines, found, live, deep, before) {
  const items = []; let loose = false;
  for (const [k, it] of found.entries()) {
    const own = lines.slice(it.line, it.end).map((l, n) => (n === 0 ? strip(it.rest, it.gap) : strip(l, it.inner ?? it.content)));
    if (k > 0 && it.line > found[k - 1].end) loose = true;
    const task = /^\[([ xX])\](?=\s+\S)/.exec(own[0]);
    if (task) own[0] = own[0].slice(3).trimStart();
    const parts = blocks(own, { live: live && k === found.length - 1, deep: deep + 1, before: above(lines, it.line, before) });
    if (parts.some((p, n) => n > 0 && p.from > parts[n - 1].to)) loose = true;
    items.push({ number: it.number, task, kids: parts.map(p => p.make()).filter(Boolean) });
  }
  const first = items[0].number;
  let count = 0;
  const kids = items.map(({ number, task, kids: inside }, k) => {
    // "1. 1. 1." counts on; a number that was left out stays left out.
    const jump = number !== null && k > 0 && number > count + 1; count = number !== null && (jump || k === 0) ? number : count + 1;
    if (!task) return tag('li', jump ? { value: String(number) } : {}, inside);
    const done = task[1] !== ' ';
    return tag('li', { class: 'md-task' }, [tag('span', { class: done ? 'md-box md-done' : 'md-box', role: 'img', 'aria-label': done ? 'Done' : 'To do' }, []), tag('div', {}, inside)]);
  });
  // Numbers of two and three figures need more room beside the words.
  const cls = [loose && 'md-loose', first !== null && (count > 99 ? 'md-hundreds' : count > 9 && 'md-tens')].filter(Boolean).join(' ');
  return tag(first === null ? 'ul' : 'ol', { ...(first === null || first === 1 ? {} : { start: String(first) }), ...(cls ? { class: cls } : {}) }, kids);
}

/**
 * Cuts lines into blocks: { from, to, make }. make() gives the tree of a block, or null when there is nothing to show yet.
 * live: the last line may still grow.
 */
function blocks(lines, { live, deep = 0, before = '' }) {
  const out = [];
  if (deep > DEEP) return [{ from: 0, to: lines.length, make: () => leaf('p', lines.join('\n').trim(), live) }];
  let i = 0;
  const add = (to, make) => {
    const from = i, open = live && to >= lines.length; i = Math.min(to, lines.length);
    // Whatever could not be read is shown as it was written.
    out.push({ from, to: i, open, make: () => make(open, from) ?? (open ? null : tag('p', LEAF, [words(lines.slice(from, to).join('\n').trim())])) });
  };
  while (i < lines.length) {
    const line = lines[i], last = live && i === lines.length - 1;
    if (!line.trim()) { i++; continue; }
    if (last && isHalf(line, i === 0 && deep === 0)) break;
    const fence = fenceOf(line);
    if (fence) {
      const end = closeOf(lines, i, fence.mark), stop = end < 0 ? lines.length : end;
      add(end < 0 ? stop : end + 1, (open, from) => {
        const inside = lines.slice(from + 1, stop), half = inside[inside.length - 1];
        if (open && end < 0 && half?.trim() && fence.mark.startsWith(half.trim())) inside.pop();   // the closing mark, half written
        const text = inside.map(l => strip(l, fence.indent)).join('\n');
        if (!open || end >= 0) return { lang: fence.lang, code: text, before: above(lines, from, before) };
        return tag('div', { class: 'code live' }, [tag('pre', { tabindex: '0', dir: 'ltr', 'aria-label': 'Code' }, [tag('code', { translate: 'no' }, [words(text)])])]);
      });
      continue;
    }
    const heading = headingOf(line);
    if (heading) {
      const size = heading[1].length; let s = line.trim().slice(size).trim(), cut = s.length;
      while (cut > 0 && s[cut - 1] === '#') cut--;
      if (/\s/.test(s[cut - 1] ?? ' ')) s = s.slice(0, cut).trim();
      add(i + 1, open => leaf('h' + Math.min(6, size + 1), s, open, { class: 'md-h' + Math.min(3, size) }));
      continue;
    }
    if (isRule(line) && !(last && !line.includes('-'))) { add(i + 1, () => tag('hr', {}, [])); continue; }
    if (isQuote(line)) {
      let to = i + 1; while (to < lines.length && isQuote(lines[to])) to++;
      add(to, (open, from) => {
        const inside = lines.slice(from, to).map(l => l.replace(/^\s*> ?/, ''));
        const kids = blocks(inside, { live: open, deep: deep + 1, before: above(lines, from, before) }).map(b => b.make()).filter(Boolean);
        return kids.length > 0 ? tag('blockquote', {}, kids) : null;
      });
      continue;
    }
    if (itemOf(line)) {
      const items = findItems(lines, i, live);
      add(items[items.length - 1].end, open => list(lines, items, open, deep, before));
      continue;
    }
    const head = tableHead(lines, i, live);
    if (head > 0) {
      // A row may still be without its first |.
      const bar = line.trimStart().startsWith('|'), isRow = j => lines[j].trim() && (lines[j].includes('|') || (!bar && live && j === lines.length - 1)) && !startsBlock(lines[j]);
      let to = i + head; while (to < lines.length && isRow(to)) to++;
      add(to, (open, from) => table(lines.slice(from, to), head, open));
      continue;
    }
    let to = i + 1, big = 0;
    for (; to < lines.length && lines[to].trim() && !startsBlock(lines[to]) && !breaksText(lines[to]) && tableHead(lines, to, live) === 0; to++) {
      if (to === i + 1 && /^={3,}$/.test(lines[to].trim())) { big = 1; to++; break; }
    }
    add(to, (open, from) => {
      let end = to - big;
      if (open && end > from + 1 && isHalf(lines[end - 1], false)) end--;
      return leaf(big ? 'h2' : 'p', lines.slice(from, end).map(l => l.trim()).join('\n'), open, big ? { class: 'md-h1' } : {});
    });
  }
  return out;
}

/* ---- drawing ---- */

/** A light box: for code that is still being written, and when the page gives no box of its own. */
function plainBox(text) {
  const box = document.createElement('div'), pre = document.createElement('pre'), code = document.createElement('code');
  box.className = 'code'; pre.tabIndex = 0; pre.setAttribute('dir', 'ltr'); code.setAttribute('translate', 'no'); code.append(document.createTextNode(text));
  pre.append(code); box.append(pre); return box;
}
function make(node, code) {
  if (node.text !== undefined) node.el = document.createTextNode(node.text);
  else if (node.code !== undefined) {
    try { node.el = code?.(node.lang, node.code, node.before); } catch (e) { console.error(e); }
    node.el ??= plainBox(node.code);
  } else {
    node.el = document.createElement(node.tag);
    for (const k of node.kids) node.el.append(make(k, code));
    // After the words: with dir="auto" already there, the browser would look at all of them again for each one that is added.
    for (const [name, v] of Object.entries(node.attrs)) node.el.setAttribute(name, v);
  }
  return node.el;
}
/** Changes what is drawn for old into next, and touches nothing that stayed the same. */
function change(parent, old, next, code) {
  for (const [i, n] of next.entries()) {
    const o = old[i];
    if (o === n) continue;
    if (!o) parent.append(make(n, code));
    else if (o.text !== undefined && n.text !== undefined) {
      n.el = o.el;
      // Adding at the end leaves a selection inside the words alone.
      if (n.text.startsWith(o.text)) { if (n.text !== o.text) n.el.appendData(n.text.slice(o.text.length)); } else n.el.data = n.text;
    } else if (o.code !== undefined && o.code === n.code && o.lang === n.lang) n.el = o.el;
    else if (o.tag && o.tag === n.tag) {
      const el = n.el = o.el;
      for (const [name, v] of Object.entries(n.attrs)) if (o.attrs[name] !== v) el.setAttribute(name, v);
      for (const name of Object.keys(o.attrs)) if (n.attrs[name] === undefined) el.removeAttribute(name);
      // Code that is being written stays at its newest line, unless the reader went up in it.
      const follow = n.tag === 'pre' && el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      change(el, o.kids, n.kids, code);
      if (follow) el.scrollTop = el.scrollHeight;
    } else o.el.replaceWith(make(n, code));
  }
  for (const o of old.slice(next.length)) o.el.remove();
}

const drawn = new WeakMap();

/**
 * Shows the Markdown of text in el, and changes only what is new since the last time.
 * code(lang, text, before) returns the element for a piece of code; before is the text just above it.
 * live: more is to come. Marks that are still open are then shown as if they were closed.
 */
export function render(el, text, { code, live = false } = {}) {
  let source = String(text ?? '').replace(/\r\n?/g, '\n');
  if (live && source.endsWith('\n')) source = source.slice(0, -1);
  let was = drawn.get(el);
  // Somebody else emptied or filled the element: begin again.
  if (was && (was.nodes.length !== el.childNodes.length || was.nodes.some(n => n.el.parentNode !== el))) was = null;
  el.classList.add('md');
  try {
    const lines = source.split('\n'), now = blocks(lines, { live }).map(b => ({ key: (b.open ? '1' : '0') + lines.slice(b.from, b.to).join('\n'), make: b.make }));
    for (const [i, b] of now.entries()) {
      if (was?.blocks[i]?.key === b.key) { b.node = was.blocks[i].node; continue; }
      b.node = b.make();
      // The side a block begins on follows its own first letters. Inside it all follows the block.
      if (b.node?.tag && b.node.attrs.class !== 'code live') {
        b.node.attrs = { ...b.node.attrs, dir: 'auto' };
        if (b.key.length > 1000 && b.key.split(/\s/).some(w => w.length > 1000)) b.node.attrs['data-long'] = '';   // see md.css
      }
    }
    const nodes = now.map(b => b.node).filter(Boolean);
    if (!was) el.textContent = '';
    change(el, was?.nodes ?? [], nodes, code);
    drawn.set(el, { blocks: now.map(({ key, node }) => ({ key, node })), nodes });
  } catch (e) {
    // The words are what counts.
    console.error(e); drawn.delete(el); el.textContent = '';
    const p = document.createElement('p'); p.className = 'md-plain'; p.setAttribute('translate', 'no'); p.append(document.createTextNode(source)); el.append(p);
  }
}
