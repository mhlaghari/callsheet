(function () {
  'use strict';

  // Update the page in place. Selected text, scroll position, focus and opened
  // details survive a live update because unchanged elements are never replaced.
  function patch(from, to) {
    const want = [...to.childNodes];
    want.forEach((next, i) => {
      let cur = from.childNodes[i];
      const key = next.dataset?.key;
      if (cur && key && cur.dataset?.key !== key) {
        let match = cur.nextSibling;
        while (match && match.dataset?.key !== key) match = match.nextSibling;
        if (match) {
          while (from.childNodes[i] !== match) from.childNodes[i].remove();
          cur = match;
        }
      }
      if (!cur) from.appendChild(next);
      else if (cur.isEqualNode(next)) return;
      else if (cur.nodeType === 1 && cur.nodeName === next.nodeName && cur.dataset.key === key) {
        for (const { name } of [...cur.attributes]) if (name !== 'open' && !next.hasAttribute(name)) cur.removeAttribute(name);
        for (const { name, value } of next.attributes) if (name !== 'open' && cur.getAttribute(name) !== value) cur.setAttribute(name, value);
        patch(cur, next);
      } else cur.replaceWith(next);
    });
    while (from.childNodes.length > want.length) from.lastChild.remove();
  }

  function start({ onResume, onPaint, document, windowObj = globalThis, api, view, EventSourceCtor, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout }) {
    const byId = (id) => document.getElementById(id);
    const [appEl, topEl, mainEl, composerEl, sendFormEl, sendInputEl, sendRoEl, paletteEl, tabbarEl] =
      ['app', 'cs-top', 'cs-main', 'cs-composer', 'cs-send-form', 'cs-send-input', 'cs-send-ro', 'cs-palette', 'cs-tabbar'].map(byId);

    const WIDE_TABS = new Set(['projects', 'diff', 'docs', 'preview', 'pair']);
    const mod = windowObj.navigator?.platform?.startsWith('Win') ? 'Ctrl ' : '⌘';
    const wideScreen = windowObj.matchMedia?.('(min-width: 860px)');
    const state = {
      desktop: Boolean(windowObj.stunterm),
      wide: Boolean(wideScreen?.matches), panel: null, panelError: '', reading: false, loaded: false,
      pending: null, messagesFor: null, mod, shortcut: mod + 'K',
      tab: 'needs', nodeFilter: 'all', me: null, sessions: [], nodes: [], projects: [], telemetry: null,
      selectedId: null, messages: [], diffSource: 'last-turn', diff: null,
      docsList: [], activeDoc: null, preview: null, ports: [],
      order: null, only: null, folded: loadFolded(), seen: loadSeen(), projectQuery: '', project: null, home: null, screen: null, pressing: false,
      pairCode: /^#pair=([A-Z0-9]{4,12})$/i.exec(windowObj.location?.hash || '')?.[1] || '',
      deviceName: /iPhone|iPad|Android/.exec(windowObj.navigator?.userAgent || '')?.[0] || '',
      focus: null, paletteOpen: false, searchQuery: '', searchResults: null, error: '',
    };

    function loadFolded() {
      try { return JSON.parse(windowObj.localStorage.getItem('cs-folded')) || []; } catch { return []; }
    }
    function loadSeen() {
      try { return JSON.parse(windowObj.localStorage.getItem('cs-seen')) || {}; } catch { return {}; }
    }
    function markSeen(ids) {
      for (const s of state.sessions) if (s.later?.kind === 'back' && ids.includes(s.id)) putAway(s, 'none').catch(() => {});
      const now = Date.now();
      for (const id of ids) state.seen[id] = now;
      state.seen = Object.fromEntries(Object.entries(state.seen).sort((a, b) => b[1] - a[1]).slice(0, 300));
      try { windowObj.localStorage.setItem('cs-seen', JSON.stringify(state.seen)); } catch { /* storage is optional */ }
    }

    const pictures = (typeof module === 'object' ? require('./pictures') : windowObj.CSPictures).createPictures({
      document, form: sendFormEl, input: sendInputEl, zone: appEl, session: () => state.selectedId,
      failed: (code) => { state.error = code; paint(); },
    });

    const phone = (typeof module === 'object' ? require('./phone') : windowObj.CSPhone).createPhone({ windowObj, appEl, api, open: (id) => openSession(id) });
    state.needsInstall = phone.needsInstall;

    let namesLoaded = false; // the first list of projects brings their names
    let unsubSse = null;
    let resyncTimer = null;
    let destroyed = false;

    const getAttr = (el, name) => (el && el.getAttribute ? el.getAttribute(name) : null);
    const selectedSession = () => state.sessions.find((s) => s && s.id === state.selectedId) || null;
    const errCode = (err) => (err && (err.code || err.message)) || 'error';
    const asArr = (res, k) => (Array.isArray(res) ? res : (res && Array.isArray(res[k]) ? res[k] : []));

    const workflow = typeof module === 'object' ? require('./workflow') : windowObj.CSWorkflow;
    const panel = workflow.createPanel({ document, windowObj, appEl, api, state, view, openSession, refresh, onResume, onStarted, phone });
    const focused = () => state.focus ? { ...state, sessions: allowedSessions() } : state;

    function findActionEl(target) {
      let cur = target;
      while (cur && cur !== appEl) {
        if (getAttr(cur, 'data-action')) return cur;
        cur = cur.parentElement || cur.parentNode || null;
      }
      return cur && getAttr(cur, 'data-action') ? cur : null;
    }

    const drafts = new Map();
    const lastHtml = new WeakMap();
    let detailRevision = 0;
    let paintedId;
    // A session we just started, or one a notification names. Selected once it is listed.
    let awaiting = /^#session=(.+)$/.exec(windowObj.location?.hash || '')?.[1] || null;
    if (awaiting) {
      awaiting = decodeURIComponent(awaiting);
      state.reading = true;
      windowObj.history?.replaceState(null, '', '/');
    }
    let active = true;
    let syncing;
    let queued = false;
    let lastExtras = 0;
    const sending = new Set();
    let searchTimer;
    let searchRevision = 0;
    let heartbeat;
    const visible = () => active && !document.hidden && !destroyed;

    function select(id) {
      if (id === state.selectedId) return;
      if (state.selectedId) {
        if (state.reading || state.wide) markSeen([state.selectedId]);
        if (sendInputEl.value) drafts.set(state.selectedId, sendInputEl.value);
        else drafts.delete(state.selectedId);
      }
      sendInputEl.value = drafts.get(id) || '';
      state.selectedId = id;
      pictures.show();
      state.messages = [];
      state.messagesFor = null;
      state.diff = null;
      state.docsList = [];
      state.activeDoc = null;
      state.panelError = '';
      state.preview = null;
      detailRevision++;
    }

    function update(el, html) {
      if (lastHtml.get(el) === html) return;
      lastHtml.set(el, html);
      const template = document.createElement && el.childNodes ? document.createElement('template') : null;
      if (!template?.content) { el.innerHTML = html; return; }
      template.innerHTML = html;
      patch(el, template.content);
    }

    function paintPalette() {
      if (!visible()) return;
      paletteEl.hidden = !state.paletteOpen;
      if (!state.paletteOpen) {
        if (lastHtml.get(paletteEl)) cancelSearch();
        update(paletteEl, '');
        return;
      }
      const results = paletteEl.querySelector?.('.palette-results');
      if (results) update(results, view.renderResults(focused()));
      else {
        update(paletteEl, view.renderPalette(focused()));
        paletteEl.querySelector?.('input')?.focus();
      }
    }

    function paint() {
      if (!visible()) return;
      const beside = state.wide && (state.tab === 'projects' ? state.project && state.panel === 'docs' : state.panel);
      appEl.setAttribute?.('data-view', state.tab === 'pair' ? 'pair' : beside ? 'panel' : 'chat');
      appEl.setAttribute?.('data-tab', state.tab);
      appEl.setAttribute?.('data-reading', String(state.reading));
      update(topEl, view.renderTop(state));
      const html = view.renderMain(focused());
      if (lastHtml.get(mainEl) !== html) {
        const scroller = () => mainEl.querySelector?.('.d-main-scroll');
        const pane = scroller();
        const chat = !WIDE_TABS.has(state.tab);
        const follow = chat && (paintedId !== state.selectedId || !pane ||
          pane.scrollHeight - pane.clientHeight - pane.scrollTop < 48);
        update(mainEl, html);
        const next = scroller();
        if (next && follow) next.scrollTop = next.scrollHeight;
        paintedId = chat ? state.selectedId : null;
      }
      paintPalette();
      if (!state.wide) update(tabbarEl, state.tab === 'pair' ? '' : view.renderTabbar(state));
      tabbarEl.hidden = state.wide || state.tab === 'pair';
      const cm = view.composerModel(state);
      composerEl.hidden = !cm.visible;
      sendFormEl.hidden = !cm.canSend;
      sendRoEl.hidden = cm.canSend;
      sendInputEl.placeholder = cm.placeholder;
      update(sendRoEl, `<span>${view.esc(cm.readOnlyReason)}</span>` +
        (cm.fork ? '<button type="button" class="btn btn-sm" data-action="fork-session" title="Opens a copy with the full conversation. The original is untouched.">Continue in a copy</button>' : ''));
      phone.setBadge(view.needsYou(state.sessions).length);
      onPaint?.(state);
    }

    function insertIntoComposer(text) {
      const s = text == null ? '' : String(text);
      if (!s || !sendInputEl) return;
      const cur = String(sendInputEl.value || '');
      sendInputEl.value = cur ? (/\s$/.test(cur) ? cur + s : cur + ' ' + s) : s;
      if (composerEl.hidden) composerEl.hidden = false;
      if (sendFormEl.hidden) {
        sendFormEl.hidden = false;
        sendRoEl.hidden = true;
      }
    }

    async function copy(el, text) {
      try {
        if (windowObj.stunterm?.copy) await windowObj.stunterm.copy(text);
        else await windowObj.navigator.clipboard.writeText(text);
      } catch { throw new Error('copy_failed'); }
      el.textContent = 'Copied';
      setTimeoutFn(() => { el.textContent = 'Copy'; }, 1200);
    }

    async function loadActiveDoc(filePath, node, from) {
      const rev = ++detailRevision;
      const where = state.project ? { project: state.project.key } : { session: state.selectedId };
      const res = await api.docs({ file: filePath, ...where, ...(from ? { from } : {}), ...(node ? { node } : {}) });
      if (rev !== detailRevision) return false;
      state.activeDoc = { path: filePath, ...(typeof res === 'object' ? res : { content: String(res || '') }), node };
      return true;
    }

    function onSseEvent(evt) {
      if (!visible() || !evt) return;
      if (evt.type === 'doc.changed') {
        const doc = state.activeDoc;
        if ((state.tab === 'docs' || state.panel === 'docs') && doc) runGuarded(async () => {
          if (await loadActiveDoc(doc.path, doc.node)) paint();
        });
        return;
      }
      if (evt.type === 'session.messages') {
        if (evt.id === state.selectedId && !WIDE_TABS.has(state.tab)) return runGuarded(async () => { await loadMessages(); paint(); });
        return;
      }
      if (evt.type === 'project.upsert') lastExtras = 0;
      if (resyncTimer !== null) return;
      resyncTimer = setTimeoutFn(() => {
        resyncTimer = null;
        return refresh(false);
      }, evt.type === 'resync' ? 300 : 100);
    }

    function cancelSearch() {
      searchRevision++;
      if (searchTimer) { clearTimeoutFn(searchTimer.id); searchTimer.resolve(); searchTimer = null; }
    }

    function disconnect() {
      cancelSearch();
      if (unsubSse) unsubSse();
      unsubSse = null;
      if (resyncTimer !== null) clearTimeoutFn(resyncTimer);
      resyncTimer = null;
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = null;
    }

    function ensureSse() {
      if (!visible() || unsubSse || !api.subscribe) return;
      unsubSse = api.subscribe(onSseEvent, { EventSourceCtor, setTimeoutFn, clearTimeoutFn });
      // Some terminals change their screen without publishing a state event.
      heartbeat = setInterval(() => refresh(true), 15000);
      heartbeat.unref?.();
    }

    function setActive(value) {
      active = value;
      if (!visible()) { disconnect(); return; }
      return refresh();
    }

    async function loadMessages() {
      const id = state.selectedId;
      const sel = selectedSession();
      if (!id || sel?.caps?.read === false || state.nodes.some(n => n.name === sel?.node && n.ok === false)) return;
      const messages = asArr(await api.messages(id), 'messages');
      if (id !== state.selectedId) return;
      state.messages = messages;
      state.messagesFor = id;
      // An agent rewrites the path of a picture, so then only the time can match.
      const p = state.pending;
      if (p?.id === id && messages.some(m => m.role === 'screen' || (m.role === 'user' && (p.pictures || (m.text || '').trim() === p.text) && !(m.ts < p.ts - (p.pictures ? 0 : 5000))))) state.pending = null;
    }

    async function loadPanel(kind) {
      const rev = ++detailRevision;
      const id = state.selectedId;
      const node = selectedSession()?.node;
      try {
        let res;
        if (kind === 'diff' && id) res = await api.diff({ session: id, source: state.diffSource, node });
        else if (kind === 'docs') res = await api.docs({ ...(id ? { session: id } : {}), ...(node ? { node } : {}) });
        else if (kind === 'preview') res = await api.browserPreview(node);
        if (rev !== detailRevision) return;
        if (kind === 'docs') state.docsList = Array.isArray(res) ? res : (res?.docs || res?.files || []);
        else state[kind] = res || null;
        state.panelError = '';
      } catch (err) {
        if (rev === detailRevision) state.panelError = errCode(err);
      }
    }

    async function loadHome() {
      const want = state.project;
      try {
        const home = await api.projectHome(want.key, want.node);
        if (state.project === want) { state.home = home; state.panelError = ''; }
      } catch (err) { if (state.project === want) state.panelError = errCode(err); }
    }

    async function loadScreen() {
      const s = selectedSession();
      if (!view.hasScreen(s) || !api.screen) return;
      const screen = await api.screen(s.id);
      if (s.id === state.selectedId) state.screen = { id: s.id, ...screen };
    }

    function newSession(root, node) {
      const open = state.project && state.projects.find(p => p.key === state.project.key && p.node === state.project.node);
      if (!root && open) return panel?.launch(open.root, { node: open.node });
      return panel?.launch(root || selectedSession()?.root || selectedSession()?.cwd, { node: node || undefined });
    }

    // `fresh` also reads the notes and conversations on disk again.
    async function loadProjects(fresh) {
      const owner = state.me;
      const r = await api.projects('all', fresh);
      if (state.me !== owner) return;
      state.projects = asArr(r, 'projects');
      state.order = view.keepOrder(namesLoaded ? state.order : { rows: state.order?.rows }, state);
      namesLoaded = true;
      paint();
    }

    async function openProject(key, node) {
      state.project = { key, node };
      state.home = null;
      state.panelError = '';
      state.panel = null;
      state.activeDoc = null;
      state.paletteOpen = false;
      state.tab = 'projects';
      state.reading = true;
      paint();
      await loadHome();
      paint();
    }

    // Leaves the project page. Its document must not stay open beside a session.
    function closeProject() {
      if (!state.project) return;
      Object.assign(state, { project: null, panel: null, activeDoc: null, panelError: '' });
    }

    // Snoozed and done sessions, and the way back. The next session that waits opens by itself.
    async function putAway(s, kind, until) {
      const before = s.later;
      s.later = kind === 'none' ? undefined : { kind, until };
      try { await api.later(s.id, kind, until); } catch (err) { s.later = before; throw err; }
    }
    async function sendAway(s, kind, until) {
      markSeen([s.id]);
      const saved = putAway(s, kind, until);
      if (s.id === state.selectedId) {
        const rows = allowedSessions();
        const next = view.needsYou(rows)[0] || view.yourTurn(rows, state.seen, Date.now())[0] || rows.find(r => !view.putAway(r));
        state.reading = false;
        if (next && state.tab !== 'projects') select(next.id);
      }
      paint();
      await saved;
      return detail();
    }

    async function detail() {
      paint();
      if (state.project) { if (state.tab === 'projects') await loadHome(); return paint(); }
      const chat = !WIDE_TABS.has(state.tab);
      const panelKind = chat ? (state.wide && state.panel) : ['diff', 'docs', 'preview'].includes(state.tab) && state.tab;
      await Promise.all([
        chat && loadMessages().catch(err => { state.error = errCode(err); }),
        chat && loadScreen().catch(() => { state.screen = null; }),
        panelKind && loadPanel(panelKind),
        state.tab === 'projects' && loadProjects(true).catch(err => { state.error = errCode(err); }),
      ]);
      paint();
    }

    function allowedSessions() {
      if (state.focus) return workflow.inFocus(state.sessions, state.focus, view.matchProject);
      return state.sessions.filter(s => state.nodeFilter === 'all' || s.node === state.nodeFilter);
    }

    function chooseSession() {
      const rows = allowedSessions();
      if (awaiting && rows.some(s => s.id === awaiting)) { select(awaiting); awaiting = null; }
      // A terminal becomes an agent's own row once the agent is recognised.
      if (state.selectedId && !rows.some(s => s.id === state.selectedId)) {
        const twin = rows.find(s => s.adapter !== 'hc' && state.selectedId === `${s.node}~hc~${view.terminalOf(s)}`);
        if (twin) {
          const draft = sendInputEl.value;
          select(twin.id);
          sendInputEl.value = draft;
        }
      }
      if (!rows.some(s => s.id === state.selectedId)) select((view.needsYou(rows)[0] || rows.find(s => !view.putAway(s)) || rows[0])?.id || null);
    }

    async function sync(force) {
      try {
        if (!state.me) state.me = await api.me();
        if (!visible()) return;
        ensureSse();
        const res = await api.sessions('all');
        const before = selectedSession();
        if (!visible()) return;
        state.sessions = asArr(res, 'sessions');
        state.nodes = res.nodes || [];
        state.loaded = true;
        if (state.nodeFilter !== 'all' && !state.nodes.some(n => n.name === state.nodeFilter)) state.nodeFilter = 'all';
        state.order = view.keepOrder(state.order, state);
        // What you read or answer stays listed. Who works or stopped follows the agents.
        if (state.only) setOnly(state.only.kind, ['needs', 'turn'].includes(state.only.kind) ? state.only.ids : state.only.ids.filter(id => id === state.selectedId));
        chooseSession();
        state.error = '';
        const sel = selectedSession();
        const changed = before?.id !== sel?.id || before?.updatedAt !== sel?.updatedAt || before?.state !== sel?.state;
        const chat = !WIDE_TABS.has(state.tab);
        if (state.project) paint();
        else if (chat && (changed || force && (sel?.adapter === 'hc' || sel?.state === 'working' || view.hasScreen(sel) || !before))) {
          void detail();
        } else paint();
        // Quota tools and projects are independent of the interactive path.
        if (Date.now() - lastExtras >= 60000) {
          lastExtras = Date.now();
          const owner = state.me;
          loadProjects().catch(() => { lastExtras = 0; });
          api.telemetry?.('all').then(r => {
            if (state.me !== owner) return;
            state.telemetry = r?.telemetry ?? r;
            paint();
          }).catch(() => {});
        }
      } catch (err) {
        if (err?.code === 'unauthorized') {
          disconnect();
          panel?.close();
          state.focus = null;
          drafts.clear();
          pictures.clear();
          sendInputEl.value = '';
          lastExtras = 0;
          detailRevision++;
          Object.assign(state, { tab: 'pair', me: null, sessions: [], nodes: [], projects: [], telemetry: null, selectedId: null, messages: [], paletteOpen: false, searchResults: null, error: '' });
        } else state.error = errCode(err);
        paint();
      }
    }

    function refresh(force = true) {
      if (!visible()) return Promise.resolve();
      if (syncing) { queued = true; return syncing; }
      syncing = sync(force).finally(() => {
        syncing = null;
        if (queued) { queued = false; return refresh(false); }
      });
      return syncing;
    }

    // `listed` rows stay in the list, whatever their state is now.
    function setOnly(kind, listed = []) {
      state.only = kind ? { kind, ids: [...new Set([...listed, ...view.onlyIds(state, kind)])] } : null;
    }

    function nextNeed() {
      const rows = view.needsYou(allowedSessions());
      if (!rows.length) return;
      const index = rows.findIndex(s => s.id === state.selectedId);
      openSession(rows[(index + 1) % rows.length].id);
      mainEl.querySelector?.('.s-row.selected')?.scrollIntoView({ block: 'nearest' });
    }

    function openSession(id) {
      if (!allowedSessions().some(s => s.id === id)) { state.nodeFilter = 'all'; state.focus = null; }
      if (state.only && !state.only.ids.includes(id)) state.only = null;
      select(id);
      closeProject();
      state.paletteOpen = false;
      state.reading = true;
      state.tab = 'sessions';
      state.error = '';
      return detail();
    }

    async function onStarted(id) {
      awaiting = id;
      closeProject();
      state.tab = 'sessions';
      state.reading = true;
      state.focus = null;
      state.nodeFilter = 'all';
      await refresh();
    }

    // One of the main pages: sessions or projects.
    function show(tab) {
      closeProject();
      Object.assign(state, { tab, reading: false, error: '', panelError: '' });
      return detail();
    }

    async function runGuarded(fn) {
      try { await fn(); } catch (err) { state.error = errCode(err); paint(); }
    }

    function handleClick(ev) {
      if (ev.target === paletteEl && state.paletteOpen) { state.paletteOpen = false; paint(); return; }
      const el = findActionEl(ev.target);
      if (!el) return;
      const action = getAttr(el, 'data-action');
      if (el.nodeName === 'A') ev.preventDefault();
      const id = getAttr(el, 'data-id') || '';
      const val = getAttr(el, 'data-val') || '';
      const sel = selectedSession();
      const node = sel && sel.node;

      return runGuarded(async () => {
        if (['briefing', 'new-session', 'connect'].includes(action)) { state.paletteOpen = false; paintPalette(); }
        if (action === 'briefing') return panel?.briefing();
        if (action === 'connect') return panel?.connect();
        if (action === 'new-session') return newSession(id, getAttr(el, 'data-node'));
        if (action === 'start-next') return panel?.launch(state.home.project.root, { node: state.home.project.node, text: state.home.next.text });
        if (action === 'copy-code') return copy(el, el.parentElement.querySelector('code').textContent);
        if (action === 'copy-msg') {
          const m = state.messages.find(x => String(x.ts) === id && (x.role || '') === val);
          return m && copy(el, m.text || m.content || '');
        }
        if (action === 'open-project') return openProject(id, getAttr(el, 'data-node'));
        if (action === 'pin' || action === 'archive') {
          const { key, node: owner } = state.project;
          const p = state.projects.find(x => x.key === key && x.node === owner);
          if (!p) return;
          if (action === 'pin') p.pinned = (await api.pinProject(key, owner, !p.pinned)).pinned;
          else p.archived = (await api.archiveProject(key, owner, !p.archived)).archived;
          return paint();
        }
        if (action === 'settings') return panel?.settings();
        if (['done', 'snooze', 'wake'].includes(action)) {
          const s = state.sessions.find(x => x.id === id);
          if (!s) return;
          if (action === 'snooze') return panel?.snooze(s, until => runGuarded(() => sendAway(s, 'snooze', until)));
          if (action === 'done') return sendAway(s, 'done');
          await putAway(s, 'none');
          return paint();
        }
        if (action === 'sub') {
          state.tab = { chat: 'sessions', project: 'projects' }[val] || val;
          state.activeDoc = null;
          state.panelError = '';
          return detail();
        }
        if (action === 'only') { setOnly(state.only?.kind === val ? null : val); return paint(); }
        if (action === 'sort') { state.order = view.keepOrder(null, state); return paint(); }
        if (action === 'fold') {
          state.folded = state.folded.includes(id) ? state.folded.filter(x => x !== id) : [...state.folded, id].slice(-200);
          try { windowObj.localStorage.setItem('cs-folded', JSON.stringify(state.folded)); } catch { /* storage is optional */ }
          return paint();
        }
        if (action === 'open-group') { closeProject(); state.projectQuery = id; return show('projects'); }
        if (action === 'group' || action === 'group-project') {
          const s = action === 'group' && state.sessions.find(x => x.id === id);
          const p = action === 'group-project' && state.projects.find(x => x.key === state.project?.key && x.node === state.project.node);
          if (!s && !p) return;
          const now = s ? view.projectOf(s, state.projects).name : p.group || p.name;
          const names = [...new Set([...state.projects.filter(x => !x.archived).map(x => x.group || x.name), ...state.sessions.map(x => x.group).filter(Boolean)])]
            .filter(n => n !== now).sort((a, b) => a.localeCompare(b));
          return panel?.group({
            title: s ? 'Move to a project' : 'Combine projects', current: (s || p).group, names,
            text: s ? `“${s.title || 'This session'}” is in ${now}. Files on disk do not move.` : `Show ${p.name} together with another project, under one name. Files on disk do not move.`,
          }, name => runGuarded(async () => {
            await api.group(s ? { session: s.id } : { project: { key: p.key, node: p.node } }, name);
            const live = s ? state.sessions.find(x => x.id === s.id) : state.projects.find(x => x.key === p.key && x.node === p.node); // the list can be new
            if (live) live.group = name || undefined;
            state.order = view.keepOrder(state.order, state);
            paint();
          }));
        }
        if (action === 'continue' && sel) {
          const result = await api.resumeSession({ sessionId: sel.id.split('~').slice(2).join('~'), vendor: sel.vendor, cwd: sel.cwd });
          if (!result.id) throw new Error('no_terminal');
          return onStarted(result.id);
        }
        if (action === 'seen-all') { markSeen(view.yourTurn(state.sessions, state.seen, Date.now()).map(s => s.id)); return paint(); }
        if (action === 'key') {
          if (state.pressing || state.screen?.id !== id) return;
          state.pressing = true;
          paint();
          try {
            await api.pressKey(id, val, state.screen.mark);
            await new Promise(r => setTimeoutFn(r, 500));
          } finally {
            state.pressing = false;
            await loadScreen().catch(() => {});
            paint();
          }
          return refresh();
        }
        if (action === 'back') { if (state.selectedId && !state.project) markSeen([state.selectedId]); closeProject(); state.reading = false; return detail(); }
        if (action === 'panel' || action === 'panel-tab') {
          state.panel = action === 'panel' && state.panel === val ? null : val;
          state.panelError = '';
          return detail();
        }
        if (action === 'move') return panel?.move(sel);
        if (action === 'open-terminal') return onResume?.(`${node}~hc~${id}`);
        if (action === 'fork-session' && sel) {
          const result = await api.resumeSession({ sessionId: sel.id.split('~').slice(2).join('~'), vendor: sel.vendor, cwd: sel.cwd, fork: true });
          if (!result.id) throw new Error('no_terminal');
          return onStarted(result.id);
        }
        if (action === 'handoff' && sel) return panel?.handoff(sel);
        if (action === 'focus') {
          state.paletteOpen = false;
          state.focus = state.focus ? null : workflow.projectFocus(sel, state.projects, view);
          state.nodeFilter = 'all';
          closeProject();
          state.tab = 'sessions';
          chooseSession();
          paint();
        } else if (action === 'next-need') nextNeed();
        else if (action === 'tab' && val === 'needs' && view.needsYou(allowedSessions()).length) {
          select(view.needsYou(allowedSessions())[0].id);
          state.reading = true;
          state.tab = 'needs';
          await detail();
        }
        else if (action === 'tab') await show(val || 'needs');
        else if (action === 'filter-node') { state.focus = null; state.nodeFilter = val || 'all'; chooseSession(); await detail(); }
        else if (action === 'open' || action === 'select-session') { await openSession(id); }
        else if (action === 'approve' || action === 'deny') { await api.approve(id, val, action === 'approve' ? 'allow' : 'deny'); await refresh(); }
        else if (action === 'away' || action === 'toggle-away') {
          const nodeObj = state.nodes.find((n) => n && n.name === id);
          const nextOn = val === 'on' ? true : (val === 'off' ? false : !(nodeObj && nodeObj.away));
          await api.setAway(nextOn, id || undefined);
          await refresh();
        } else if (action === 'diff-source') { state.diffSource = val || 'last-turn'; state.diff = null; await detail(); }
        else if (action === 'quote-diff') {
          const fp = val || id || (state.diff && state.diff.files && state.diff.files[0] && state.diff.files[0].path) || 'diff';
          insertIntoComposer('Regarding ' + fp + ': ');
        } else if (action === 'open-doc') {
          if (!id && state.project) { state.panel = null; return paint(); }
          if (!id) state.activeDoc = null;
          else if (!await loadActiveDoc(id, getAttr(el, 'data-node') || node, el.closest?.('[data-doc]')?.dataset.doc)) return;
          if (state.wide && (state.project || selectedSession())) {
            state.panel = 'docs';
            if (!state.project) state.tab = 'sessions';
          } else { state.tab = 'docs'; state.reading = true; }
          state.paletteOpen = false;
          if (!id && !state.docsList.length) return detail();
          paint();
        } else if (action === 'open-port') {
          if (windowObj && windowObj.stunterm && typeof windowObj.stunterm.openBrowser === 'function') {
            windowObj.stunterm.openBrowser('http://127.0.0.1:' + (val || id));
          } else {
            state.tab = 'preview'; state.reading = true; state.preview = await api.browserPreview(node); paint();
          }
        } else if (action === 'preview-refresh') { state.preview = await api.browserPreview(node); paint(); }
        else if (action === 'palette-open' || action === 'palette-close') { state.paletteOpen = action === 'palette-open'; paintPalette(); }
        else if (action === 'resume-session') {
          const cwd = getAttr(el, 'data-cwd');
          const host = getAttr(el, 'data-node');
          state.paletteOpen = false;
          paintPalette();
          if (state.me?.role === 'device' && host) throw new Error('Resume from the desktop on ' + host);
          if (host && host !== state.me?.node) throw new Error('Resume on ' + host);
          if (cwd === '' && host) throw new Error('Missing project folder for this conversation');
          const result = await api.resumeSession({ sessionId: id, vendor: val, ...(cwd ? { cwd } : {}) });
          if (result.launched === false) throw new Error('Connect herdr-core to resume this session');
          if (result.id && onResume) onResume(result.id);
          await refresh();
        }
      });
    }

    function readFormField(form, name) {
      if (form.elements && form.elements[name]) return form.elements[name].value || '';
      const q = form.querySelector ? form.querySelector(`[name="${name}"]`) : null;
      return q ? q.value || '' : '';
    }

    function handleSubmit(ev) {
      const el = findActionEl(ev.target);
      if (!el) return;
      const action = getAttr(el, 'data-action');
      if (ev.preventDefault) ev.preventDefault();
      return runGuarded(async () => {
        if (action === 'send') {
          const text = String(sendInputEl.value || '');
          const id = state.selectedId;
          const added = pictures.of(id);
          if ((!text && !added.length) || !id) return;
          if (sending.has(id)) return;
          sending.add(id);
          state.pending = { id, text: text.trim(), pictures: added.length, ts: Date.now() };
          paint();
          try {
            for (const p of added) p.path ??= (await api.addPicture(id, p.url.slice(p.url.indexOf(',') + 1))).path;
            await api.send(id, added.length ? [text.trim(), ...added.map(p => p.path)].filter(Boolean).join('\n') : text);
            if (added.length) pictures.remove(id, added);
          } catch (err) { state.pending = null; throw err; }
          finally { sending.delete(id); }
          if (drafts.get(id) === text) drafts.delete(id);
          if (state.selectedId === id) {
            if (sendInputEl.value === text) sendInputEl.value = '';
            await detail();
          }
          await refresh(false);
        } else if (action === 'pair') {
          await api.claim(readFormField(el, 'code'), readFormField(el, 'name'));
          state.tab = 'needs';
          state.pairCode = '';
          windowObj.history?.replaceState(null, '', '/');
          await refresh();
        }
      });
    }

    function handleInput(ev) {
      const el = findActionEl(ev.target);
      if (getAttr(el, 'data-action') === 'project-find') { state.projectQuery = String(el.value || ''); return paint(); }
      if (getAttr(el, 'data-action') !== 'palette-search') return;
      cancelSearch();
      const revision = searchRevision;
      state.searchQuery = String(el.value || '');
      state.searchResults = null;
      paintPalette();
      const q = state.searchQuery.trim();
      if (!q) return;
      return new Promise(resolve => {
        const id = setTimeoutFn(async () => {
          searchTimer = null;
          try {
            const result = await api.search(q, 'all');
            if (revision === searchRevision) state.searchResults = result;
          } catch (err) {
            if (revision === searchRevision) { state.error = errCode(err); paint(); }
          }
          paintPalette();
          resolve();
        }, 160);
        searchTimer = { id, resolve };
      });
    }

    function handleKeydown(ev) {
      if (panel?.open || !visible() || state.tab === 'pair') return;
      const k = String((ev && ev.key) || '').toLowerCase();
      if (state.paletteOpen && k === 'enter' && ev.target?.name === 'q') {
        ev.preventDefault();
        paletteEl.querySelector?.('.palette-results button')?.click();
      } else if (state.paletteOpen && (k === 'arrowdown' || k === 'arrowup')) {
        ev.preventDefault();
        const stops = [...paletteEl.querySelectorAll('input, .palette-results button')];
        const at = stops.indexOf(document.activeElement) + (k === 'arrowdown' ? 1 : -1);
        stops[(at + stops.length) % stops.length]?.focus();
      } else if (k === 'enter' && ev.target === sendInputEl && !ev.shiftKey && !ev.isComposing &&
          !windowObj.matchMedia?.('(pointer: coarse)').matches) {
        ev.preventDefault();
        sendFormEl.requestSubmit();
      } else if ((ev.metaKey || ev.ctrlKey) && !ev.shiftKey && k === 'n' && view.canStart(state.me)) {
        ev.preventDefault();
        newSession();
      } else if ((ev.metaKey || ev.ctrlKey) && ev.shiftKey && k === 'u') {
        ev.preventDefault();
        nextNeed();
      } else if ((ev.metaKey && k === 'k') || (ev.ctrlKey && k === 'k')) {
        if (ev.preventDefault) ev.preventDefault();
        state.paletteOpen = !state.paletteOpen;
        paint();
      } else if (k === 'escape' && state.paletteOpen) {
        state.paletteOpen = false;
        paint();
      }
    }

    const appListeners = [['click', handleClick], ['submit', handleSubmit], ['input', handleInput]];
    function bindListeners(on) {
      const m = on ? 'addEventListener' : 'removeEventListener';
      if (appEl && appEl[m]) appListeners.forEach(([t, fn]) => appEl[m](t, fn));
      if (document && document[m]) document[m]('keydown', handleKeydown);
    }
    const onVisibility = () => setActive(active);
    document.addEventListener('visibilitychange', onVisibility);
    const onWidth = () => { state.wide = wideScreen.matches; if (state.wide && ['diff', 'docs', 'preview'].includes(state.tab)) state.tab = state.project ? 'projects' : 'sessions'; detail(); };
    wideScreen?.addEventListener('change', onWidth);
    bindListeners(true);
    const grip = byId('cs-grip');
    if (grip) windowObj.CSSide.attachGrip(grip, { document, storage: windowObj.localStorage });
    if (windowObj && windowObj.stunterm && typeof windowObj.stunterm.onElementPicked === 'function') {
      windowObj.stunterm.onElementPicked((summary) => insertIntoComposer(summary));
    }

    function destroy() {
      panel?.destroy();
      destroyed = true;
      disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      wideScreen?.removeEventListener('change', onWidth);
      bindListeners(false);
    }

    return { refresh, setActive, show, getState: () => state, insertIntoComposer, destroy };
  }

  if (typeof module === 'object') {
    module.exports = { start };
  } else {
    window.CSApp = { start };
    if (!window.CS_BOOT_MANUAL) {
      document.addEventListener('DOMContentLoaded', () => {
        const app = start({
          document,
          windowObj: window,
          api: window.CSApi.createApi({ fetchFn: window.fetch.bind(window) }),
          view: window.CSView,
          EventSourceCtor: window.EventSource,
        });
        app.refresh();
      });
    }
  }
})();
