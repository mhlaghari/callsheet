'use strict';

// Notifications of one paired phone.
const routes = [
  { method: 'GET', path: '/v1/push', role: 'device', handler: ({ ctx, device }) => ({ status: 200, json: ctx.push.status(device.deviceId) }) },
  {
    method: 'POST', path: '/v1/push', role: 'device',
    async handler({ ctx, device, body }) {
      await ctx.push.subscribe(device.deviceId, body);
      return { status: 200, json: ctx.push.status(device.deviceId) };
    },
  },
  {
    method: 'DELETE', path: '/v1/push', role: 'device',
    handler({ ctx, device }) { ctx.push.unsubscribe(device.deviceId); return { status: 200, json: { ok: true } }; },
  },
];

module.exports = { routes };
