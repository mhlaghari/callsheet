(function () {
  'use strict';

  const bytes = (key) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

  // What a browser needs to feel like an app: notifications, a badge, and room for the keyboard.
  function createPhone({ windowObj, appEl, api, open }) {
    const nav = windowObj.navigator || {};
    const installed = Boolean(nav.standalone || windowObj.matchMedia?.('(display-mode: standalone)').matches);
    const apple = /iPhone|iPad/.test(nav.userAgent || '');
    const sw = windowObj.stunterm ? null : nav.serviceWorker;
    const ready = sw?.register?.('sw.js').then(() => sw.ready).catch(() => null);
    sw?.addEventListener?.('message', (e) => { if (e.data?.open) open(e.data.open); });

    // iOS lays the keyboard over the page, so shrink the page to what is left.
    const vv = windowObj.visualViewport;
    const fit = () => {
      const covered = windowObj.innerHeight - vv.height > 80 && vv.scale === 1;
      appEl.style.height = covered ? `${Math.round(vv.height)}px` : '';
      if (covered) windowObj.scrollTo(0, 0);
    };
    if (vv && !windowObj.stunterm) vv.addEventListener('resize', fit);

    let badge = 0;
    return {
      // iOS allows notifications, and keeps the login, only in the app on the home screen.
      needsInstall: apple && !installed,
      canNotify: () => Boolean(ready && windowObj.PushManager && windowObj.Notification),
      setBadge(n) {
        if (n === badge || windowObj.stunterm) return;
        badge = n;
        nav.setAppBadge?.(n)?.catch?.(() => {});
      },
      async notify(finished) {
        if (await windowObj.Notification.requestPermission() !== 'granted') throw new Error('push_denied');
        const reg = await ready;
        if (!reg) throw new Error('push_failed');
        const { key } = await api.push();
        const sub = await reg.pushManager.getSubscription() ||
          await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
        return api.setPush({ ...sub.toJSON(), finished });
      },
      async quiet() {
        await api.dropPush();
        const reg = await ready;
        await (await reg?.pushManager.getSubscription())?.unsubscribe();
      },
    };
  }

  const api = { createPhone };
  if (typeof module === 'object') module.exports = api; else window.CSPhone = api;
})();
