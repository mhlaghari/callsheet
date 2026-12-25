'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { savePicture } = require('../src/node/pictures.js');
const { routes } = require('../src/node/routes/sessions.js');
const inspect = require('../src/node/routes/inspect.js');
const { clamp } = require('../src/web/side.js');

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('rest')]);
const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-pic-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('a picture is saved in a private folder under a name the service chose', (t) => {
  const dir = temp(t);
  const file = savePicture(dir, PNG);
  assert.match(path.relative(dir, file), /^pictures[\\/]picture-[0-9a-f]{16}\.png$/);
  assert.deepEqual(fs.readFileSync(file), PNG);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.notEqual(savePicture(dir, PNG), file);
  assert.match(savePicture(dir, Buffer.from('ffd8ffe000', 'hex')), /\.jpg$/);
  assert.throws(() => savePicture(dir, Buffer.from('<svg onload=x>')), { code: 'bad_picture' });
  assert.throws(() => savePicture(dir, Buffer.concat([PNG, Buffer.alloc(20 * 1024 * 1024)])), { code: 'too_large' });
});

test('the picture route saves only for a listed session that takes a message', async (t) => {
  const dir = temp(t);
  const route = routes.find((r) => r.path === '/v1/sessions/:id/picture');
  const sessions = [{ id: 'mac~hc~a', caps: { send: true } }, { id: 'mac~hc~b', caps: { send: false } }];
  const call = (id, data) => route.handler({ params: { id }, body: { data }, ctx: { registry: { list: async () => sessions }, store: { dir, appendJsonl() {} } } });
  const res = await call('mac~hc~a', PNG.toString('base64'));
  assert.equal(res.status, 201);
  assert.deepEqual(fs.readFileSync(res.json.path), PNG);
  await assert.rejects(call('mac~hc~b', PNG.toString('base64')), { code: 'unsupported' });
  await assert.rejects(call('mac~hc~c', PNG.toString('base64')), { code: 'not_found' });
  await assert.rejects(call('mac~hc~a'), { code: 'bad_picture' });
});

test('a document named by an agent opens from its folder, the repository or the document that links to it', async (t) => {
  const root = fs.realpathSync(temp(t));
  const outside = fs.realpathSync(temp(t));
  const cwd = path.join(root, 'app');
  fs.mkdirSync(path.join(cwd, 'docs'), { recursive: true });
  for (const f of ['app/docs/a.md', 'app/docs/b.md', 'TOP.md']) fs.writeFileSync(path.join(root, f), f);
  fs.writeFileSync(path.join(outside, 'x.md'), 'secret');
  const route = inspect.routes.find((r) => r.path === '/v1/docs');
  const ctx = { registry: { list: async () => [{ id: 's', cwd }] }, repo: { get: (c) => (c === cwd ? { root } : null) }, projects: { list: () => [] } };
  const open = async (query) => (await route.handler({ query: { session: 's', ...query }, ctx })).json.content;
  assert.equal(await open({ file: 'docs/a.md' }), 'app/docs/a.md');
  assert.equal(await open({ file: 'TOP.md' }), 'TOP.md');
  assert.equal(await open({ file: 'b.md', from: path.join(cwd, 'docs', 'a.md') }), 'app/docs/b.md');
  await assert.rejects(open({ file: 'gone.md' }), { code: 'not_found' });
  await assert.rejects(open({ file: path.relative(cwd, path.join(outside, 'x.md')) }), { code: 'forbidden_path' });
  await assert.rejects(open({ file: 'x.md', from: path.join(outside, 'y.md') }), { code: 'forbidden_path' });
  await assert.rejects(open({ file: 'docs/a.md', session: 'unknown' }), { code: 'not_found' });
});

test('the sidebar width stays within its limits', () => {
  assert.deepEqual([null, 'x', 10, 300.4, 5000].map(clamp), [340, 340, 240, 300, 640]);
});
