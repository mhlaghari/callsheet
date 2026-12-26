'use strict';

// The right-click menu for a sidebar row. Pure template data: no electron
// here, app.js turns it into a Menu and pops it up.
//
// info = { name, color, pinned, folder }
// actions = { rename, color, pin, copyFolder, openFolder, close }

const COLORS = ['red', 'yellow', 'green', 'blue', 'purple'];
const COLOR_LABELS = {
  red: 'Red',
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  purple: 'Purple',
};

function menuTemplate(info, actions) {
  const i = info || {};
  const a = actions || {};
  const hasFolder = typeof i.folder === 'string' && i.folder !== '';
  return [
    { label: 'Rename\u2026', click: () => a.rename() },
    {
      label: 'Highlight',
      submenu: [
        { label: 'None', type: 'radio', checked: !i.color, click: () => a.color('') },
        ...COLORS.map((color) => ({
          label: COLOR_LABELS[color],
          type: 'radio',
          checked: i.color === color,
          click: () => a.color(color),
        })),
      ],
    },
    { label: i.pinned ? 'Unpin' : 'Pin to top', click: () => a.pin(!i.pinned) },
    { type: 'separator' },
    { label: 'Copy folder path', enabled: hasFolder, click: () => a.copyFolder() },
    { label: 'Open folder', enabled: hasFolder, click: () => a.openFolder() },
    { type: 'separator' },
    { label: 'Close terminal\u2026', click: () => a.close() },
  ];
}

const isWebLink = (url) => /^https?:\/\//i.test(String(url || ''));

// The right-click menu for text: messages, documents and input fields.
// params come from Electron's context-menu event. actions = { open, openOutside, copy }
function textMenuTemplate(params, actions) {
  const p = params || {};
  const can = p.editFlags || {};
  if (p.isEditable) {
    return [
      { role: 'cut', enabled: Boolean(can.canCut) },
      { role: 'copy', enabled: Boolean(can.canCopy) },
      { role: 'paste', enabled: Boolean(can.canPaste) },
      { type: 'separator' },
      { role: 'selectAll' },
    ];
  }
  return [
    ...(isWebLink(p.linkURL) ? [
      { label: 'Open link', click: () => actions.open(p.linkURL) },
      { label: 'Open in default browser', click: () => actions.openOutside(p.linkURL) },
      { label: 'Copy link', click: () => actions.copy(p.linkURL) },
    ] : []),
    ...(String(p.selectionText || '').trim() ? [{ role: 'copy' }] : []),
  ];
}

module.exports = { menuTemplate, textMenuTemplate, isWebLink };