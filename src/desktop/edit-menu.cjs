'use strict';
// The menu of the right mouse button: cut, copy, paste and select all in a box for text, and copy on text that is selected, on a link or on a
// picture. Electron brings no such menu of its own. Where there is nothing to copy or to write in, there is none.

const key = letter => ({ accelerator: `CmdOrCtrl+${letter}`, registerAccelerator: false });      // only shown: the keys work without it
const LINE = { type: 'separator' };

/** The lines of the menu for what was pressed (Electron's "context-menu"), or none. say: into the language of the screens. */
function linesFor(at, page, { say, copyText, own = '' }) {
  const can = at.editFlags ?? {}, item = (label, does, on = true, more = {}) => ({ label: say(label), enabled: !!on, click: does, ...more }), parts = [];
  if (at.isEditable) {
    // A word that the computer's spelling calls wrong comes with what it may have meant.
    const better = (at.misspelledWord && at.dictionarySuggestions) || [];
    if (better.length) parts.push(better.slice(0, 4).map(w => ({ label: w.replaceAll('&', '&&'), click: () => page.replaceMisspelling(w) })));
    parts.push([item('Cut', () => page.cut(), can.canCut, key('X')), item('Copy', () => page.copy(), can.canCopy, key('C')), item('Paste', () => page.paste(), can.canPaste, key('V'))],
      [item('Select all', () => page.selectAll(), can.canSelectAll, key('A'))]);
  } else if ((at.selectionText ?? '').trim()) parts.push([item('Copy', () => page.copy(), can.canCopy, key('C'))]);
  const more = [];
  // A link to another screen of Atlas works in Atlas only, so it is of no use anywhere else.
  if (/^(?:https?|mailto):/i.test(at.linkURL ?? '') && !(own && at.linkURL.startsWith(own))) more.push(item('Copy the link', () => copyText(at.linkURL.replace(/^mailto:/i, ''))));
  if (at.mediaType === 'image' && at.hasImageContents) more.push(item('Copy the picture', () => page.copyImageAt(at.x, at.y)));
  if (more.length) parts.push(more);
  return parts.flatMap((p, i) => (i ? [LINE, ...p] : p));
}

/** Joins a window. say and own are asked for each time: the language and the address may change while it is open. */
function editMenu(win, { Menu, clipboard, say, own }) {
  win.webContents.on('context-menu', (e, at) => {
    const lines = linesFor(at, win.webContents, { say, copyText: t => clipboard.writeText(t), own: own() });
    if (lines.length) Menu.buildFromTemplate(lines).popup({ window: win });
  });
}
module.exports = { editMenu, linesFor };
