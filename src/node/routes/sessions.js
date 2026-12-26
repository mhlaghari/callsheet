'use strict';

const path = require('node:path');
const { makeError, ALLOWED_START_VENDORS } = require('../adapter-contract');
const { createWorktree } = require('../repo');
const { moveSession } = require('../move');
const { savePicture, MAX_BYTES } = require('../pictures');

const TEMP_RE = /^(\/private)?\/(tmp|var)\/|[\\/]Temp[\\/]/i;

async function maybeForward(req) {
  if (req.ctx && req.ctx.peers) {
    const r = await req.ctx.peers.forwardIfRemote(req);
    if (r) return r;
  }
  return null;
}

function clampLimit(raw) {
  if (raw === undefined || raw === null || raw === '') return 50;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(1, Math.min(200, Math.trunc(n))) : 50;
}

function mergeSessionPorts(sessions, detected) {
  if (!detected) return sessions;
  const getPorts = typeof detected.get === 'function' ? (id) => detected.get(id) : (id) => detected[id];
  return sessions.map((s) => {
    const extra = getPorts(s.id);
    if (!Array.isArray(extra) || extra.length === 0) return s;
    const base = Array.isArray(s.ports) ? s.ports : [];
    return { ...s, ports: Array.from(new Set([...base, ...extra])).sort((a, b) => a - b) };
  });
}

function audit(ctx, payload) {
  if (ctx.store) ctx.store.appendJsonl('audit.jsonl', payload);
}

