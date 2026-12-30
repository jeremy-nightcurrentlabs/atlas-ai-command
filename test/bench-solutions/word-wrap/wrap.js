export function wrap(text, width) {
  if (!Number.isInteger(width) || width < 1) throw new RangeError('width');
  return text.split('\n').map(part => {
    const lines = []; let line = '';
    for (let word of part.split(' ').filter(Boolean)) {
      if (line && line.length + 1 + word.length <= width) { line += ' ' + word; continue; }
      if (line) lines.push(line);
      while (word.length > width) { lines.push(word.slice(0, width)); word = word.slice(width); }
      line = word;
    }
    lines.push(line);
    return lines.join('\n');
  }).join('\n');
}
