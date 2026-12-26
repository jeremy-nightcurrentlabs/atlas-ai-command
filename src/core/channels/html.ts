// An answer as simple, safe HTML: for chat messages, and for a file somebody asked for.
export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (s: string) => escapeHtml(s).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');

/** A simple, safe HTML form of an answer: paragraphs, bold, lists and code. Everything else stays text. */
export function toHtml(text: string): string {
  const out: string[] = [];
  const blocks = text.replace(/\r\n/g, '\n').split(/(```[\s\S]*?```)/g);
  for (const block of blocks) {
    const code = /^```[^\n]*\n?([\s\S]*?)```$/.exec(block);
    if (code) { out.push(`<pre><code>${escapeHtml(code[1].replace(/\n$/, ''))}</code></pre>`); continue; }
    for (const para of block.split(/\n{2,}/)) {
      const lines = para.split('\n').filter(l => l.trim());
      if (!lines.length) continue;
      let i = 0;
      const plain: string[] = [];
      const flush = () => { if (plain.length) { out.push(`<p>${plain.map(inline).join('<br>')}</p>`); plain.length = 0; } };
      while (i < lines.length) {
        const bullet = /^\s*[-*]\s+/, number = /^\s*\d{1,3}[.)]\s+/;
        const kind = bullet.test(lines[i]) ? bullet : number.test(lines[i]) ? number : null;
        if (!kind) { plain.push(lines[i++]); continue; }
        flush();
        const items: string[] = [];
        while (i < lines.length && kind.test(lines[i])) items.push(`<li>${inline(lines[i++].replace(kind, ''))}</li>`);
        out.push(kind === bullet ? `<ul>${items.join('')}</ul>` : `<ol>${items.join('')}</ol>`);
      }
      flush();
    }
  }
  return out.join('');
}