const routes = [
  {
    method: 'GET',
    path: '/v1/sessions',
    role: 'device',
    async handler(req) {
      const { ctx } = req;
      let sessions = await ctx.registry.list();
      ctx.projects?.ensureFromSessions?.(sessions.filter((s) => !TEMP_RE.test(s.cwd)));
      if (ctx.ports && typeof ctx.ports.forSessions === 'function') {
        const detected = await ctx.ports.forSessions(sessions);
        sessions = mergeSessionPorts(sessions, detected);
      }
      if (ctx.repo) sessions = sessions.map((s) => ({ ...s, ...ctx.repo.get(s.cwd) }));
      const away = Boolean(
        ctx.adapters && ctx.adapters.hooks && typeof ctx.adapters.hooks.away === 'function'
          ? ctx.adapters.hooks.away()
          : false
      );
      const payload = {
        node: ctx.node,
        sessions,
        nodes: [{ name: ctx.node, ok: true, stale: false, away }],
      };
      if (req.query && req.query.scope === 'all' && ctx.peers) {
        const merged = await ctx.peers.aggregate('sessions', payload);
        if (ctx.later) merged.sessions = ctx.later.annotate(merged.sessions);
        if (ctx.groups) merged.sessions = ctx.groups.sessions(merged.sessions);
        return { status: 200, json: merged };
      }
      return { status: 200, json: payload };
    },
  },
  {
    method: 'GET',
    path: '/v1/sessions/:id/messages',
    role: 'device',
    async handler(req) {
      const fwd = await maybeForward(req);
      if (fwd) return fwd;
      const limit = clampLimit(req.query && req.query.limit);
      return { status: 200, json: await req.ctx.registry.read(req.params.id, { limit }) };
    },
  },
  {
    method: 'GET',
    path: '/v1/sessions/:id/screen',
    role: 'device',
    async handler(req) {
      const fwd = await maybeForward(req);
      if (fwd) return fwd;
      return { status: 200, json: await req.ctx.registry.screen(req.params.id) };
    },
  },
  {
    method: 'POST',
    path: '/v1/sessions/:id/key',
    role: 'device',
    async handler(req) {
      const fwd = await maybeForward(req);
      if (fwd) return fwd;
      const { key, mark } = req.body || {};
      await req.ctx.registry.press(req.params.id, key, mark);
      audit(req.ctx, { event: 'session.key', id: req.params.id, key, deviceId: req.device?.deviceId || null });
      return { status: 200, json: { ok: true } };
    },
  },
  {
    method: 'POST',
    path: '/v1/sessions/:id/send',
    role: 'device',
    async handler(req) {
      const fwd = await maybeForward(req);
      if (fwd) return fwd;
      if (!req.body || typeof req.body.text !== 'string') {
        throw makeError('bad_text', 'text must be 1..8000 chars', 400);
      }
      const clean = req.body.text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim();
      if (clean.length < 1 || clean.length > 8000) {
        throw makeError('bad_text', 'text must be 1..8000 chars', 400);
      }
      await req.ctx.registry.send(req.params.id, clean);
      audit(req.ctx, { event: 'session.send', id: req.params.id, deviceId: req.device?.deviceId || null, chars: clean.length });
      return { status: 200, json: { ok: true } };
    },
  },
  {
    // Kept here and not forwarded: it is this person's list, not a fact about the agent.
    method: 'POST',
    path: '/v1/sessions/:id/later',
    role: 'device',
    async handler({ ctx, params, body }) {
      const { kind, until } = body || {};
      if (!['snooze', 'done', 'none'].includes(kind) || (until != null && !(Number.isFinite(until) && until > Date.now()))) {
        throw makeError('bad_request', 'kind must be snooze, done or none, and until a time to come', 400);
      }
      const session = (await ctx.everySession()).find((s) => s.id === params.id);
      if (!session) throw makeError('not_found', 'session not found', 404);
      ctx.later.set(session, kind, kind === 'snooze' ? until : undefined);
      ctx.bus.emit('event', { type: 'later.changed', id: params.id });
      return { status: 200, json: { ok: true } };
    },
  },
  {
    // Saved on the computer that runs the agent, so its path works there.
    method: 'POST',
    path: '/v1/sessions/:id/picture',
    role: 'device',
    maxBytes: Math.ceil(MAX_BYTES * 4 / 3) + 1024,
    async handler(req) {
      const fwd = await maybeForward(req);
      if (fwd) return fwd;
      const session = (await req.ctx.registry.list()).find((s) => s.id === req.params.id);
      if (!session) throw makeError('not_found', 'session not found', 404);
      if (!session.caps.send) throw makeError('unsupported', 'send unsupported', 409);
      if (typeof req.body?.data !== 'string') throw makeError('bad_picture', 'data must be base64', 400);
      const file = savePicture(req.ctx.store.dir, Buffer.from(req.body.data, 'base64'));
      audit(req.ctx, { event: 'session.picture', id: req.params.id, deviceId: req.device?.deviceId || null });
      return { status: 201, json: { path: file } };
    },
  },
  {
    method: 'POST',
    path: '/v1/sessions/:id/approve',
    role: 'device',
    async handler(req) {
      const fwd = await maybeForward(req);
      if (fwd) return fwd;
      const body = req.body;
      if (!body || typeof body.requestId !== 'string' || !body.requestId.length || (body.decision !== 'allow' && body.decision !== 'deny')) {
        throw makeError('bad_decision', 'invalid approval payload', 400);
      }
      await req.ctx.registry.approve(req.params.id, body.requestId, body.decision);
      audit(req.ctx, { event: 'session.approve', id: req.params.id, requestId: body.requestId, decision: body.decision, deviceId: req.device?.deviceId || null });
      return { status: 200, json: { ok: true } };
    },
  },
  {
    method: 'POST',
    path: '/v1/sessions',
    role: 'device',
    async handler(req) {
      const fwd = await maybeForward(req);
      if (fwd) return fwd;
      const body = req.body;
      if (!body || typeof body.cwd !== 'string' || !body.cwd.trim() || typeof body.vendor !== 'string' || !body.vendor.trim()) {
        throw makeError('bad_request', 'cwd and vendor are required', 400);
      }
      // A phone or another computer starts agents only in folders this one already knows.
      if (req.device?.role !== 'local' && !req.ctx.projects?.list().some((p) => p.root === body.cwd)) {
        throw makeError('unknown_folder', 'not a project of this computer', 403);
      }
      if (body.prompt !== undefined && (typeof body.prompt !== 'string' || body.prompt.length > 8000)) {
        throw makeError('bad_text', 'prompt must be up to 8000 chars', 400);
      }
      const prompt = (body.prompt || '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim();
      if (!ALLOWED_START_VENDORS.includes(body.vendor)) throw makeError('bad_vendor', 'unsupported vendor', 400);
      const { hc } = req.ctx.adapters || {};
      if (hc && !hc.connected()) throw makeError('no_terminal', 'herdr-core is not connected', 409);
      const cwd = body.branch
        ? await createWorktree({ cwd: body.cwd, branch: body.branch, dir: path.join(req.ctx.store.dir, 'worktrees') })
        : body.cwd;
      const res = await req.ctx.registry.startSession({ cwd, vendor: body.vendor, adapter: body.adapter, ...(prompt ? { prompt } : {}) });
      if (req.ctx.projects) {
        try { req.ctx.projects.add(body.cwd); } catch {}
      }
      audit(req.ctx, { event: 'session.start', id: res.id, vendor: body.vendor, cwd, deviceId: req.device?.deviceId || null });
      return { status: 201, json: { ...res, cwd } };
    },
  },
  {
    method: 'POST',
    path: '/v1/sessions/:id/move',
    role: 'local',
    loopbackOnly: true,
    async handler(req) {
      const fwd = await maybeForward(req);
      if (fwd) return fwd;
      const { ctx } = req;
      const res = await moveSession(req.params.id, { registry: ctx.registry, hc: ctx.adapters?.hc });
      const id = `${ctx.node}~hc~${res.id}`;
      audit(ctx, { event: 'session.move', id: req.params.id, to: id });
      return { status: 200, json: { id } };
    },
  },
];

module.exports = { routes };
