'use strict';
// The right-click menu. Only what makes sense at that spot is listed, so an empty menu never opens.
/** @param {object} p  Electron's context-menu details. @param {object} page  for spelling and pictures. @param {string} whole  the task text or answer under the pointer */
function menuFor(p, page, whole = '', copy = () => {}) {
  const f = p.editFlags, groups = [], text = !!p.selectionText?.trim();
  if (p.isEditable) {
    if (p.misspelledWord) groups.push(p.dictionarySuggestions.length ? p.dictionarySuggestions.slice(0, 4).map((w) => ({ label: w.replace(/&/g, '&&'), click: () => page.replaceMisspelling(w) })) : [{ label: 'No spelling suggestions', enabled: false }]);
    groups.push([{ label: 'Undo', role: 'undo', enabled: f.canUndo }, { label: 'Redo', role: 'redo', enabled: f.canRedo }]);
    groups.push([{ label: 'Cut', role: 'cut', enabled: f.canCut }, { label: 'Copy', role: 'copy', enabled: f.canCopy }, { label: 'Paste', role: 'paste', enabled: f.canPaste }, { label: 'Select all', role: 'selectAll', enabled: f.canSelectAll }]);
  } else {
    if (text) groups.push([{ label: 'Copy', role: 'copy' }]);
    else if (whole) groups.push([{ label: 'Copy all of this text', click: () => copy(whole) }]);
    if (p.mediaType === 'image' && p.hasImageContents) groups.push([{ label: 'Copy picture', click: () => page.copyImageAt(p.x, p.y) }]);
  }
  return groups.flatMap((g, i) => (i ? [{ type: 'separator' }, ...g] : g));
}
module.exports = { menuFor };
