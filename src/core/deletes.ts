// What takes files away. In a folder where Atlas works freely nothing was asked, and a small model that was to clean up a page
// deleted it: the only file of the project. So whatever takes away a file that was there before the request asks first.

/** Did the person ask for just this file to go? "Delete old.html", not "take the menu out of index.html". Anything less plain is asked about. */
export function askedToDelete(words: string, file: string): boolean {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), name = file.replace(/\/+$/, ''), base = name.split('/').pop()!;
  if (!base) return false;
  const one = `["'\`]?(?:${esc(name)}|${esc(base)})["'\`]?/?(?![\\w/-]|\\.\\w|['’]s\\b)`, between = `(?:\\s+(?:the|my|this|that|old|unused|empty|file|files|folder|folders|called|named|page|script|both|and)\\b|\\s*,|\\s+["'\`]?[\\w./-]+\\.\\w+["'\`]?)*`;
  // "Don't delete" is no yes, and neither is a question about it.
  return new RegExp(`(?<!(?:not|n't|n’t|never|without)\\s+(?:\\w+\\s+)?)\\b(?:delete|remove|erase|get rid of|throw away)\\b${between}\\s+${one}`, 'i').test(words);
}

const VERB = /^(?:rm|rmdir|rd|del|erase|ri|remove-item|unlink|shred|clear-content|clc)(?:\.exe)?$/i, MOVES = /^(?:cd|chdir|pushd|popd|sl|set-location|push-location|pop-location)$/i, BEFORE = /^(?:\w+=.*|sudo|env|time|nohup|nice|exec|start|call|busybox|command|xargs|cmd|cmd\.exe|powershell|pwsh|bash|sh|-c|-command|\/c|-exec|&)$/i;
const CODE = /\b(?:unlink|rm|rmdir|rmtree|removedirs|remove)(?:Sync)?\s*\(|\]::Delete\s*\(|\.Delete\(\)/i;
/** Made by tools of the project, and made again by them. */
const AGAIN = /^(?:\.\/)?(?:[\w.-]+\/)*(?:node_modules|dist|build|out|coverage|\.cache|\.next|\.nuxt|\.vite|\.parcel-cache|__pycache__|\.pytest_cache|\.mypy_cache)(?:\/|$)|\.(?:pyc|tmp|log)$/i;

/** Could this command take away files the person had? fine: is it all right for this one to go? What a script of the project does inside cannot be told from here. */
export function takesAway(command: string, fine: (file: string) => boolean): boolean {
  let elsewhere = false;      // after "cd src" a name means another file than the one it seems to
  for (const part of command.split(/&&|\|\||[;|\n]|(?<=\s)&(?=\s)/)) {
    const words = (part.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(w => w.replace(/^["']|["']$/g, '')); if (words.length) words[0] = words[0].replace(/^[({]+/, ''); if (words[0] === '') words.shift(); if (!words.length) continue;
    let i = 0; while (i < words.length - 1 && (BEFORE.test(words[i]) || (i > 0 && /^-(?!-)/.test(words[i]) && BEFORE.test(words[i - 1])))) i++;
    // "/bin/rm" and "\rm" are rm.
    const first = /\s/.test(words[i]) ? words[i] : words[i].replace(/^.*[\\/](?=[\w.-]+$)/, '');
    if (MOVES.test(first)) { elsewhere = true; continue; }
    // A whole command in quotes: bash -c "rm x".
    if (i > 0 && /\s/.test(first) && takesAway(first, elsewhere ? () => false : fine)) return true;
    if (/^git(?:\.exe)?$/i.test(first)) {
      const git = words.slice(i + 1).join(' ');
      if ((/\bclean\b/.test(git) && !/(?:^|\s)(?:-\w*n\w*|--dry-run)(?:\s|$)/.test(git)) || /\breset\b.*--(?:hard|merge)\b/.test(git) || /\bcheckout\b.*(?:\s--(?:\s|$)|\s\.(?:\s|$)|\s(?:-f|--force)\b)/.test(git) || /\brestore\b(?!.*--staged)/.test(git) || /\brm\b(?!.*--cached)/.test(git)) return true;
      continue;
    }
    if (/^find$/i.test(first) && words.some((w, n) => w === '-delete' || (VERB.test(w) && /^-(?:exec|execdir|ok)$/.test(words[n - 1])))) return true;
    if (/^(?:node|deno|bun|python3?|py|perl|ruby|php)(?:\.exe)?$/i.test(first) && /\s(?:-e|-c|-p|-r|--eval|eval)\s/.test(part) && CODE.test(command)) return true;
    if (/\]::Delete\s*\(/i.test(part)) return true;
    if (!VERB.test(first)) continue;
    // Options, and the switches of Windows. "-Path x" names a file like any other word.
    const files = words.slice(i + 1).flatMap(w => w.split(',')).map(w => w.replace(/^["']|["']$/g, '').replace(/\)+$/, '').replace(/\\/g, '/')).filter(w => w && !/^-/.test(w) && !/^\/[a-z]$/i.test(w) && !/^(?:silentlycontinue|stop|continue|ignore|2>&1|\d?>.*|\/dev\/null|\$null)$/i.test(w));
    if (!files.length || files.some(f => /[*?$~%[{(]/.test(f) ? !(AGAIN.test(f) && !/\.\./.test(f)) : !((AGAIN.test(f) && !/\.\./.test(f)) || (!elsewhere && fine(f))))) return true;
  }
  return false;
}
