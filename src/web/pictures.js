(function () {
  'use strict';

  const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
  const MAX_BYTES = 20 * 1024 * 1024;

  // Pictures waiting in the reply box, kept apart for each session.
  function createPictures({ document, form, input, zone, session, failed }) {
    const waiting = new Map(); // session id -> [{ name, url, path }]
    const of = (id) => waiting.get(id) || [];
    if (!document.createElement) return { of, show() {}, remove() {}, clear() {} };

    const strip = document.createElement('div');
    strip.id = 'cs-pictures';
    const picker = document.createElement('input');
    Object.assign(picker, { type: 'file', accept: TYPES.join(','), multiple: true, hidden: true });
    const attach = document.createElement('button');
    Object.assign(attach, { type: 'button', className: 'attach', title: 'Add a picture', textContent: '+' });
    attach.setAttribute('aria-label', 'Add a picture');
    form.prepend(strip, picker, attach);

    function show() {
      const list = of(session());
      strip.hidden = !list.length;
      strip.replaceChildren(...list.map((p) => {
        const box = document.createElement('span');
        const img = document.createElement('img');
        const x = document.createElement('button');
        Object.assign(img, { src: p.url, alt: p.name });
        Object.assign(x, { type: 'button', textContent: '×', title: 'Remove' });
        x.setAttribute('aria-label', 'Remove ' + p.name);
        x.addEventListener('click', () => remove(session(), [p]));
        box.append(img, x);
        return box;
      }));
    }

    function remove(id, gone) {
      waiting.set(id, of(id).filter((p) => !gone.includes(p)));
      show();
    }

    function add(files) {
      const id = session();
      for (const file of id && !form.hidden ? files : []) {
        if (!TYPES.includes(file.type)) { failed('bad_picture'); continue; }
        if (file.size > MAX_BYTES) { failed('too_large'); continue; }
        const reader = new FileReader();
        reader.onload = () => {
          waiting.set(id, [...of(id), { name: file.name || 'picture', url: reader.result }]);
          show();
        };
        reader.onerror = () => failed('bad_picture');
        reader.readAsDataURL(file);
      }
    }

    attach.addEventListener('click', () => picker.click());
    picker.addEventListener('change', () => { add([...picker.files]); picker.value = ''; });
    input.addEventListener('paste', (ev) => {
      // Text copied from a document can carry a picture of itself. Keep the text.
      const files = [...(ev.clipboardData?.files || [])];
      if (!files.length || ev.clipboardData.getData('text/plain')) return;
      ev.preventDefault();
      add(files);
    });
    const hasFiles = (ev) => [...(ev.dataTransfer?.types || [])].includes('Files');
    zone.addEventListener('dragover', (ev) => {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      form.classList.add('dropping');
    });
    zone.addEventListener('dragleave', (ev) => { if (!zone.contains(ev.relatedTarget)) form.classList.remove('dropping'); });
    zone.addEventListener('drop', (ev) => {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      form.classList.remove('dropping');
      add([...ev.dataTransfer.files]);
      input.focus();
    });
    show();
    return { of, show, remove, clear() { waiting.clear(); show(); } };
  }

  const api = { createPictures };
  if (typeof module === 'object') module.exports = api; else window.CSPictures = api;
})();
