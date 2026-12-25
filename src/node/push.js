'use strict';

// Notifications for a phone that has Callsheet on its home screen (Web Push,
// RFC 8291 and 8292). The text is encrypted for that one phone. The push service
// of its maker only passes it on.

const crypto = require('node:crypto');
const { makeError } = require('./adapter-contract');

const FILE = 'push.json';
const CHECK_MS = 10000;
const WAIT_MS = 20000; // time to answer at the computer first
const HOSTS = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;
const b64 = (buf) => Buffer.from(buf).toString('base64url');
const raw = (text) => Buffer.from(String(text || ''), 'base64url');

function encrypt(text, { p256dh, auth }, { salt = crypto.randomBytes(16), privateKey } = {}) {
  const ecdh = crypto.createECDH('prime256v1');
  if (privateKey) ecdh.setPrivateKey(privateKey); else ecdh.generateKeys();
  const ours = ecdh.getPublicKey();
  const theirs = raw(p256dh);
  const hkdf = (key, seed, info, size) => Buffer.from(crypto.hkdfSync('sha256', key, seed, info, size));
  const ikm = hkdf(ecdh.computeSecret(theirs), raw(auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, ours]), 32);
  const cipher = crypto.createCipheriv('aes-128-gcm', hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12));
  const head = Buffer.alloc(5);
  head.writeUInt32BE(4096);
  head[4] = ours.length;
  return Buffer.concat([salt, head, ours, cipher.update(text), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
}

function vapid(endpoint, jwk, now) {
  const part = (o) => b64(JSON.stringify(o));
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: 'mailto:push@example.com' })}`;
  const key = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
  return `vapid t=${body}.${b64(crypto.sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }))}, k=${publicKey(jwk)}`;
}
const publicKey = (jwk) => b64(Buffer.concat([Buffer.from([4]), raw(jwk.x), raw(jwk.y)]));

function createPush({ store, bus, list, devices, fetchFn = global.fetch, now = Date.now, checkMs = CHECK_MS }) {
  let timer = null;
  let checking = false;
  let before = null; // session id -> { state, since, told }
  const watch = () => {}; // a listener on the bus keeps the agents' lists fresh

  const read = () => ({ keys: null, subs: [], ...store.read(FILE, {}) });
  const subs = () => {
    const known = new Set(['local', ...devices().filter((d) => d.expiresAt > now()).map((d) => d.id)]);
    return read().subs.filter((s) => known.has(s.deviceId));
  };
  const save = (next) => { store.write(FILE, { ...read(), subs: next }); arm(); };

  function keys() {
    const saved = read();
    if (saved.keys) return saved.keys;
    const jwk = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
    store.write(FILE, { ...saved, keys: jwk });
    return jwk;
  }

  async function deliver(sub, message) {
    const res = await fetchFn(sub.endpoint, {
      method: 'POST',
      headers: { TTL: '3600', Urgency: 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Authorization: vapid(sub.endpoint, keys(), now()) },
      body: encrypt(JSON.stringify(message), sub),
      signal: AbortSignal.timeout(10000),
    });
    if (res.status === 404 || res.status === 410) save(read().subs.filter((s) => s.endpoint !== sub.endpoint));
    return res.status;
  }

  // Tells the phones about agents that started to wait, or finished, since the last look.
  async function check() {
    if (checking) return;
    checking = true;
    try {
      const sessions = await list();
      const first = !before;
      const after = new Map();
      const news = [];
      for (const s of sessions) {
        const old = before?.get(s.id);
        const same = old?.state === s.state;
        const rec = { state: s.state, since: same ? old.since : now(), told: same ? old.told : first };
        after.set(s.id, rec);
        const away = s.later && s.later.kind !== 'back';
        if (s.state === 'needs_you' && !rec.told && !away && now() - rec.since >= WAIT_MS) {
          rec.told = true;
          news.push({ title: `${s.title || 'An agent'} needs you`, body: String(s.needs?.summary || s.needs?.fullCommand || 'Waiting for your answer').slice(0, 180), id: s.id });
        } else if (s.state === 'idle' && old?.state === 'working' && !away) {
          news.push({ title: `${s.title || 'An agent'} finished`, body: 'Your turn', id: s.id, finished: true });
        }
      }
      before = after;
      const badge = sessions.filter((s) => s.state === 'needs_you' && (!s.later || s.later.kind === 'back')).length;
      for (const sub of subs()) for (const n of news) if (!n.finished || sub.finished) await deliver(sub, { ...n, badge }).catch(() => {});
    } catch { /* look again next time */ } finally { checking = false; }
  }

  function arm() {
    const on = subs().length > 0;
    if (on === Boolean(timer)) return;
    if (on) {
      bus.on('event', watch);
      timer = setInterval(check, checkMs);
      timer.unref();
    } else stop();
  }

  function stop() {
    clearInterval(timer);
    timer = null;
    before = null;
    bus.removeListener('event', watch);
  }

  async function subscribe(deviceId, { endpoint, keys: k, finished } = {}) {
    let url;
    try { url = new URL(endpoint); } catch { /* refused below */ }
    if (url?.protocol !== 'https:' || !HOSTS.test(url.hostname) || raw(k?.p256dh).length !== 65 || raw(k?.auth).length !== 16) {
      throw makeError('bad_subscription', 'not a known push service', 400);
    }
    const old = read().subs.find((s) => s.endpoint === endpoint);
    const sub = { deviceId, endpoint, p256dh: k.p256dh, auth: k.auth, finished: finished === true };
    if (!old) {
      const status = await deliver(sub, { title: 'Notifications are on', body: 'You hear from Callsheet when an agent needs you.' }).catch(() => 0);
      if (status < 200 || status > 299) throw makeError('push_failed', `push service answered ${status}`, 502);
    }
    save([...read().subs.filter((s) => s.endpoint !== endpoint && s.deviceId !== deviceId), sub]);
  }

  return {
    start: arm, stop, check, subscribe,
    status: (deviceId) => { const sub = read().subs.find((s) => s.deviceId === deviceId); return { key: publicKey(keys()), on: Boolean(sub), finished: Boolean(sub?.finished) }; },
    unsubscribe: (deviceId) => save(read().subs.filter((s) => s.deviceId !== deviceId)),
  };
}

module.exports = { createPush, encrypt, vapid };
