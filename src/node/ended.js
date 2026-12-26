'use strict';

// Agents whose program has gone. They stay in the list for two days, so a
// person sees what stopped and can continue it.

const FILE = 'ended.json';
const KEEP_MS = 2 * 24 * 3600000;
const SETTLED_MS = 2 * 60000; // shorter runs are mostly scripts
const SAVE_MS = 60000;
const MAX = 60;

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

function createEnded({ store, now = Date.now, alive = isAlive }) {
  const saved = store.read(FILE, {});
  const known = new Map(Object.entries(saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}));
  let savedAt = 0;

  // rows: the running sessions, as { session, reader, source }. Returns the ended ones.
  function track(rows) {
    const ts = now();
    const running = new Set();
    const pids = new Set(rows.map((r) => r.session.pid));
    let changed = false;
    for (const { session, reader, source } of rows) {
      running.add(session.id);
      // A bare terminal leaves nothing to read. Without a process, the agent's own tool says how it ended.
      if (!session.pid || ['hc', 'cmux', 'console'].includes(session.adapter)) { changed = known.delete(session.id) || changed; continue; }
      const rec = known.get(session.id);
      changed ||= !rec || Boolean(rec.endedAt);
      known.set(session.id, { session, reader, source, first: rec?.first || ts });
    }
    for (const [id, rec] of known) {
      if (running.has(id)) continue;
      if (!rec.endedAt) {
        // The same program went on with another conversation.
        if (pids.has(rec.session.pid)) { known.delete(id); changed = true; continue; }
        // The list can miss an agent for a moment. Its program decides.
        if (alive(rec.session.pid)) continue;
        changed = true;
        if (ts - rec.first < SETTLED_MS) { known.delete(id); continue; }
        rec.endedAt = ts;
        rec.session = { ...rec.session, state: 'stopped', endedAt: ts, needs: null, pid: null, ports: [], carrier: null, caps: { read: true, send: false, approve: false } };
      } else if (ts - rec.endedAt > KEEP_MS) { known.delete(id); changed = true; }
    }
    const ended = [...known.values()].filter((r) => r.endedAt).sort((a, b) => b.endedAt - a.endedAt);
    for (const r of ended.splice(MAX)) known.delete(r.session.id);
    if (changed || ts - savedAt > SAVE_MS) {
      savedAt = ts;
      store.write(FILE, Object.fromEntries(known));
    }
    return ended;
  }

  return { track };
}

module.exports = { createEnded };
