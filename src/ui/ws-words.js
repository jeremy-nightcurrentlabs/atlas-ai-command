// Small things the Workspace works out from text and lists. No screen in here.

/**
 * The addresses in what a program printed, such as http://localhost:3000, parted from the text around them: [{ text, href? }].
 * What is pressed is what stands there, so an address that hides another one behind a name is left as text.
 */
export function withAddresses(text) {
  const out = []; let at = 0;
  const plain = t => { if (!t) return; if (out.length && !out.at(-1).href) out.at(-1).text += t; else out.push({ text: t }); };
  for (const m of text.matchAll(/\bhttps?:\/\/[^\s<>"'`|\\]+|(?<![\w.@/:-])(?:localhost|127\.0\.0\.1):\d{2,5}\b(?:\/[^\s<>"'`|\\]*)?/gi)) {
    let word = m[0].replace(/[.,;:!?*]+$/, '');
    const more = () => (word.match(/[)\]}]/g)?.length ?? 0) > (word.match(/[([{]/g)?.length ?? 0);      // closed more often than opened: that one belongs to the sentence
    while (/[)\]}]$/.test(word) && more()) word = word.slice(0, -1).replace(/[.,;:!?*]+$/, '');
    let url; try { url = new URL(/^https?:/i.test(word) ? word : `http://${word}`); } catch { continue; }
    if (url.username || url.password || word.length > 2000) continue;
    // "Every address of this PC" is where a program listens, not a place a browser can open.
    if (url.hostname === '0.0.0.0' || url.hostname === '[::]') url.hostname = 'localhost';
    plain(text.slice(at, m.index)); out.push({ text: word, href: url.href }); at = m.index + word.length;
  }
  plain(text.slice(at));
  return out;
}

/** What stands behind "3 files". Only what the person kept or put back counts as looked at. */
export function sumWords(files, looked) {
  const left = files.filter(f => !f.dir && f.state === 'here' && !looked.has(f.path)).length;
  return left ? ` changed, ${left} to look at` : files.some(f => !f.dir) && files.every(f => f.dir || f.state === 'back' || looked.has(f.path)) ? ' changed. You have looked at all of them.' : ' changed';
}
