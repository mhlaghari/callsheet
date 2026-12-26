'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createLater } = require('../src/node/later');
const { openStore } = require('../src/node/store');
const { buildNode } = require('../src/node/main');
const { snoozeTimes } = require('../src/web/workflow');
const view = require('../src/web/view');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-later-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a done session comes back with something new, and a snoozed one when it asks or its time is up', (t) => {
  let now = 1000;
  const store = openStore(tempDir(t));
  const later = createLater({ store, now: () => now });
  const s = (state, updatedAt) => ({ id: 'a', state, updatedAt });
  const kind = (session) => later.annotate([session])[0].later?.kind;

  later.set(s('idle', 10), 'done');
  assert.equal(kind(s('idle', 10)), 'done');
  assert.equal(kind(s('unknown', 99)), 'done', 'a session that cannot be read has no news');
  assert.equal(createLater({ store }).annotate([s('idle', 10)])[0].later.kind, 'done', 'kept after a restart');
  assert.equal(kind(s('idle', 20)), undefined);
  assert.equal(kind(s('idle', 10)), undefined, 'and it stays back');

  later.set(s('idle', 10), 'done');
  assert.equal(kind(s('working', 10)), undefined);

  later.set(s('working', 10), 'snooze', 5000);
  assert.deepEqual(later.annotate([s('idle', 30)])[0].later, { kind: 'snooze', until: 5000 }, 'a finished answer does not wake it');
  assert.equal(kind(s('needs_you', 31)), undefined);

  later.set(s('needs_you', 40), 'snooze', 5000);
  assert.equal(kind(s('needs_you', 40)), 'snooze', 'the question you snoozed stays away');
  now = 5000;
  assert.equal(kind(s('needs_you', 40)), 'back');
  later.set(s('needs_you', 40), 'none');
  assert.equal(kind(s('needs_you', 40)), undefined);

  later.set(s('idle', 50), 'snooze');
  now = 1e12;
  assert.equal(kind(s('idle', 50)), 'snooze', 'until it asks');
});

test('what is put away folds up in its project, and a returned session is your turn', () => {
  const s = (id, state, later, updatedAt = 1) => ({ id, node: 'mac', vendor: 'claude', title: id, state, updatedAt, cwd: '/w/a', caps: {}, later });
  const sessions = [s('ask', 'needs_you', { kind: 'snooze', until: 9e12 }), s('fin', 'idle', { kind: 'done' }), s('back', 'idle', { kind: 'back' }), s('here', 'idle', undefined, 1000)];
  const html = view.renderQueue({ tab: 'sessions', me: { role: 'device', node: 'mac' }, now: 1000, seen: { here: 2000 }, projects: [], sessions });
  assert.deepEqual([...html.matchAll(/data-key="([^"]+)"/g)].map((m) => m[1]), ['p-a', 'here', 'back', 'old-a', 'ask', 'fin']);
  assert.match(html, /k-turn[^>]*data-id="back"/);
  assert.deepEqual(view.needsYou(sessions), []);
  assert.match(html, /data-action="wake" data-id="fin"/);
  assert.ok(!view.renderQueue({ sessions: [s('w', 'working')] }).includes('data-action="done"'), 'a working agent is not done');
});

test('snooze offers times that are ahead', () => {
  const monday = new Date(2026, 5, 1, 8, 0); // before 9:00 on a Monday
  const times = Object.fromEntries(snoozeTimes(monday));
  assert.equal(times['Next Monday, 9:00'], new Date(2026, 5, 8, 9).getTime());
  assert.equal(times['Tomorrow, 9:00'], new Date(2026, 5, 2, 9).getTime());
  assert.equal(times['Until it asks'], undefined);
});

test('a phone and the window share one list through the service', async (t) => {
  const node = buildNode({ env: { CS_HOME: tempDir(t), CS_FAKE: '1', CS_PORT: '0', CS_QUIET: '1' } });
  const { port } = await node.start();
  t.after(() => node.stop());
  const headers = { Authorization: `Bearer ${node.ctx.auth.localToken()}`, 'Content-Type': 'application/json' };
  const url = `http://127.0.0.1:${port}/v1/sessions`;
  const list = async () => (await (await fetch(`${url}?scope=all`, { headers })).json()).sessions;
  const put = async (id, body) => (await fetch(`${url}/${encodeURIComponent(id)}/later`, { method: 'POST', headers, body: JSON.stringify(body) })).status;
  const { id } = (await list()).find((s) => s.state === 'idle');
  assert.equal(await put(id, { kind: 'done' }), 200);
  assert.equal((await list()).find((s) => s.id === id).later.kind, 'done');
  assert.equal(await put(id, { kind: 'none' }), 200);
  assert.equal((await list()).find((s) => s.id === id).later, undefined);
  assert.equal(await put(id, { kind: 'snooze', until: 5 }), 400);
  assert.equal(await put('nobody', { kind: 'done' }), 404);
  assert.equal((await fetch(`${url}/x/later`, { method: 'POST' })).status, 401);
});
