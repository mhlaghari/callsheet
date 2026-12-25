'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { create: createConsole } = require('../src/node/adapters/console');
const { create: createClaudeAgents } = require('../src/node/adapters/claude-agents');
const { createRegistry } = require('../src/node/registry');

const SID = '11111111-2222-3333-4444-555555555555';

// One Claude session on a Windows computer, with a helper that only takes notes.
function setup(t, { platform = 'win32', record = {}, row = {}, helper = () => [null, '', ''] } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-console-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  const file = path.join(home, '.claude', 'sessions', '501.json');
  const save = (r) => fs.writeFileSync(file, JSON.stringify({ sessionId: SID, entrypoint: 'cli', status: 'idle', ...r }));
  save(record);
  const requests = [];
  const con = createConsole({
    env: {}, platform, home,
    execFileFn(bin, args, opts, cb) {
      return { stdin: { on() {}, end(json) { requests.push(JSON.parse(json)); setImmediate(() => cb(...helper())); } } };
    },
  });
  const rows = [{ pid: 501, cwd: '/work/app', startedAt: 1000, sessionId: SID, name: 'App', status: 'idle', ...row }];
  const claude = createClaudeAgents({ env: {}, platform, home, execFileFn: (bin, args, opts, cb) => cb(null, JSON.stringify(rows), '') });
  const registry = createRegistry({ node: 'pc', adapters: [claude, con] });
  return { registry, con, requests, save, file, id: `pc~claude-agents~${SID}` };
}

test('a Claude session in a Windows terminal takes a reply with its line breaks', async (t) => {
  const { registry, requests, id } = setup(t);
  const [session] = await registry.list();
  assert.equal(session.caps.send, true);
  assert.deepEqual(session.carrier, { kind: 'console', id: '501@1000' });
  await registry.send(id, 'yes\nplease \x1b[201~now');
  assert.deepEqual(requests, [{ pid: 501, startedAt: 1000, mode: 'send', text: 'yes\nplease [201~now' }]);
});

test('sessions outside a Windows terminal stay read-only', async (t) => {
  for (const options of [{ platform: 'linux' }, { record: { entrypoint: 'claude-vscode' } }, { record: { sessionId: 'other' } }]) {
    const { registry } = setup(t, options);
    const [session] = await registry.list();
    assert.equal(session.caps.send, false);
    assert.equal(session.carrier, null);
  }
});

test('a background session has a hidden terminal, other SDK sessions have none', async (t) => {
  const { registry, requests, id } = setup(t, { record: { entrypoint: 'sdk-cli', kind: 'bg' } });
  assert.equal((await registry.list())[0].caps.send, true);
  await registry.send(id, 'go on');
  assert.equal(requests[0].text, 'go on');
  const other = setup(t, { record: { entrypoint: 'sdk-cli', kind: 'interactive' } });
  assert.equal((await other.registry.list())[0].caps.send, false);
});

test('nothing is typed into an open question or after the agent left', async (t) => {
  const { con, requests, save, file } = setup(t);
  save({ status: 'waiting' });
  await assert.rejects(con.send('501@1000', 'hi'), { code: 'dialog_open' });
  fs.rmSync(file);
  await assert.rejects(con.send('501@1000', 'hi'), { code: 'agent_left' });
  await assert.rejects(con.send('501; calc', 'hi'), { code: 'agent_left' });
  assert.deepEqual(requests, []);
});

test('an open question is answered with the keys on its screen', async (t) => {
  const { registry, requests, id } = setup(t, { row: { status: 'waiting', waitingFor: 'permission' }, helper: () => [null, 'Do it?\n1. Yes', ''] });
  const [session] = await registry.list();
  assert.equal(session.state, 'needs_you');
  assert.equal(session.caps.send, false);
  const { text, mark } = await registry.screen(id);
  assert.equal(text, 'Do it?\n1. Yes');
  await registry.press(id, '1', mark);
  assert.deepEqual(requests.map((r) => [r.mode, r.key]), [['screen', undefined], ['screen', undefined], ['press', '1']]);
});

test('the reason of a refused helper is kept', async (t) => {
  let word = 'agent_left';
  const { con } = setup(t, { helper: () => [new Error('exit 1'), '', `${word}\r\n`] });
  await assert.rejects(con.send('501@1000', 'hi'), { code: 'agent_left' });
  word = 'attach_failed_5';
  await assert.rejects(con.send('501@1000', 'hi'), { code: 'carrier_failed', message: 'console: attach_failed_5' });
});

test('a finished turn with a background command still running is not shown as working', async (t) => {
  const { registry } = setup(t, { row: { status: 'busy' }, record: { status: 'shell' } });
  assert.equal((await registry.list())[0].state, 'idle');
  const busy = setup(t, { row: { status: 'busy' }, record: { status: 'busy' } });
  assert.equal((await busy.registry.list())[0].state, 'working');
});
