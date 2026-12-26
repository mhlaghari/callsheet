'use strict';

const { projectHome } = require('../project-home');

function notFoundError() {
  const err = new Error('not_found');
  err.status = 404;
  err.code = 'not_found';
  return err;
}

// A computer that asks waits 4 seconds at most, and Git can be slow in a large
// folder. Answer with the saved list then, and tell the page when the scan ends.
const WAIT_MS = 2000;
async function refreshSoon({ catalog, bus }) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, WAIT_MS, true); });
  const scan = catalog.refresh();
  const isLate = await Promise.race([scan, late]);
  clearTimeout(timer);
  if (isLate) scan.then(() => bus.emit('event', { type: 'project.upsert' }), () => {});
}

const routes = [
  {
    method: 'GET',
    path: '/v1/projects',
    role: 'device',
    async handler(req) {
      const { ctx, query } = req;
      if (query?.fresh && ctx.catalog) await refreshSoon(ctx);
      const payload = {
        node: ctx.node,
        projects: ctx.projects.list(),
        nodes: [{ name: ctx.node, ok: true, stale: false }],
      };
      if (query && query.scope === 'all' && ctx.peers) {
        const merged = await ctx.peers.aggregate('projects', payload, { fresh: query.fresh });
        if (ctx.groups) merged.projects = ctx.groups.projects(merged.projects);
        return { status: 200, json: merged };
      }
      return { status: 200, json: payload };
    },
  },
  {
    method: 'GET',
    path: '/v1/projects/:key/home',
    role: 'device',
    async handler(req) {
      const { ctx, params } = req;
      const fwd = await ctx.peers?.forwardIfRemote(req);
      if (fwd) return fwd;
      const project = ctx.projects.list().find((p) => p.key === params.key);
      if (!project) throw notFoundError();
      const [home, history, live] = await Promise.all([
        projectHome(project.root),
        ctx.search ? ctx.search.query('', { limit: 200 }) : { items: [] },
        ctx.registry.list(),
      ]);
      const running = new Set(live.map((s) => s.id.split('~').slice(2).join('~')));
      const inside = (cwd) => cwd === project.root || /^[\\/]/.test(String(cwd || '').startsWith(project.root) ? cwd.slice(project.root.length) : '');
      const recent = history.items.filter((it) => it.sessionId && it.title !== it.sessionId && inside(it.cwd) && !running.has(it.sessionId)).slice(0, 8)
        .map(({ sessionId, vendor, title, cwd, updatedAt }) => ({ sessionId, vendor, title, cwd, updatedAt }));
      return { status: 200, json: { project, ...home, recent } };
    },
  },
  {
    // Not forwarded: how a person groups things is kept where they look.
    method: 'POST',
    path: '/v1/groups',
    role: 'device',
    async handler({ ctx, body }) {
      const { session, project, name } = body || {};
      const text = (v) => typeof v === 'string' && v.length > 0 && v.length <= 300;
      if (!(text(session) || (text(project?.key) && text(project?.node))) || typeof name !== 'string' || name.trim().length > 60) {
        throw Object.assign(new Error('bad_request'), { status: 400, code: 'bad_request' });
      }
      ctx.groups.set({ session, project }, name.trim());
      ctx.bus.emit('event', { type: 'project.upsert' });
      return { status: 200, json: { ok: true } };
    },
  },
  ...['pinned', 'archived'].map((flag) => ({
    method: 'POST',
    path: flag === 'pinned' ? '/v1/projects/:key/pin' : '/v1/projects/:key/archive',
    role: 'device',
    async handler(req) {
      const { ctx, body, params } = req;
      const fwd = await ctx.peers?.forwardIfRemote(req);
      if (fwd) return fwd;
      const project = ctx.projects.mark(params.key, flag, body?.[flag] === true);
      if (!project) throw notFoundError();
      return { status: 200, json: project };
    },
  })),
  {
    method: 'POST',
    path: '/v1/projects',
    role: 'local',
    loopbackOnly: true,
    async handler(req) {
      const { ctx, body } = req;
      if (ctx.peers && typeof ctx.peers.forwardIfRemote === 'function') {
        const fwd = await ctx.peers.forwardIfRemote(req);
        if (fwd) return fwd;
      }
      const project = ctx.projects.add(body ? body.path : undefined);
      return { status: 201, json: project };
    },
  },
  {
    method: 'DELETE',
    path: '/v1/projects/:key',
    role: 'local',
    loopbackOnly: true,
    async handler(req) {
      const { ctx, params } = req;
      if (ctx.peers && typeof ctx.peers.forwardIfRemote === 'function') {
        const fwd = await ctx.peers.forwardIfRemote(req);
        if (fwd) return fwd;
      }
      if (!ctx.projects.remove(params.key)) {
        throw notFoundError();
      }
      return { status: 200, json: { ok: true } };
    },
  },
];

module.exports = { routes };
