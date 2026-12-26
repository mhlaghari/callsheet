'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnded } = require('../src/node/ended');
const { createGroups } = require('../src/node/groups');
const { routes } = require('../src/node/routes/projects');

const memory = () => { const files = {}; return { files, read: (f, d) => (f in files ? structuredClone(files[f]) : d), write: (f, v) => { files[f] = structuredClone(v); } }; };
const MIN = 60000;

test('an agent whose program is gone stays as stopped for two days', () => {
  const store = memory();
  let ts = 1e12;
  const dead = new Set();
  const make = () => createEnded({ store, now: () => ts, alive: (pid) => !dead.has(pid) });
  let ended = make();
  const s = (id, pid, extra) => ({ reader: 'cli', session: { id, pid, adapter: 'cli', state: 'working', updatedAt: 5, caps: { send: true }, ...extra } });
  const long = s('long', 1);
  assert.deepEqual(ended.track([long, s('term', 2, { adapter: 'hc' }), s('app', null)]), []);
  ts += 30 * MIN;
  long.source = { file: 'x.jsonl' };
  assert.deepEqual(ended.track([long, s('short', 3)]), []);
  assert.deepEqual(ended.track([]), [], 'a list that misses a running agent does not stop it');
  dead.add(1).add(2).add(3);
  const [gone, ...rest] = ended.track([]);
  assert.equal(rest.length, 0);
  assert.deepEqual([gone.session.id, gone.session.state, gone.session.caps.send, gone.session.updatedAt, gone.reader, gone.source.file], ['long', 'stopped', false, 5, 'cli', 'x.jsonl']);
  ended = make();
  assert.equal(ended.track([]).length, 1, 'also after a restart of Callsheet');
  assert.deepEqual(ended.track([s('long', 9)]), [], 'continued');
  dead.add(9);
  assert.equal(ended.track([]).length, 1);
  assert.deepEqual(ended.track([s('first', 20)]).map((r) => r.session.id), ['long']);
  ts += 30 * MIN;
  assert.equal(ended.track([s('second', 20)]).length, 1, 'the same program with a new conversation did not stop');
  ended.track([s('over', 30)]);
  ended.track([s('over', null, { state: 'done' })]);
  dead.add(30);
  ts += 30 * MIN;
  assert.ok(!ended.track([]).some((r) => r.session.id === 'over'), 'done, not stopped');
  ts += 49 * 60 * MIN;
  assert.deepEqual(ended.track([]), []);
  assert.deepEqual(Object.keys(store.files['ended.json']), ['second']);
});

test('projects and sessions can be put under one name, and taken out again', async () => {
  const groups = createGroups({ store: memory() });
  const { handler } = routes.find((r) => r.path === '/v1/groups');
  const post = (body) => handler({ ctx: { groups, bus: { emit() {} } }, body });
  await post({ project: { node: 'mac', key: 'api' }, name: ' Shop ' });
  await post({ session: 'mac~cli~1', name: 'Shop' });
  const rows = [{ node: 'mac', key: 'api' }, { node: 'pc', key: 'api' }];
  assert.deepEqual(groups.projects(rows).map((p) => p.group), ['Shop', undefined]);
  assert.equal(groups.sessions([{ id: 'mac~cli~1' }])[0].group, 'Shop');
  await post({ project: { node: 'mac', key: 'api' }, name: '' });
  assert.deepEqual(groups.projects(rows), rows);
  for (const bad of [{}, { session: 'x' }, { project: { key: 'a' }, name: 'x' }, { session: 'x', name: 'n'.repeat(61) }]) {
    await assert.rejects(post(bad), { status: 400 });
  }
});
