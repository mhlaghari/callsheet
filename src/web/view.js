(function () {
  'use strict';

  const mdLib = typeof require === 'function' ? require('./markdown-view.js') : (typeof window !== 'undefined' ? window.CSMarkdown : null);

  function esc(s) {
    if (s == null) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Snoozed or done. One that came back from a snooze is `back`, and listed again.
  const putAway = (s) => Boolean(s.later && s.later.kind !== 'back');

  function needsYou(sessions) {
    return (Array.isArray(sessions) ? sessions : [])
      .filter((s) => s && s.state === 'needs_you' && !putAway(s))
      .slice()
      .sort((a, b) => {
        const sa = Number.isFinite(a.needs && a.needs.since) ? a.needs.since : (Number(a.updatedAt) || 0);
        const sb = Number.isFinite(b.needs && b.needs.since) ? b.needs.since : (Number(b.updatedAt) || 0);
        return sa !== sb ? sa - sb : String(a.id || '').localeCompare(String(b.id || ''));
      });
  }

  function ready(sessions) {
    return (Array.isArray(sessions) ? sessions : []).filter((s) => s && s.state === 'idle' && Boolean(s.caps && s.caps.send));
  }

  function normPath(p) {
    const s = String(p || '').replace(/\\/g, '/').toLowerCase();
    return s === '/' || /^[a-z]:\/$/.test(s) ? s : s.replace(/\/+$/, '');
  }

  function matchProject(session, projects) {
    if (!session || !session.cwd || !Array.isArray(projects)) return null;
    const cwdNorm = normPath(session.cwd);
    if (!cwdNorm) return null;
    let best = null;
    let bestLen = -1;
    for (const p of projects) {
      if (!p || p.node !== session.node || !p.root) continue;
      const rootNorm = normPath(p.root);
      if (!rootNorm) continue;
      const exact = cwdNorm === rootNorm;
      const prefix = cwdNorm.startsWith(rootNorm) && (rootNorm.endsWith('/') || cwdNorm[rootNorm.length] === '/');
      if ((exact || prefix) && rootNorm.length > bestLen) {
        best = p;
        bestLen = rootNorm.length;
      }
    }
    return best;
  }

  function mergeProjects(projects) {
    const groups = new Map();
    for (const p of Array.isArray(projects) ? projects : []) {
      if (!p) continue;
      const key = p.key ? String(p.key) : String(p.name || '').toLowerCase();
      const mapKey = key.toLowerCase();
      if (!mapKey) continue;
      let g = groups.get(mapKey);
      if (!g) {
        g = { key: p.key || mapKey, name: p.name || String(p.key || mapKey), places: [] };
        groups.set(mapKey, g);
      }
      const node = String(p.node || '');
      const root = String(p.root || '');
      if (!g.places.some((pl) => pl.node === node && pl.root === root)) g.places.push({ node, root });
    }
    return Array.from(groups.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  function actionsFor(session, nodes = []) {
    if (!session) return { reply: false, approve: false, reason: 'No session selected' };
    const nodeObj = (Array.isArray(nodes) ? nodes : []).find((n) => n && n.name === session.node);
    const nodeOffline = Boolean(nodeObj && nodeObj.ok === false);
    const reply = Boolean(session.caps && session.caps.send) && !nodeOffline;
    const isPerm = session.state === 'needs_you' && session.needs && session.needs.kind === 'permission';
    const approve = Boolean(isPerm && session.caps && session.caps.approve && session.needs.requestId) && !nodeOffline;
    let reason = '';
    if (nodeOffline) reason = `${session.node} is offline`;
    else if (session.state === 'stopped') reason = 'This agent has stopped. You can still read it.';
    else if (isPerm && !approve) reason = nodeObj && nodeObj.away ? 'Approve it in the terminal.' : 'Away is off: approve at the machine';
    else if (session.carrier?.kind === 'chatgpt') reason = 'This thread is open in the ChatGPT app. Reply there, or continue it here in a copy.';
    else if (!(session.caps && session.caps.send)) reason = 'This session runs in its own terminal, so it is read-only here.';
    return { reply, approve, reason };
  }

  function selectedOf(state) {
    const list = Array.isArray(state && state.sessions) ? state.sessions : [];
    return list.find((s) => s && s.id === state.selectedId) || null;
  }

  function composerModel(state) {
    const st = state || {};
    const sel = selectedOf(st);
    const visible = st.tab !== 'pair' && st.tab !== 'projects' && !st.project && Boolean(sel);
    if (!visible) return { visible: false, canSend: false, placeholder: 'Reply to agent...', readOnlyReason: '', fork: false };
    const acts = actionsFor(sel, st.nodes);
    return {
      visible: true,
      canSend: acts.reply,
      placeholder: `Reply to ${VENDORS[vendorKey(sel.vendor)] || 'the agent'}…`,
      readOnlyReason: acts.reply ? '' : hasScreen(sel) ? 'Choose an answer above.' : acts.reason,
      fork: canFork(sel, st.me),
    };
  }

  function formatAge(ts, fallback, nowMs) {
    if (ts == null) return fallback ? String(fallback) : '';
    const ms = typeof ts === 'number' ? ts : Date.parse(String(ts));
    if (!Number.isFinite(ms)) return fallback ? String(fallback) : '';
    const diff = Math.max(0, (Number.isFinite(nowMs) ? nowMs : Date.now()) - ms);
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'now';
    if (mins < 60) return `${mins}m`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h`;
    return `${Math.floor(hrs / 24)}d`;
  }

  const ago = (ts, now) => { const age = formatAge(ts, '', now); return age === 'now' ? 'just now' : age && `${age} ago`; };

  const VENDORS = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity', opencode: 'OpenCode', llh: 'LLH' };

  const ERRORS = {
    internal: 'Something went wrong on the host. Try again.',
    unavailable: 'Your computer did not answer. Check that it is awake and Callsheet runs.',
    not_a_repo: 'This folder is not a git repository.',
    folder_missing: 'This folder does not exist on the host.',
    no_terminal: 'herdr-core is not connected, so no terminal can be opened.',
    not_connected: 'herdr-core is not connected.',
    branch_exists: 'That branch already exists. Choose another name.',
    bad_branch: 'That is not a valid branch name.',
    worktree_failed: 'Git could not create the worktree.',
    dialog_open: 'Not sent. That terminal has an unfinished draft or an open question.',
    agent_left: 'Not sent. The agent is no longer running in that terminal.',
    carrier_failed: 'Not sent. The terminal app did not accept the message.',
    screen_changed: 'Not pressed. The terminal changed, so look at it again.',
    unknown_folder: 'Not started. Open this project on the computer once, then you can start agents in it from here.',
    no_tailscale: 'Tailscale is not installed on this computer. Install it and sign in, then try again.',
    tailscale_off: 'Tailscale is not connected. Open Tailscale, sign in, then try again.',
    tailscale_failed: 'Tailscale refused the request. Check that HTTPS certificates are on for your tailnet.',
    port_in_use: 'Tailscale already uses this port for something else. Nothing was changed.',
    bad_url: 'Enter the https address that the other computer shows.',
    bad_code: 'That code is wrong or has expired. Get a new one.',
    peer_unreachable: 'The other computer did not answer. Check that Callsheet and Tailscale run there.',
    same_name: 'Both computers have the same name. Set another name in one of them.',
    tailscale_user_mismatch: 'The other computer accepts only its own Tailscale account.',
    not_idle: 'Not moved. The agent is busy, so wait until it is ready.',
    background_work: 'Not moved. This session has a command running in the background, and closing it would stop that command.',
    not_resumable: 'Not moved. Claude has no saved conversation for this folder.',
    already_here: 'This session already runs in herdr-core.',
    still_running: 'Not moved. Claude did not close within 10 seconds. Check its terminal.',
    move_unfinished: 'The session was closed but did not open here. Find it in Search and choose Resume.',
    stale: 'That request was already answered.',
    push_denied: 'Notifications are blocked for Callsheet. Allow them in the settings of your phone.',
    push_failed: 'The notification service did not accept this phone. Try again.',
    bad_subscription: 'This browser uses a notification service that Callsheet does not know.',
    bad_picture: 'That file is not a picture. Use PNG, JPEG, GIF or WebP.',
    too_large: 'That file is too large.',
    forbidden_path: 'Not opened. That file is outside this project.',
    copy_failed: 'Not copied. The browser did not allow it.',
    not_found: 'That is no longer available.',
    blocked_needs_approval: 'Answer the open request in the terminal first.',
  };
  const errorText = (code) => (Object.hasOwn(ERRORS, code) ? ERRORS[code] : String(code || ''));

  function vendorKey(v) {
    const k = String(v || '').toLowerCase();
    if (k.includes('codex')) return 'codex';
    if (k.includes('agy') || k.includes('anti')) return 'agy';
    if (k.includes('open')) return 'opencode';
    if (k.includes('llh') || k === 'pi') return 'llh';
    return k.includes('claude') ? 'claude' : 'other';
  }

  const vendorTag = (v) => `<span class="vendor-tag v-${vendorKey(v)}">${esc(VENDORS[vendorKey(v)] || v || 'agent')}</span>`;
  const remoteTag = (s) => (s.remote ? '<span class="badge" title="Remote Control: also open in Claude on the web and your phone">Remote</span>' : '');
  const baseName = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || '';

  // A worktree lives outside its project, so match on the main checkout.
  function projectOf(s, projects) {
    if (s.group) { // a person put it there: the folders of that project count, not its own
      const own = (projects || []).filter((x) => nameKey(x.group || x.name) === nameKey(s.group));
      const p = own.find((x) => x.node === s.node) || own[0];
      return { name: s.group, root: p?.root || '', key: p?.key, node: p?.node, pinned: own.some((x) => x.pinned) };
    }
    const p = matchProject({ ...s, cwd: s.root || s.cwd }, projects);
    return { name: p?.group || (p ? p.name : (baseName(s.root || s.cwd) || 'No folder')), root: p ? p.root : (s.root || s.cwd || ''), key: p?.key, node: p?.node, pinned: Boolean(p?.pinned) };
  }

  // The herdr terminal a session runs in, when there is one.
  function terminalOf(s) {
    if (!s) return '';
    if (s.adapter === 'hc') return String(s.id).split('~').slice(2).join('~');
    return s.carrier && s.carrier.kind === 'hc' ? s.carrier.id : '';
  }

  const ICONS = {
    agents: '<path d="M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z"/>',
    projects: '<rect x="3" y="4" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="4" width="7.5" height="7.5" rx="2"/><rect x="3" y="14" width="7.5" height="6" rx="2"/><rect x="13.5" y="14" width="7.5" height="6" rx="2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
    settings: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
    done: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    snooze: '<circle cx="12" cy="12.5" r="8"/><path d="M12 8v5l3 2"/>',
    folder: '<path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2zM12 10.5v5M9.5 13h5"/>',
    back: '<path d="M9 6L4 11l5 5M4 11h10a6 6 0 0 1 0 12"/>',
  };
  const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

  const canStart = (me) => me?.role === 'local' || me?.role === 'device';

  // Agents that finished while you were elsewhere. Opening one and leaving it marks it as seen.
  function yourTurn(sessions, seen, now) {
    if (!seen) return [];
    return (sessions || []).filter((s) => (s.later ? s.later.kind === 'back' && !['needs_you', 'working'].includes(s.state) : s.state === 'idle' && Number(s.updatedAt) > (seen[s.id] ?? now - 12 * 3600000)))
      .sort((a, b) => b.updatedAt - a.updatedAt || String(a.id).localeCompare(String(b.id)));
  }

  // Waiting in a terminal that this app can read and press keys in. An agent
  // that has not reported a state yet is often at a question of its own.
  const hasScreen = (s) => Boolean(s && !s.caps?.approve && (s.state === 'needs_you' ? s.adapter === 'hc' || ['hc', 'cmux', 'console'].includes(s.carrier?.kind)
    : s.state === 'unknown' && s.adapter === 'hc' && vendorKey(s.vendor) !== 'other'));

  // Claude and Codex can branch a saved conversation, which leaves the original untouched.
  function canFork(s, me) {
    if (s?.carrier?.kind === 'chatgpt') return Boolean(me && me.role === 'local' && me.node === s.node && s.cwd);
    return Boolean(s && me && me.role === 'local' && me.node === s.node && s.cwd && vendorKey(s.vendor) === 'claude' &&
      !(s.caps && s.caps.send) && (s.adapter === 'claude-agents' || s.adapter === 'hooks'));
  }

  // Claude or Codex in someone else's terminal can be closed there and resumed in herdr-core.
  function canMove(s, me) {
    return Boolean(s && me && me.role === 'local' && me.node === s.node && s.state === 'idle' && s.pid && !terminalOf(s) &&
      (vendorKey(s.vendor) === 'claude' ? ['claude-agents', 'hooks'].includes(s.adapter) : vendorKey(s.vendor) === 'codex' && s.adapter === 'cli'));
  }

  const canContinue = (s, me) => Boolean(s?.state === 'stopped' && me?.role === 'local' && me.node === s.node && ['claude', 'codex', 'opencode', 'agy'].includes(vendorKey(s.vendor)));

  function nodeBadge(node) {
    const n = String(node || '').toLowerCase();
    const cls = n === 'pc' ? 'badge-pc' : (n === 'mac' ? 'badge-mac' : '');
    return `<span class="badge ${cls}">${esc(node || 'local')}</span>`;
  }

  function machineNames(st) {
    return new Set([...(st.nodes || []).map((n) => n.name), ...(st.sessions || []).map((s) => s.node)].filter(Boolean));
  }

  const STATE_LABEL = { needs_you: 'Needs you', working: 'Working', idle: 'Idle', done: 'Idle', error: 'Failed', stopped: 'Stopped', unknown: 'No status' };
  const stateClass = (s) => ({ needs_you: 'st-needs', working: 'st-working', idle: 'st-idle', error: 'st-error', stopped: 'st-stopped' }[s.state] || 'st-other');

  function extractTelemetry(t) {
    if (!t || typeof t !== 'object') return { runs: 0, pass: 0, fail: 0, quotas: '', battery: false };
    if (typeof t.todayRuns === 'number') return { runs: t.todayRuns, pass: t.todayPass || 0, fail: t.todayFail || 0, quotas: t.quotasText || '', battery: Boolean(t.onBattery) };
    if (t.ledger) return { runs: t.ledger.todayRuns || 0, pass: t.ledger.todayPass || 0, fail: t.ledger.todayFail || 0, quotas: t.quotasText || '', battery: Boolean(t.onBattery) };
    let runs = 0, pass = 0, fail = 0, battery = false;
    const quotas = [];
    for (const v of Object.values(t)) {
      if (!v || typeof v !== 'object') continue;
      const l = v.ledger || v;
      runs += Number(l.todayRuns) || 0;
      pass += Number(l.todayPass) || 0;
      fail += Number(l.todayFail) || 0;
      if (v.quotasText) quotas.push(String(v.quotasText).trim());
      if (v.onBattery) battery = true;
    }
    return { runs, pass, fail, quotas: quotas.join(' | '), battery };
  }

  function compactQuotas(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    const lines = s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 1 && lines[0].length <= 48 && !/\bn\/a\b/i.test(lines[0])) return lines[0];
    const kept = lines
      .filter((l) => !/\bn\/a\b/i.test(l))
      .map((l) => l
        .replace(/\([^)]*\)/g, '')
        .replace(/(?:—| -- ).*$/, '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\bbalance\s+(\$[^\s]+)\s+USD\b/i, '$1'))
      .filter(Boolean)
      .slice(0, 3);
    if (!kept.length) return '';
    const out = kept.join(' · ');
    return out.length > 48 ? `${out.slice(0, 45)}...` : out;
  }

  function formatMsgTs(ts) {
    if (ts == null || ts === '' || ts === 0) return '';
    const s = String(ts).trim();
    if (typeof ts === 'number' || /^\d{10,13}$/.test(s)) {
      const n = typeof ts === 'number' ? ts : Number(s);
      if (!Number.isFinite(n)) return String(ts);
      const ms = (s.length === 10 || (typeof ts === 'number' && n > 0 && n < 1e11)) ? n * 1000 : n;
      const d = new Date(ms);
      if (Number.isNaN(d.getTime())) return String(ts);
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
    return String(ts);
  }

  // Machine status. A top bar on the phone, the sidebar's footer on a wide screen.
  function renderTop(state) {
    const st = state || {};
    const nodes = Array.isArray(st.nodes) ? st.nodes : [];
    const tel = extractTelemetry(st.telemetry);
    const nodePills = nodes.map((n) => {
      const dot = n.ok === false ? 'offline' : 'online';
      return `<span class="node-pill"><span class="pulse-dot ${dot}"></span>${esc(n.name || '')}</span>` +
        `<button type="button" class="away-pill${n.away ? '' : ' away-off'}" data-action="toggle-away" data-id="${esc(n.name)}" data-val="${n.away ? 'off' : 'on'}" title="Away mode holds permission requests from ${esc(n.name)} so you can answer them here">Away ${n.away ? 'on' : 'off'}</button>`;
    }).join('');
    const banners = nodes.filter((n) => n && n.ok === false).map((n) => `<div class="badge badge-red">${esc(n.name)} is unreachable</div>`).join('');
    const errHtml = st.error ? `<div class="cs-toast" role="alert">${esc(errorText(st.error))}</div>` : '';
    const qCompact = compactQuotas(tel.quotas);
    const qText = qCompact ? `<span class="telemetry-pill" title="${esc(tel.quotas)}${tel.quotas.includes('CX*') ? ' · CL = Claude, CX* = Codex snapshot' : ''}">${esc(qCompact)}</span>` : '';
    return `<div class="cs-brand"><strong class="wordmark">CALLSHEET</strong>${nodePills ? `<div class="cs-nodes">${nodePills}</div>` : ''}${banners}${errHtml}</div>` +
      `<div class="telemetry-strip">${qText}<span class="telemetry-pill" title="Worker runs today">Runs: ${esc(tel.runs)}</span>` +
      `<span class="telemetry-pill">Pass ${esc(tel.pass)} / Fail ${esc(tel.fail)}</span>` +
      (tel.battery ? '<span class="telemetry-pill">Battery</span>' : '') + '</div>' +
      `<div class="top-actions"><button class="btn btn-sm" data-action="briefing">Briefing</button>` +
      (st.me?.role === 'local' ? '<button type="button" class="btn btn-sm" data-action="connect" title="Use Callsheet from your phone, or add another computer">Devices</button>' : '') +
      `<button type="button" class="btn btn-sm top-search" data-action="palette-open" title="Find sessions, projects and notes">Search</button></div>`;
  }

  function renderPorts(ports) {
    return (Array.isArray(ports) ? ports : []).map((p) => `<button type="button" class="port-pill" data-action="open-port" data-val="${esc(p)}" title="Open this dev server">:${esc(p)}</button>`).join('');
  }

  // The question as the terminal shows it, with its own choices as buttons.
  function renderScreen(s, st) {
    const text = st.screen?.id === s.id ? String(st.screen.text || '').replace(/\s+$/, '') : null;
    if (text === null) return '<pre class="perm-cmd">Reading the terminal…</pre>';
    const lines = text.split('\n').slice(-28);
    const choices = new Map();
    for (const line of lines) {
      const m = /^[^A-Za-z0-9]*([1-9])[.)]\s+(\S.*?)\s*$/.exec(line);
      if (m) choices.set(m[1], m[2].replace(/[│|]\s*$/, '').trim().slice(0, 80));
    }
    const key = (val, label, cls = '') => `<button type="button" class="btn ${cls}" data-action="key" data-id="${esc(s.id)}" data-val="${val}"${st.pressing ? ' disabled' : ''}>${esc(label)}</button>`;
    return `<pre class="perm-cmd perm-screen">${esc(lines.join('\n'))}</pre>` +
      (choices.size ? `<div class="perm-choices">${[...choices].map(([n, label]) => key(n, `${n}. ${label}`)).join('')}</div>` : '') +
      `<div class="perm-keys">${/\by\/n\b/i.test(lines.join(' ')) ? key('y', 'Yes', 'btn-sm') + key('n', 'No', 'btn-sm') : ''}` +
      `${key('up', '↑', 'btn-sm')}${key('down', '↓', 'btn-sm')}${key('space', 'Space', 'btn-sm')}${key('enter', 'Enter', 'btn-sm')}${key('esc', 'Esc', 'btn-sm')}</div>`;
  }

  function renderPermCard(s, acts, st) {
    const terminal = st.desktop && terminalOf(s)
      ? `<button type="button" class="btn btn-primary" data-action="open-terminal" data-id="${esc(terminalOf(s))}">Answer in terminal</button>` : '';
    if (hasScreen(s) && !acts.approve) {
      return `<section class="perm-card" data-key="need-${esc(s.id)}"><div class="perm-head"><span class="perm-title">${s.state === 'unknown' ? 'It may be waiting for you' : 'Waiting for your answer'}</span>${terminal}</div>${renderScreen(s, st)}</section>`;
    }
    if (!s || s.state !== 'needs_you' || !s.needs) return '';
    const permission = s.needs.kind === 'permission';
    const cmd = s.needs.fullCommand != null ? s.needs.fullCommand : (s.needs.summary || '');
    const note = s.needs.summary && s.needs.fullCommand != null && s.needs.summary !== cmd
      ? `<p class="perm-note">${esc(s.needs.summary)}</p>` : '';
    const timer = acts.approve
      ? `<span class="perm-timer">held${Number.isFinite(s.needs.holdLeft) ? ` · ${esc(s.needs.holdLeft)}s` : ''}</span>` : '';
    const controls = acts.approve
      ? `<button type="button" class="btn btn-deny" data-action="deny" data-id="${esc(s.id)}" data-val="${esc(s.needs.requestId)}">Deny</button><button type="button" class="btn btn-allow" data-action="approve" data-id="${esc(s.id)}" data-val="${esc(s.needs.requestId)}">Allow</button>`
      : `<span class="composer-ro">${esc(permission ? acts.reason : 'Waiting for your answer in its terminal.')}</span>${terminal}`;
    return `<section class="perm-card" data-key="need-${esc(s.id)}-${esc(s.needs.requestId || s.needs.since)}"><div class="perm-head"><span class="perm-title">${permission ? `Allow ${esc(s.needs.tool || 'tool')}?` : 'Waiting for you'}</span>${timer}</div>${note}<pre class="perm-cmd">${esc(cmd)}</pre><div class="perm-actions">${controls}</div></section>`;
  }

  function renderTools(tools, live) {
    const counts = new Map();
    for (const t of tools) counts.set(t.tool, (counts.get(t.tool) || 0) + 1);
    const names = [...counts].slice(0, 4).map(([n, c]) => esc(n) + (c > 1 ? ` ×${c}` : '')).join(', ') + (counts.size > 4 ? '…' : '');
    const failed = tools.filter((t) => t.status === 'error').length;
    const last = tools[tools.length - 1];
    const label = live ? `${esc(last.tool)} <span class="tools-names">${esc(last.text)}</span>`
      : `${tools.length} step${tools.length === 1 ? '' : 's'} <span class="tools-names">${names}</span>`;
    const rows = tools.map((t) => `<li class="tool tool-${esc(t.status || 'ok')}"><b>${esc(t.tool)}</b><span>${esc(t.text || '')}</span></li>`).join('');
    return `<details class="tools${live ? ' tools-live' : ''}" data-key="tools-${esc(tools[0].ts)}"><summary>${label}${failed ? `<span class="tools-failed">${failed} failed</span>` : ''}</summary><ul>${rows}</ul></details>`;
  }

  // A picture goes to the agent as the path of a file.
  const PICTURE_RE = /\S*[\\/]pictures[\\/]picture-[0-9a-f]{16}\.(?:png|jpg|gif|webp)/g;

  function renderMessages(st, sel) {
    const asking = hasScreen(sel);
    const list = (Array.isArray(st.messages) ? st.messages : []).filter((m) => !(asking && m.role === 'screen'));
    const working = sel.state === 'working';
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (m.role === 'tool') {
        const from = i;
        while (list[i + 1]?.role === 'tool') i++;
        out.push(renderTools(list.slice(from, i + 1), working && i === list.length - 1));
        continue;
      }
      const r = m.role === 'user' || m.role === 'screen' ? m.role : 'assistant';
      const text = m.text || m.content || '';
      const who = r === 'user' ? 'You' : (r === 'screen' ? 'Terminal' : (VENDORS[vendorKey(sel.vendor)] || 'Agent'));
      const body = r === 'assistant' && mdLib ? `<div class="msg-body md-doc">${mdLib.renderMarkdown(text)}</div>` : `<div class="msg-body">${esc(r === 'user' ? text.replace(PICTURE_RE, '[Picture]') : text)}</div>`;
      out.push(`<article class="msg msg-${r}" data-key="${r}-${esc(m.ts)}"><div class="msg-meta"><span>${esc(who)}</span><span>${esc(formatMsgTs(m.ts))}</span><button type="button" class="copy" data-action="copy-msg" data-id="${esc(m.ts)}" data-val="${esc(m.role || '')}">Copy</button></div>${body}</article>`);
    }
    if (st.pending && st.pending.id === sel.id) {
      out.push(`<article class="msg msg-user msg-pending"><div class="msg-meta"><span>You</span><span>Sending</span></div><div class="msg-body">${esc([st.pending.text, st.pending.pictures ? `${st.pending.pictures} picture${st.pending.pictures === 1 ? '' : 's'}` : ''].filter(Boolean).join('\n'))}</div></article>`);
    }
    if (!out.length && !asking) {
      out.push(`<div class="empty">${sel.caps && sel.caps.read === false ? 'This agent does not share its conversation.'
        : (st.messagesFor === sel.id ? 'No messages yet.' : 'Loading conversation…')}</div>`);
    }
    if (working) out.push('<div class="working"><span class="s-dot"></span>Working</div>');
    return `<div class="msg-list">${out.join('')}</div>`;
  }

  function renderSessionDetail(st) {
    const sel = selectedOf(st) || (st.nodeFilter && st.nodeFilter !== 'all' ? null : needsYou(st.sessions)[0] || st.sessions?.[0]);
    if (!sel) {
      const start = canStart(st.me) ? '<button type="button" class="btn btn-primary" data-action="new-session">New session</button>' : '';
      return `<section class="d-main"><div class="d-main-scroll"><div class="empty">${st.loaded === false ? 'Looking for your agents…' : `<p>No agents are running.</p>${start}`}</div></div></section>`;
    }
    const acts = actionsFor(sel, st.nodes);
    const proj = projectOf(sel, st.projects);
    const terminal = st.desktop && terminalOf(sel);
    const branch = sel.branch ? `<span class="branch" title="${sel.worktree ? 'Isolated worktree' : 'Branch'}">${esc(sel.branch)}${sel.worktree ? ' · worktree' : ''}</span>` : '';
    const views = st.wide
      ? [['diff', 'Changes'], ['docs', 'Docs']].map(([id, lbl]) => `<button type="button" class="btn btn-sm${st.panel === id ? ' active' : ''}" data-action="panel" data-val="${id}" aria-pressed="${st.panel === id}">${lbl}</button>`).join('') : '';
    const again = canContinue(sel, st.me) ? '<button type="button" class="btn btn-sm btn-primary" data-action="continue" title="Start the agent again with this conversation">Continue</button>' : '';
    const extras = renderPorts(sel.ports) +
      (terminal ? `<button type="button" class="btn btn-sm" data-action="open-terminal" data-id="${esc(terminal)}">Terminal</button>` : '') +
      (canMove(sel, st.me) ? '<button type="button" class="btn btn-sm" data-action="move" title="Run this session here instead of in its own terminal">Move to Callsheet</button>' : '') +
      (sel.cwd ? '<button type="button" class="btn btn-sm" data-action="handoff" title="Continue this task in another agent">Hand off</button>' : '');
    return `<section class="d-main" data-key="${esc(sel.id)}"><div class="d-main-head"><button type="button" class="btn btn-sm back" data-action="back" aria-label="All sessions">‹</button><div class="d-main-head-info">` +
      `<div class="d-main-title"><span class="s-dot ${stateClass(sel)}" title="${esc(STATE_LABEL[sel.state] || sel.state)}"></span><span class="d-name">${esc(sel.title || proj.name)}</span></div>` +
      `<div class="d-main-path" title="${esc(sel.cwd || '')}"><span>${esc(proj.name)}</span>${branch}${vendorTag(sel.vendor)}${remoteTag(sel)}${machineNames(st).size > 1 ? nodeBadge(sel.node) : ''}</div></div>` +
      `<div class="d-main-actions">${again}${renderAway(sel)}${st.wide ? extras + views : extras && `<details class="more"><summary aria-label="More">⋯</summary><div>${extras}</div></details>`}</div></div>` +
      (st.wide ? '' : renderSubnav('chat')) +
      `<div class="d-main-scroll">${renderMessages(st, sel)}${renderPermCard(sel, acts, st)}</div></section>`;
  }

  // Done and Snooze, or the way back.
  function renderAway(s) {
    const b = (action, name, label, tip) => `<button type="button" class="away-btn" data-action="${action}" data-id="${esc(s.id)}" title="${tip}" aria-label="${label}">${icon(name)}</button>`;
    if (putAway(s)) return b('wake', 'back', 'Bring back', 'Put this session back in the list');
    return b('group', 'folder', 'Move to a project', 'Move this session to another project') + (s.state === 'working' ? '' : b('done', 'done', 'Done', 'Done. It comes back when something new happens.')) +
      b('snooze', 'snooze', 'Snooze', 'Hide this session until later');
  }

  // On a phone, the parts of one session. On a wide screen they are beside the chat.
  function renderSubnav(on) {
    return `<nav class="segs subnav">${[['chat', 'Chat'], ['diff', 'Changes'], ['docs', 'Docs'], ['preview', 'Preview']]
      .map(([id, lbl]) => `<button type="button" class="seg${id === on ? ' active' : ''}" data-action="sub" data-val="${id}">${lbl}</button>`).join('')}</nav>`;
  }

  function renderSubHead(st) {
    if (st.wide) return '';
    const sel = selectedOf(st);
    const p = st.project && (st.projects || []).find((x) => x.key === st.project.key && x.node === st.project.node);
    return `<div class="sub-head"><div class="d-main-head"><button type="button" class="btn btn-sm back" data-action="sub" data-val="${p ? 'project' : 'chat'}" aria-label="Back">‹</button><div class="d-main-title"><span class="d-name">${esc(p ? p.name : sel?.title || 'Session')}</span></div></div>${p ? '' : renderSubnav(st.tab)}</div>`;
  }

  const OLD = 2 * 24 * 3600000; // a quiet session folds away after this

  const until = (ts, now) => {
    if (!ts) return 'until it asks';
    const d = new Date(ts);
    const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return ts - now < 20 * 3600000 ? `until ${time}` : `until ${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
  };

  const projectButton = (p, cls) => `<button type="button" class="${cls}" data-action="open-project" data-id="${esc(p.key)}" data-node="${esc(p.node)}" title="Open project page">${esc(p.name)}</button>`;

  const nameKey = (name) => String(name).toLowerCase();
  const isOld = (s, now) => putAway(s) || (s.state !== 'working' && s.state !== 'needs_you' && now - Math.max(Number(s.updatedAt) || 0, s.endedAt || 0) > OLD);
  const lastAt = (rows) => Math.max(0, ...rows.map((s) => Number(s.updatedAt) || 0));

  // One section for each project. A session has no other place in the list.
  function sections(st, sessions) {
    const groups = new Map();
    const at = (p) => {
      const key = nameKey(p.name);
      if (!groups.has(key)) groups.set(key, { name: p.name, places: [], rows: [], pinned: false });
      const g = groups.get(key);
      if (p.key && !g.places.some((x) => x.key === p.key && x.node === p.node)) g.places.push(p);
      g.pinned ||= Boolean(p.pinned);
      return g;
    };
    for (const p of st.focus ? [] : st.projects || []) {
      if (p.pinned && (!st.nodeFilter || st.nodeFilter === 'all' || st.nodeFilter === p.node)) at({ ...p, name: p.group || p.name });
    }
    for (const s of sessions) at(projectOf(s, st.projects)).rows.push(s);
    return [...groups.values()];
  }

  // The order is made once and then kept: reading, answering and finishing do
  // not move a row. New ones enter at the top. Quiet ones leave the order, so
  // they come back at the top too.
  function keepOrder(order, st) {
    const now = st.now ?? Date.now();
    const merge = (old, items) => {
      const drop = new Set(items.filter((i) => i.quiet).map((i) => i.id));
      const kept = (old || []).filter((id) => !drop.has(id));
      const have = new Set(kept);
      return [...items.filter((i) => !i.quiet && !have.has(i.id)).sort((a, b) => b.at - a.at || String(a.id).localeCompare(String(b.id))).map((i) => i.id), ...kept].slice(0, 600);
    };
    const all = st.sessions || [];
    return {
      projects: merge(order?.projects, sections({ ...st, focus: null, nodeFilter: 'all' }, all).map((g) => ({ id: nameKey(g.name), at: lastAt(g.rows), quiet: g.rows.every((s) => isOld(s, now)) }))),
      rows: merge(order?.rows, all.map((s) => ({ id: s.id, at: Number(s.updatedAt) || 0, quiet: isOld(s, now) }))),
    };
  }

  // What the person needs to know of a session, in one word and one mark.
  const MARKS = {
    needs: ['!', 'Needs you'], failed: ['!', 'Failed'], turn: ['', 'Your turn'], working: ['', 'Working'],
    idle: ['', 'Idle'], stopped: ['', 'Stopped'], none: ['?', 'No status'],
  };
  function kindOf(s, turn) {
    if (s.state === 'needs_you') return 'needs';
    if (s.state === 'error') return 'failed';
    if (s.state === 'working' || s.state === 'stopped') return s.state;
    if (turn?.has(s.id)) return 'turn';
    return s.state === 'unknown' && vendorKey(s.vendor) !== 'other' ? 'none' : 'idle';
  }
  const mark = (kind) => `<i class="mark m-${kind}" title="${MARKS[kind][1]}">${MARKS[kind][0]}</i>`;
  const turnSet = (st) => new Set(yourTurn(st.sessions, st.seen, st.now ?? Date.now()).map((s) => s.id));

  // The four questions above the list. A failure also needs the person.
  const ONLY = [['needs', 'Needs you'], ['turn', 'Your turn'], ['working', 'Working'], ['stopped', 'Stopped']];
  function onlyIds(st, kind) {
    const turn = turnSet(st);
    return (st.sessions || []).filter((s) => !putAway(s) && [kind, kind === 'needs' && 'failed'].includes(kindOf(s, turn))).map((s) => s.id);
  }

  function renderQueue(st) {
    const nf = st.nodeFilter || 'all';
    const raw = Array.isArray(st.sessions) ? st.sessions : [];
    const all = nf === 'all' ? raw : raw.filter((s) => s.node === nf);
    const names = machineNames(st);
    const pills = [['all', 'All'], ...[...names].map((name) => [name, name === 'pc' ? 'PC' : name === 'mac' ? 'Mac' : name])].map(([k, lbl]) => (
      `<button type="button" class="filter-pill${nf === k ? ' active' : ''}" data-action="filter-node" data-val="${esc(k)}">${esc(lbl)}</button>`
    )).join('');
    const local = canStart(st.me);
    const now = st.now ?? Date.now();
    const turn = turnSet(st);
    const only = st.only && new Set(st.only.ids);

    const row = (s, project) => {
      const kind = kindOf(s, turn);
      const sub = s.state === 'needs_you' && s.needs && (s.needs.summary || s.needs.fullCommand || s.needs.tool);
      const word = putAway(s) ? (s.later.kind === 'done' ? 'Done' : `Snoozed ${until(s.later.until, now)}`) : kind === 'idle' ? '' : MARKS[kind][1];
      return `<div class="s-item" data-key="${esc(s.id)}"><button type="button" class="s-row k-${kind}${s.id === st.selectedId ? ' selected' : ''}" data-action="select-session" data-id="${esc(s.id)}">` +
        `<span class="s-top">${mark(kind)}<span class="s-proj">${esc(s.title || project)}</span><span class="s-time">${esc(formatAge(s.updatedAt, s.elapsed, st.now))}</span></span>` +
        `<span class="s-mid">${word ? `<b>${esc(word)}</b>` : ''}${vendorTag(s.vendor)}${remoteTag(s)}${s.worktree ? `<span class="branch">${esc(s.branch)}</span>` : ''}${names.size > 1 ? nodeBadge(s.node) : ''}</span>` +
        (sub ? `<span class="s-sub">${esc(sub)}</span>` : '') + `</button><span class="s-acts">${renderAway(s)}</span></div>`;
    };
    // A closed list, for what does not need you now.
    const fold = (key, label, rows, body) => (rows.length ? `<details class="fold" data-key="${esc(key)}"><summary>${label} <small>${rows.length}</small></summary>${body}</details>` : '');
    const place = (list) => { const m = new Map((list || []).map((id, i) => [id, i])); return (id) => m.get(id) ?? m.size; };
    const rowAt = place(st.order?.rows);
    const groupAt = place(st.order?.projects);

    const groupHtml = (g) => {
      const key = nameKey(g.name);
      const closed = !only && (st.folded || []).includes(key);
      g.rows.sort((a, b) => rowAt(a.id) - rowAt(b.id) || b.updatedAt - a.updatedAt || String(a.id).localeCompare(String(b.id)));
      const home = g.places.find((p) => p.node === st.me?.node) || g.places[0];
      const start = local && home?.node === st.me?.node
        ? `<button type="button" class="group-add" data-action="new-session" data-id="${esc(home.root)}" title="New session in ${esc(home.name)}" aria-label="New session in ${esc(home.name)}">+</button>` : '';
      const old = only || isQuiet(g) ? [] : g.rows.filter((s) => isOld(s, now));
      const list = (rows) => rows.map((s) => row(s, g.name)).join('');
      const kinds = g.rows.filter((s) => !putAway(s)).map((s) => kindOf(s, turn));
      const counts = closed ? ['needs', 'failed', 'turn', 'working'].map((k) => { const n = kinds.filter((x) => x === k).length; return n ? `<span class="count" title="${n} ${MARKS[k][1]}">${mark(k)}${n}</span>` : ''; }).join('') || `<span class="count">${g.rows.length}</span>` : '';
      const title = !home ? `<span class="group-name">${esc(g.name)}</span>`
        : g.places.length > 1 ? `<button type="button" class="group-name" data-action="open-group" data-id="${esc(g.name)}" title="Open the ${g.places.length} folders of this project">${esc(g.name)}</button>` : projectButton({ ...home, name: g.name }, 'group-name');
      return `<section class="group" data-key="p-${esc(key)}"><div class="group-label">${only ? '' : `<button type="button" class="group-fold" data-action="fold" data-id="${esc(key)}" aria-expanded="${!closed}" aria-label="${closed ? 'Show' : 'Hide'} the sessions of ${esc(g.name)}">›</button>`}${title}${g.pinned ? '<span class="pinned" title="Pinned">●</span>' : ''}${counts}${start}</div>` +
        (closed ? '' : list(g.rows.filter((s) => !old.includes(s))) + fold(`old-${key}`, old.some(putAway) ? 'Older and done' : 'Older', old, list(old))) + '</section>';
    };
    const isQuiet = (g) => !only && !g.pinned && g.rows.every((s) => isOld(s, now));
    const sorted = sections(st, only ? all.filter((s) => only.has(s.id)) : all).filter((g) => !only || g.rows.length)
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || groupAt(nameKey(a.name)) - groupAt(nameKey(b.name)) || lastAt(b.rows) - lastAt(a.rows) || a.name.localeCompare(b.name));
    const quiet = sorted.filter(isQuiet);
    const tiles = ONLY.map(([kind, label]) => {
      const n = onlyIds({ ...st, sessions: all }, kind).length;
      const on = st.only?.kind === kind;
      return `<button type="button" class="tile${n ? '' : ' none'}" data-action="only" data-val="${kind}" aria-pressed="${on}" title="${on ? 'Show all sessions' : `Show only: ${label}`}"><span>${mark(kind)}${n}</span><small>${label}</small></button>`;
    }).join('');
    const nothing = only ? `<div class="empty">${{ needs: 'No agent needs you.', turn: 'You have read everything.', working: 'No agent is working.', stopped: 'No agent has stopped.' }[st.only.kind]}</div>` : '<div class="empty">No agents running.</div>';
    const listHead = only
      ? `<div class="list-head"><span>${ONLY.find(([k]) => k === st.only.kind)[1]}</span>${st.only.kind === 'turn' && sorted.length ? '<button type="button" class="next-need" data-action="seen-all">Mark all as read</button>' : ''}<button type="button" class="next-need" data-action="only" data-val="${st.only.kind}">Show all</button></div>`
      : sorted.length > 1 ? '<div class="list-head"><span>Projects</span><button type="button" class="next-need" data-action="sort" title="Put the projects and sessions with the latest news first">Newest first</button></div>' : '';

    return `<aside class="d-sidebar"><div class="d-side-head"><div class="side-title">` +
      (st.wide ? '<strong class="wordmark">CALLSHEET</strong>' : '') +
      (local ? `<button type="button" class="btn btn-primary new-session" data-action="new-session" title="${esc(st.mod || '⌘')}N">New session</button>` : '') + '</div>' +
      (st.wide ? `<button type="button" class="side-search" data-action="palette-open"><span>Search</span><kbd>${esc(st.shortcut || '⌘K')}</kbd></button>` +
        (st.desktop ? '' : '<button type="button" class="side-projects" data-action="tab" data-val="projects">Projects</button>') : '') +
      (st.focus ? `<button type="button" class="focus-exit" data-action="focus" title="Show all sessions">Only ${esc(st.focus.name)} <span>Show all</span></button>` : '') +
      `<div class="tiles" role="group" aria-label="Show only">${tiles}</div>` +
      `<div class="filter-pills" ${names.size < 2 ? 'hidden' : ''} role="group" aria-label="Filter by machine">${pills}</div></div>` +
      `<div class="d-side-list">${listHead}${sorted.filter((g) => !isQuiet(g)).map(groupHtml).join('')}${fold('quiet', 'Quiet projects', quiet, quiet.map(groupHtml).join(''))}` +
      `${sorted.length || st.loaded === false ? '' : nothing}</div></aside>`;
  }

  const DIFF_SOURCES = [
    ['last-turn', 'Latest', 'Uncommitted changes, or the last commit when the folder is clean'],
    ['unstaged', 'Unstaged', 'Changes not staged yet'],
    ['staged', 'Staged', 'Changes ready to commit'],
    ['branch', 'Branch', 'Everything on this branch since main'],
  ];
  const MAX_OPEN_LINES = 400;

  function renderPatch(patch) {
    let oldNo = 0;
    let newNo = 0;
    let inHunk = false;
    return String(patch || '').split(/\r?\n/).map((ln) => {
      const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)/.exec(ln);
      if (hunk) {
        oldNo = +hunk[1];
        newNo = +hunk[2];
        inHunk = true;
        return `<div class="diff-hunk">${esc(hunk[3].trim() || `Line ${hunk[2]}`)}</div>`;
      }
      if (!inHunk || ln === '' || ln.startsWith('\\')) return '';
      const kind = ln[0] === '+' ? 'add' : (ln[0] === '-' ? 'del' : 'ctx');
      const no = kind === 'del' ? oldNo++ : newNo++;
      if (kind === 'ctx') oldNo++;
      return `<div class="diff-${kind}"><i>${no}</i><code>${esc(ln.slice(1)) || ' '}</code></div>`;
    }).join('');
  }

  function renderDiff(st) {
    const src = st.diffSource || 'last-turn';
    const sources = DIFF_SOURCES.map(([k, lbl, tip]) => `<button type="button" class="seg${k === src ? ' active' : ''}" data-action="diff-source" data-val="${esc(k)}" title="${esc(tip)}">${esc(lbl)}</button>`).join('');
    const d = st.diff || { files: [] };
    const files = Array.isArray(d.files) ? d.files : [];
    const sum = d.summary || { files: files.length, additions: 0, deletions: 0 };
    let budget = MAX_OPEN_LINES;
    const filesHtml = files.map((f) => {
      const patch = renderPatch(f.patch);
      budget -= String(f.patch || '').split('\n').length;
      const counts = f.additions || f.deletions ? `<span class="plus">+${esc(f.additions || 0)}</span><span class="minus">−${esc(f.deletions || 0)}</span>` : `<span>${esc(f.status || 'modified')}</span>`;
      return `<details class="diff-file" data-key="${esc(f.path)}"${budget > 0 ? ' open' : ''}><summary><span class="diff-path">${esc(f.path)}</span>${counts}` +
        `<button type="button" class="quote" data-action="quote-diff" data-val="${esc(f.path)}" title="Mention this file in your reply">Quote</button></summary>` +
        `<div class="diff-lines">${patch || `<div class="empty">${f.status === 'untracked' ? 'New file, not added to git yet.' : 'No text changes to show.'}</div>`}</div></details>`;
    }).join('');
    const body = st.panelError ? `<div class="empty">${esc(errorText(st.panelError))}</div>`
      : (!st.diff ? '<div class="empty">Loading changes…</div>' : (filesHtml || '<div class="empty">No changes here.</div>'));
    return `<section class="d-main"><div class="d-main-head"><div class="segs">${sources}</div>` +
      `<div class="diff-sum">${esc(sum.files)} file${sum.files === 1 ? '' : 's'} <span class="plus">+${esc(sum.additions)}</span> <span class="minus">−${esc(sum.deletions)}</span></div></div>` +
      `<div class="d-main-scroll">${body}${d.truncated ? '<div class="empty">This diff is too large to show in full.</div>' : ''}</div></section>`;
  }

  function renderDocs(st) {
    if (st.activeDoc) {
      const content = st.activeDoc.content || '';
      const html = mdLib ? mdLib.renderMarkdown(content) : esc(content);
      return `<section class="d-main" data-key="${esc(st.activeDoc.path)}"><div class="d-main-head">${st.project ? '' : '<button type="button" class="btn btn-sm" data-action="open-doc" data-id="" data-val="">‹ All docs</button>'}<div class="d-main-path">${esc(baseName(st.activeDoc.path))}</div></div>` +
        `<div class="d-main-scroll"><article class="md-doc" data-doc="${esc(st.activeDoc.path)}">${html || '<p>This document is empty.</p>'}</article></div></section>`;
    }
    const list = (Array.isArray(st.docsList) ? st.docsList : []).map((d) => {
      const p = typeof d === 'string' ? d : (d.path || d.relPath || d.label || '');
      const lbl = typeof d === 'string' ? d : (d.label || d.relPath || p);
      return `<button type="button" class="doc-row" data-action="open-doc" data-id="${esc(p)}" data-val="${esc(p)}">${esc(lbl)}</button>`;
    }).join('');
    return `<section class="d-main" data-key="docs"><div class="d-main-scroll">${st.panelError ? `<div class="empty">${esc(errorText(st.panelError))}</div>` : (list || '<div class="empty">No Markdown documents in this project.</div>')}</div></section>`;
  }

  // Beside the conversation on a wide screen, so you can read both.
  function renderPanel(st) {
    if (!st.panel || !(st.project || selectedOf(st))) return '';
    const tabs = st.project ? '<span class="panel-tab active">Docs</span>' : [['diff', 'Changes'], ['docs', 'Docs']].map(([id, lbl]) => `<button type="button" class="panel-tab${st.panel === id ? ' active' : ''}" data-action="panel-tab" data-val="${id}">${lbl}</button>`).join('');
    return `<aside class="d-panel" data-key="${esc(st.panel)}"><div class="panel-tabs">${tabs}<button type="button" class="panel-x" data-action="panel" data-val="${esc(st.panel)}" aria-label="Close panel">×</button></div>${st.panel === 'diff' ? renderDiff(st) : renderDocs(st)}</aside>`;
  }

  function renderPreview(st) {
    const pv = st.preview || {};
    const sel = selectedOf(st);
    const b64 = String(pv.pngBase64 || pv.imageBase64 || pv.png || '').replace(/^data:image\/png;base64,/i, '');
    const imgHtml = b64 ? `<img class="preview-img" src="data:image/png;base64,${esc(b64)}" alt="Live browser preview">` : '<div class="empty">Open a page in the desktop browser to see it here.</div>';
    const errs = Array.isArray(pv.consoleErrors) ? pv.consoleErrors : (Array.isArray(pv.errors) ? pv.errors : []);
    const errList = errs.map((e) => `<div class="console-row">${esc(typeof e === 'string' ? e : (e.text || e.message || JSON.stringify(e)))}</div>`).join('');
    const ports = (sel && sel.ports && sel.ports.length) ? sel.ports : (pv.ports || st.ports || []);
    return `<section class="d-main"><div class="d-main-head"><div class="d-main-head-info"><div class="d-main-title">Preview</div><div class="d-main-path">${esc(pv.url || '')}</div></div>` +
      `<div class="d-main-actions">${renderPorts(ports)}<button type="button" class="btn btn-sm" data-action="preview-refresh">Refresh</button></div></div>` +
      `<div class="d-main-scroll">${imgHtml}${errs.length ? `<section class="card"><h3>Console errors (${errs.length})</h3>${errList}</section>` : ''}</div></section>`;
  }

  // One bar per day, today at the right.
  function renderActivity(days) {
    if (!Array.isArray(days) || !days.some(Boolean)) return '';
    const top = Math.max(...days);
    const bars = days.map((n, i) => {
      const h = n ? Math.max(4, Math.round((n / top) * 20)) : 2;
      return `<rect x="${i * 6}" y="${20 - h}" width="4" height="${h}" rx="1"${n ? '' : ' class="none"'}/>`;
    }).join('');
    return `<svg class="activity" viewBox="0 0 ${days.length * 6 - 2} 20" role="img" aria-label="Activity of the last ${days.length} days"><title>Commits and sessions per day, last ${days.length} days</title>${bars}</svg>`;
  }

  function monogram(name) {
    const words = String(name).split(/[^A-Za-z0-9]+|(?<=[a-z])(?=[A-Z])/).filter(Boolean);
    const letters = words.length > 1 ? words[0][0] + words[1][0] : String(words[0] || name).slice(0, 2);
    const hue = [...String(name)].reduce((h, ch) => ((h * 33) ^ ch.codePointAt(0)) >>> 0, 5381) % 6;
    return `<i class="mono mono-${hue}" aria-hidden="true">${esc(letters.toUpperCase())}</i>`;
  }

  const inProject = (p, st) => (st.sessions || []).filter((s) => { const q = projectOf(s, st.projects); return s.group ? nameKey(s.group) === nameKey(p.group || p.name) : q.key === p.key && q.node === p.node; });
  const changesText = (git) => [git?.changes ? `${git.changes} unsaved` : '', git?.ahead ? `${git.ahead} to push` : ''].filter(Boolean).join(' · ');

  // Every project an agent worked in, the ones that wait for you first.
  function renderProjects(st) {
    const now = st.now ?? Date.now();
    const turn = new Set(yourTurn(st.sessions, st.seen, now).map((s) => s.id));
    const many = new Set((st.projects || []).map((p) => p?.node)).size > 1;
    const needle = String(st.projectQuery || '').trim().toLowerCase();
    const items = (st.projects || []).filter((p) => p && !p.card?.holds && (!needle || `${p.name} ${p.group || ''} ${p.card?.about || ''}`.toLowerCase().includes(needle))).map((p) => {
      const own = inProject(p, st);
      const live = own.filter((s) => !putAway(s));
      const count = { needs: live.filter((s) => s.state === 'needs_you' || s.state === 'error').length, turn: live.filter((s) => turn.has(s.id)).length, working: live.filter((s) => s.state === 'working').length };
      const at = Math.max(p.card?.at || p.lastOpenedAt || 0, ...own.map((s) => Number(s.updatedAt) || 0));
      const rank = count.needs ? 0 : count.turn ? 1 : count.working ? 2 : p.archived ? 5 : now - at < 7 * 24 * 3600000 ? 3 : 4;
      return { p, at, rank, count };
    }).sort((a, b) => a.rank - b.rank || Number(Boolean(b.p.pinned)) - Number(Boolean(a.p.pinned)) || b.at - a.at || a.p.name.localeCompare(b.p.name));

    // Folders put together are one card. It opens the list of its folders.
    const together = new Map();
    const keyOf = (p) => nameKey(p.group || p.name);
    const grouped = new Set(needle ? [] : items.filter((i) => i.p.group).map((i) => keyOf(i.p)));
    for (const i of items) if (grouped.has(keyOf(i.p))) together.set(keyOf(i.p), [...(together.get(keyOf(i.p)) || []), i]);
    const own = items.filter((i) => !together.has(keyOf(i.p)) || together.get(keyOf(i.p))[0] === i);

    const card = ({ p, at, count }) => {
      const parts = together.get(keyOf(p));
      if (parts) {
        const ids = new Map(parts.flatMap((i) => inProject(i.p, st)).filter((s) => !putAway(s)).map((s) => [s.id, s]));
        const live = [...ids.values()];
        count = { needs: live.filter((s) => s.state === 'needs_you' || s.state === 'error').length, turn: live.filter((s) => turn.has(s.id)).length, working: live.filter((s) => s.state === 'working').length };
        at = Math.max(...parts.map((i) => i.at));
      }
      const c = p.card || {};
      const chip = (n, cls, label) => (n ? `<span class="chip ${cls}"><i class="s-dot"></i>${n} ${label}</span>` : '');
      const text = c.next || c.last?.answer || c.about;
      const name = parts ? p.group || p.name : p.name;
      return `<button type="button" class="proj-card" data-key="${parts ? 'group' : esc(p.node)}-${esc(parts ? name : p.key)}" ${parts ? `data-action="open-group" data-id="${esc(name)}"` : `data-action="open-project" data-id="${esc(p.key)}" data-node="${esc(p.node)}"`} title="${esc(parts ? parts.map((i) => i.p.name).join(', ') : c.about || p.root)}">` +
        `<span class="proj-top">${monogram(name)}<strong>${esc(name)}</strong>${p.pinned ? '<span class="pinned" title="Pinned">●</span>' : ''}${parts ? `<span class="badge">${parts.length} folder${parts.length > 1 ? 's' : ''}</span>` : many ? nodeBadge(p.node) : ''}<small>${esc(at ? formatAge(at, '', now) : '')}</small></span>` +
        `<span class="proj-next">${text ? `<b>${c.next ? 'Next' : c.last?.answer ? 'Last' : 'About'}</b> ${esc(text)}` : ''}</span>` +
        `<span class="proj-foot"><span class="chips">${chip(count.needs, 'st-needs', count.needs === 1 ? 'needs you' : 'need you')}${chip(count.turn, 'st-turn', 'your turn')}${chip(count.working, 'st-working', 'working')}` +
        `${changesText(c.git) ? `<span class="chip">${esc(changesText(c.git))}</span>` : ''}</span>${renderActivity(c.days)}</span></button>`;
    };
    // What needs you comes first inside `Now`. The coloured marks say why.
    const groups = [['Now', 0, 2], ['This week', 3, 3], ['Earlier', 4, 4], ['Archived', 5, 5]].map(([title, from, to]) => {
      const rows = own.filter((i) => i.rank >= from && i.rank <= to);
      if (!rows.length) return '';
      const grid = `<div class="proj-grid">${rows.map(card).join('')}</div>`;
      const head = `${title} <small>${rows.length}</small>`;
      return from < 4 || needle ? `<section class="proj-group" data-key="g${from}"><h3>${head}</h3>${grid}</section>`
        : `<details class="proj-group fold" data-key="g${from}"><summary>${head}</summary>${grid}</details>`;
    }).join('');
    return `<section class="d-main" data-key="projects"><div class="d-main-head proj-head">${st.wide && !st.desktop ? '<button type="button" class="btn btn-sm" data-action="tab" data-val="sessions">‹ Agents</button>' : ''}<div class="d-main-title">Projects</div>` +
      `<input class="proj-find" type="search" data-action="project-find" placeholder="Find a project" aria-label="Find a project" value="${esc(st.projectQuery || '')}"></div>` +
      `<div class="d-main-scroll"><div class="projects">${groups || `<div class="empty">${needle ? 'No project matches.' : 'Projects appear here once an agent works in them.'}</div>`}</div></div></section>`;
  }

  // Where a project stands: the next step first, then who works on it.
  function renderProjectHome(st) {
    const p = (st.projects || []).find((x) => x.key === st.project.key && x.node === st.project.node) || st.home?.project;
    if (!p) return '<section class="d-main"><div class="d-main-scroll"><div class="empty">Loading project…</div></div></section>';
    const h = st.home;
    const c = p.card || {};
    const live = inProject(p, st);
    const here = canStart(st.me) && !st.nodes?.some((n) => n.name === p.node && n.ok === false);
    const item = (attrs, title, hint) => `<button type="button" class="home-row" ${attrs}><span>${title}</span><small>${esc(hint || '')}</small></button>`;
    const section = (title, body, cls = '') => (body ? `<section class="home-part ${cls}"><h3>${title}</h3>${body}</section>` : '');
    const loading = h ? '' : `<div class="empty">${st.panelError ? esc(errorText(st.panelError)) : 'Reading the project…'}</div>`;
    const main = section('Next step', h?.next ? `<div class="md-doc">${mdLib ? mdLib.renderMarkdown(h.next.text) : esc(h.next.text)}</div><div class="home-foot"><small>${esc(h.next.from)}, ${esc(ago(h.next.updatedAt, st.now))}</small>${here ? '<button type="button" class="btn btn-sm btn-primary" data-action="start-next">Start an agent on this</button>' : ''}</div>` : '', 'home-next') +
      section('Agents', live.map((s) => item(`data-action="select-session" data-id="${esc(s.id)}"`, `<i class="s-dot ${stateClass(s)}"></i>${esc(s.title || 'Session')}`, `${VENDORS[vendorKey(s.vendor)] || s.vendor} · ${STATE_LABEL[s.state] || s.state}`)).join('')) +
      section('Last time', c.last?.asked || c.last?.answer ? `${c.last.asked ? `<p class="home-asked">${esc(c.last.asked)}</p>` : ''}${c.last.answer ? `<p>${esc(c.last.answer)}</p>` : ''}<small>${esc(VENDORS[vendorKey(c.last.vendor)] || c.last.vendor)}, ${esc(ago(c.last.at, st.now))}</small>` : '') +
      section('Open issues', (h?.issues || []).map((i) => `<div class="home-row"><span>${esc(i.title)}</span><small>${esc(i.id)}</small></div>`).join(''));
    const side = section('Activity', renderActivity(c.days)) +
      section('Git', h?.git ? `<p><span class="branch">${esc(h.git.branch)}</span></p><p>${h.git.changes ? `<b>${esc(h.git.changes)} unsaved</b>` : 'Nothing unsaved'}${c.git?.ahead ? ` · ${esc(c.git.ahead)} to push` : ''}</p>${h.git.commit ? `<small>${esc(h.git.commit.subject)}, ${esc(ago(h.git.commit.ts, st.now))}</small>` : ''}` : '') +
      section('Notes', (h?.notes || []).map((n) => `<button type="button" class="btn btn-sm" data-action="open-doc" data-id="${esc(n.path)}" data-val="${esc(n.path)}" data-node="${esc(p.node)}">${esc(n.label.replace(/\.md$/, ''))}</button>`).join(' ')) +
      section('Recent sessions', (h?.recent || []).map((r) => {
        const hint = `${VENDORS[vendorKey(r.vendor)] || r.vendor} · ${formatAge(r.updatedAt, '', st.now)}`;
        return st.me?.role === 'local' && p.node === st.me.node
          ? item(`data-action="resume-session" data-id="${esc(r.sessionId)}" data-val="${esc(r.vendor)}" data-cwd="${esc(r.cwd)}" data-node="${esc(p.node)}" title="Continue this session here"`, esc(r.title), hint)
          : `<div class="home-row"><span>${esc(r.title)}</span><small>${esc(hint)}</small></div>`;
      }).join(''));
    const toggle = (action, on, yes, no) => `<button type="button" class="btn btn-sm${on ? ' active' : ''}" data-action="${action}" aria-pressed="${Boolean(on)}">${on ? yes : no}</button>`;
    return `<section class="d-main" data-key="home-${esc(p.node)}-${esc(p.key)}"><div class="d-main-head"><button type="button" class="btn btn-sm home-back" data-action="back" aria-label="All projects">‹</button>${monogram(p.name)}<div class="d-main-head-info">` +
      `<div class="d-main-title"><span class="d-name">${esc(p.name)}</span></div><div class="d-main-path" title="${esc(p.root)}"><span>${esc(p.root)}</span>${machineNames(st).size > 1 ? nodeBadge(p.node) : ''}</div></div>` +
      `<div class="d-main-actions"><button type="button" class="btn btn-sm" data-action="group-project" title="Put this folder together with others under one project">${p.group ? `In ${esc(p.group)}` : 'Combine'}</button>${toggle('pin', p.pinned, 'Pinned', 'Pin')}${toggle('archive', p.archived, 'Archived', 'Archive')}` +
      (here ? `<button type="button" class="btn btn-sm btn-primary" data-action="new-session" data-id="${esc(p.root)}" data-node="${esc(p.node)}">New session</button>` : '') +
      `</div></div><div class="d-main-scroll"><div class="home">${c.about ? `<p class="home-about">${esc(c.about)}</p>` : ''}<div class="home-main">${main}${loading}</div><div class="home-side">${side}</div></div></div></section>`;
  }

  function renderMain(state) {
    const st = state || {};
    const tab = st.tab || 'needs';
    if (tab === 'pair') {
      return `<section class="d-main"><div class="d-main-scroll"><form class="pair-box" data-action="pair"><h2>Pair this device</h2><p>On the computer, open Callsheet and choose <b>Devices</b> to get a code.</p>` +
        `<div class="pair-field"><label for="pair-code">Pairing code</label><input id="pair-code" name="code" type="text" autocomplete="one-time-code" autocapitalize="characters" value="${esc(st.pairCode || '')}" required></div>` +
        `<div class="pair-field"><label for="pair-name">Device name</label><input id="pair-name" name="name" type="text" value="${esc(st.deviceName || '')}" required></div>` +
        `<button type="submit" class="btn btn-primary">Pair</button>` +
        (st.needsInstall ? '<p class="pair-hint"><b>First add Callsheet to your home screen.</b> Tap Share, then <b>Add to Home Screen</b>. Open it from there and enter the code. An iPhone keeps the login and the notifications in that app only.</p>' : '') +
        '</form></div></section>';
    }
    if (tab === 'projects') return (st.project ? renderProjectHome(st) : renderProjects(st)) + (st.project && st.wide && st.panel === 'docs' ? renderPanel(st) : '');
    if (tab === 'diff') return renderSubHead(st) + renderDiff(st);
    if (tab === 'docs') return renderSubHead(st) + renderDocs(st);
    if (tab === 'preview') return renderSubHead(st) + renderPreview(st);
    return renderQueue(st) + renderSessionDetail(st) + (st.wide ? renderPanel(st) : '');
  }

  function renderResults(state) {
    const st = state || {};
    const raw = st.searchResults;
    const items = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.items) ? raw.items : []);
    const needle = String(st.searchQuery || '').trim().toLowerCase();
    const result = (attrs, kind, title, hint) => `<button type="button" class="result" ${attrs}><span class="result-kind">${esc(kind)}</span><span class="result-title">${esc(title)}</span><span class="result-hint">${esc(hint || '')}</span></button>`;
    const live = (st.sessions || []).filter((s) => [s.title, s.vendor, s.cwd, s.node, s.branch, s.needs?.summary]
      .some((text) => text && text.toLowerCase().includes(needle))).slice(0, 10)
      .map((s) => result(`data-action="select-session" data-id="${esc(s.id)}"`, STATE_LABEL[s.state] || 'Session', s.title || s.cwd || s.id, projectOf(s, st.projects).name));
    const commands = [
      ...(canStart(st.me) ? [['new-session', 'New session', (st.mod || '⌘') + 'N']] : []),
      ['briefing', 'Briefing', 'What happened while you were away'],
      ...(selectedOf(st)?.cwd ? [['focus', st.focus ? 'Show all sessions' : 'Show only this project', '']] : []),
    ].filter(([, title]) => title.toLowerCase().includes(needle)).map(([action, title, hint]) => result(`data-action="${action}"`, 'Command', title, hint));
    const projects = (st.projects || []).filter((p) => p.name.toLowerCase().includes(needle)).slice(0, needle ? 5 : 0)
      .map((p) => result(`data-action="open-project" data-id="${esc(p.key)}" data-node="${esc(p.node)}"`, 'Project', p.name, p.node));
    const rows = items.map((it) => {
      if (it.kind === 'note' || it.kind === 'doc' || it.kind === 'vault' || it.path) {
        const p = it.path || it.id || '';
        return result(`data-action="open-doc" data-id="${esc(p)}" data-val="${esc(p)}" data-node="${esc(it.node)}"`, 'Note', it.title || it.label || p, '');
      }
      const sid = it.sessionId || it.id || '';
      return result(`data-action="resume-session" data-id="${esc(sid)}" data-val="${esc(it.vendor || '')}" data-cwd="${esc(it.cwd)}" data-node="${esc(it.node)}"`, 'Resume', it.title || it.snippet || sid, [VENDORS[vendorKey(it.vendor)], baseName(it.cwd)].filter(Boolean).join(' · '));
    });
    return [...live, ...projects, ...commands, ...rows].join('') || '<div class="empty">Nothing matches.</div>';
  }

  function renderPalette(st = {}) {
    return `<div class="palette-box" role="dialog" aria-label="Search"><input class="palette-input" type="search" name="q" data-action="palette-search" value="${esc(st.searchQuery || '')}" placeholder="Search sessions, history, notes and commands"><div class="palette-results">${renderResults(st)}</div></div>`;
  }

  function renderTabbar(state) {
    const st = state || {};
    const count = onlyIds(st, 'needs').length;
    const on = st.tab === 'projects' ? 'projects' : 'sessions';
    const tab = (id, name, label, attrs, n) => `<button type="button" class="tab${on === id ? ' active' : ''}" ${attrs}>${icon(name)}<span>${label}</span>${n ? `<b class="tab-count">${n}</b>` : ''}</button>`;
    return tab('sessions', 'agents', 'Agents', 'data-action="tab" data-val="sessions"', count) +
      tab('projects', 'projects', 'Projects', 'data-action="tab" data-val="projects"') +
      (canStart(st.me) ? `<button type="button" class="tab tab-new" data-action="new-session" aria-label="New session">${icon('plus')}</button>` : '') +
      tab('search', 'search', 'Search', 'data-action="palette-open"') +
      tab('settings', 'settings', 'Settings', 'data-action="settings"');
  }

  const api = { keepOrder, onlyIds, canContinue, putAway, esc, errorText, canStart, hasScreen, needsYou, yourTurn, ready, matchProject, mergeProjects, projectOf, terminalOf, actionsFor, composerModel, renderTop, renderMain, renderQueue, renderSessionDetail, renderPalette, renderResults, renderTabbar };
  if (typeof module === 'object') module.exports = api; else window.CSView = api;
})();
