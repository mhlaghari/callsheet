'use strict';

// Projects and sessions that a person put together under one name. Like the
// snooze list, this is kept by the computer the person looks at. No folder moves.

const FILE = 'groups.json';
const MAX = 500;

function createGroups({ store }) {
  const all = () => {
    const raw = store.read(FILE, {});
    return { sessions: { ...raw?.sessions }, projects: { ...raw?.projects } };
  };
  const keyOf = (p) => `${p.node}|${p.key}`;
  const add = (list, map, key) => list.map((x) => (Object.hasOwn(map, key(x)) ? { ...x, group: map[key(x)] } : x));

  // An empty name puts it back on its own.
  function set({ session, project }, name) {
    const list = all();
    const [map, key] = session ? [list.sessions, session] : [list.projects, keyOf(project)];
    delete map[key];
    if (name) map[key] = name;
    list.sessions = Object.fromEntries(Object.entries(list.sessions).slice(-MAX));
    store.write(FILE, list);
  }

  return {
    set,
    sessions: (list) => add(list, all().sessions, (s) => s.id),
    projects: (list) => add(list, all().projects, keyOf),
  };
}

module.exports = { createGroups };
