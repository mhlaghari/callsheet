'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { createPush, encrypt, vapid } = require('../src/node/push');
const { openStore } = require('../src/node/store');

const raw = (s) => Buffer.from(s, 'base64url');
const PHONE = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
const ENDPOINT = 'https://web.push.apple.com/abc';

test('a message is encrypted as in the example of RFC 8291', () => {
  const body = encrypt('When I grow up, I want to be a watermelon', PHONE, { salt: raw('DGv6ra1nlYgDCS1FRnbzlw'), privateKey: raw('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') });
  assert.equal(body.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('the sender signs for the push service', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const [, token] = /^vapid t=([^,]+), k=/.exec(vapid(ENDPOINT, privateKey.export({ format: 'jwk' }), 0));
  const [head, claims, sig] = token.split('.');
  assert.ok(crypto.verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, raw(sig)));
  assert.equal(JSON.parse(raw(claims)).aud, 'https://web.push.apple.com');
});

test('a phone hears once about a question that stays open, and about finished agents when asked', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-push-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let now = 1e12;
  let sessions = [];
  let status = 201;
  const sent = [];
  let known = [{ id: 'dev_1', expiresAt: 2e12 }];
  const push = createPush({
    store: openStore(dir), bus: new EventEmitter(), now: () => now, checkMs: 1e6,
    list: async () => sessions, devices: () => known,
    fetchFn: async (url, init) => { sent.push(init); return { status }; },
  });
  t.after(() => push.stop());
  const news = async (...list) => {
    sessions = list.map(([id, state, later]) => ({ id, title: id, state, later }));
    const before = sent.length;
    await push.check();
    return sent.length - before;
  };

  await assert.rejects(push.subscribe('dev_1', { endpoint: 'https://example.com/x', keys: PHONE }), { code: 'bad_subscription' });
  await assert.rejects(push.subscribe('dev_1', { endpoint: 'http://web.push.apple.com/x', keys: PHONE }), { code: 'bad_subscription' });
  status = 400;
  await assert.rejects(push.subscribe('dev_1', { endpoint: ENDPOINT, keys: PHONE }), { code: 'push_failed' });
  assert.equal(push.status('dev_1').on, false);
  status = 201;
  await push.subscribe('dev_1', { endpoint: ENDPOINT, keys: PHONE });
  assert.equal(push.status('dev_1').on, true);
  assert.equal(sent.at(-1).headers['Content-Encoding'], 'aes128gcm');

  assert.equal(await news(['old', 'needs_you'], ['a', 'working']), 0, 'what was open before is not news');
  assert.equal(await news(['a', 'needs_you']), 0, 'time to answer at the computer');
  now += 25000;
  assert.equal(await news(['a', 'needs_you']), 1);
  now += 25000;
  assert.equal(await news(['a', 'needs_you']), 0);
  await news(['a', 'working']);
  assert.equal(await news(['a', 'idle']), 0, 'finished agents are off');
  await push.subscribe('dev_1', { endpoint: ENDPOINT, keys: PHONE, finished: true });
  await news(['a', 'working'], ['b', 'working']);
  assert.equal(await news(['a', 'idle'], ['b', 'idle', { kind: 'snooze' }]), 1, 'not for a snoozed one');

  await news(['a', 'working']);
  known = [];
  assert.equal(await news(['a', 'idle']), 0, 'a removed phone hears nothing');
  known = [{ id: 'dev_1', expiresAt: 2e12 }];
  await news(['a', 'working']);
  status = 410;
  assert.equal(await news(['a', 'idle']), 1);
  assert.equal(push.status('dev_1').on, false, 'a phone that removed the app is forgotten');
});
