'use strict';

// Sessions a person put away: snoozed until a time, or done. This computer keeps
// the list, so its window and the paired phones agree. A session comes back by
// itself when it needs the person again.

const FILE = 'later.json';
const MAX = 500;
const ASKS = ['needs_you', 'error'];

function createLater({ store, now = Date.now }) {
  const all = () => {
    const raw = store.read(FILE, {});
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  };

  // Compare with the session's own time: another computer's clock can differ.
  function next(rec, s) {
    if (rec.kind === 'back' || s.state === 'unknown') return rec;
    const changed = s.updatedAt > rec.at || s.state !== rec.state;
    if (rec.kind === 'done') return changed && (s.updatedAt > rec.at || s.state === 'working' || ASKS.includes(s.state)) ? null : rec;
    if (rec.until && now() >= rec.until) return s.state === 'working' ? null : { kind: 'back' };
    return changed && ASKS.includes(s.state) ? null : rec;
  }

  // Adds `later` to the sessions that are put away, and forgets what came back.
  function annotate(sessions) {
    const list = all();
    let dirty = false;
    const out = sessions.map((s) => {
      const rec = Object.hasOwn(list, s.id) && list[s.id];
      if (!rec) return s;
      const kept = next(rec, s);
      if (kept !== rec) {
        dirty = true;
        if (kept) list[s.id] = kept; else delete list[s.id];
      }
      return kept ? { ...s, later: { kind: kept.kind, ...(kept.until ? { until: kept.until } : {}) } } : s;
    });
    if (dirty) store.write(FILE, list);
    return out;
  }

  function set(session, kind, until) {
    const list = all();
    delete list[session.id];
    if (kind !== 'none') list[session.id] = { kind, ...(until ? { until } : {}), state: session.state, at: session.updatedAt };
    store.write(FILE, Object.fromEntries(Object.entries(list).slice(-MAX)));
  }

  return { annotate, set };
}

module.exports = { createLater };
