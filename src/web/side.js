(function () {
  'use strict';

  const MIN = 240;
  const MAX = 640;
  const START = 340;
  const clamp = (w) => Math.round(Math.min(MAX, Math.max(MIN, Number(w) || START)));

  // A handle on the edge of a sidebar. Every sidebar shares one width (--side).
  function attachGrip(grip, { document, storage, onDone = () => {} }) {
    const root = document.documentElement;
    const left = () => grip.parentElement.getBoundingClientRect().left;
    let width = START;
    const show = (w) => {
      width = clamp(w);
      root.style.setProperty('--side', width + 'px');
      grip.setAttribute('aria-valuenow', String(width));
    };
    const save = (w) => {
      show(w);
      try { storage.setItem('cs-side', String(width)); } catch { /* storage is optional */ }
      onDone();
    };
    // Another handle may have moved the shared width since.
    const current = () => parseInt(root.style.getPropertyValue('--side'), 10) || width;

    let saved = null;
    try { saved = storage.getItem('cs-side'); } catch { /* storage is optional */ }
    for (const [name, value] of Object.entries({ role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Sidebar width',
      'aria-valuemin': MIN, 'aria-valuemax': MAX, tabindex: 0, title: 'Drag to resize. Double-click to reset.' })) grip.setAttribute(name, String(value));
    show(saved);

    grip.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      grip.setPointerCapture(ev.pointerId);
      const move = (e) => show(e.clientX - left());
      const end = () => {
        grip.removeEventListener('pointermove', move);
        save(width);
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('lostpointercapture', end, { once: true });
    });
    grip.addEventListener('dblclick', () => save(START));
    grip.addEventListener('keydown', (ev) => {
      const step = { ArrowLeft: -20, ArrowRight: 20 }[ev.key];
      if (!step) return;
      ev.preventDefault();
      save(current() + step);
    });
  }

  const api = { attachGrip, clamp };
  if (typeof module === 'object') module.exports = api; else window.CSSide = api;
})();
