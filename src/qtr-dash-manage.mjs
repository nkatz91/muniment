// qtr-dash-manage.mjs - browser code for usage, access, tool locker,
// pending queues and administration.
/* global $, esc, api, clean, load, paint, humanize, title, byRecent, projectList, copyText, STATUS */

export function renderQueues(q, force) {
  if (!q) return;
  const h = [];
  const section = (title, items, fmt) => {
    if (!items || !items.length) return;
    h.push('<p style="margin-top:8px"><b>' + title + ' (' + items.length + ')</b></p>');
    for (const i of items.slice(0, 6)) h.push('<div class="item">' + fmt(i) + '</div>');
  };
  section('Comments to moderate', q.moderation_pending, (c) => esc((c.project_id || '') + ' / ' + (c.task_id || '') + ' - ' + (c.author || '') + ': ' + c.excerpt));
  section('Scope requests pending a decision', q.scope_pending, (r) => esc((r.id || '') + ' - ' + (r.project_id || '') + ' - ' + (r.summary || '')));
  section('Spend', q.spend, (x) => esc(x.project_id) + ' · ' + esc(x.currency) + ' · ' + esc(x.tool_units) + ' tool units · ' + Math.round(x.time_ms / 1000) + ' s' + (x.over_budget ? ' · <span class="bad">over budget</span>' : ''));
  paint($('queues'), h.join('') || '<p class="msg">No pending items.</p>', force);
}

export function seatsHtml(q) {
  const h = [];
  const s = q.subscription;
  if (s && !s.subscribed) {
    h.push('<div class="item"><span class="grow"><b>Local plan</b><span class="msg" style="display:block">Free for one person working on their own projects, including commercial work. Shared workspaces require a license.</span></span></div>');
    if (s.status === 'unverified') h.push('<div class="item"><span class="msg">A previous purchase could not be confirmed. It does not set local limits. If you have a paid plan, use Re-check current purchase or enter your serial below.</span></div>');
  } else if (s) {
    const plan = s.plan === 'pro' ? 'Pro' + (s.interval ? (s.interval === 'year' ? ' · annual' : ' · monthly') : '') : 'Solo (legacy)';
    const state = s.active ? '<span class="chip ok">Active</span>' : s.stale ? '<span class="chip warn">Needs re-check</span>' : '<span class="chip bad">' + esc(s.status === 'active' ? 'Not verified' : s.status) + '</span>';
    h.push('<div class="item"><span class="grow"><b>' + plan + '</b> ' + state + ' <span class="mono">' + esc(s.serial) + (s.verify_by ? ' · re-check by ' + esc(s.verify_by.slice(0, 10)) : '') + '</span></span></div>');
  }
  const r = q.roster;
  if (r) {
    h.push('<div class="item"><span class="grow">People <b>' + esc(r.users_active) + (r.users_cap != null ? ' of ' + esc(r.users_cap) + ' seats' : '') + '</b>'
      + (r.over_cap ? ' <span class="chip warn">More people than recorded seats</span>' : '') + ' <span class="msg">models ' + esc(r.by_kind.model) + ' (do not count)</span></span></div>');
    h.push('<div class="item"><span class="grow">Projects <b>' + esc(r.projects_active) + (r.projects_cap != null ? ' of ' + esc(r.projects_cap) : '') + '</b> <span class="msg">'
      + (r.projects_cap != null ? 'recorded project limit' : 'no project limit') + '</span>' + (r.over_project_cap ? ' <span class="chip warn">More projects than recorded slots</span>' : '') + '</span></div>');
    h.push('<div class="row"><button type="button" class="btn small" data-url="https://quittary.com/terms">License terms</button></div>');
  } else h.push('<p class="msg">Seat information is visible to administrators.</p>');
  return h.join('');
}

export function spendHtml(sp, manage) {
  const b = sp.budget || {};
  const hrs = Math.round(sp.time_ms / 36000) / 100;
  const capHrs = b.time_cap_ms ? Math.round(b.time_cap_ms / 36000) / 100 : null;
  const pid = esc(sp.project_id);
  const field = (name, label, value) => '<div><label for="ub-' + name + '-' + pid + '">' + label + '</label><input id="ub-' + name + '-' + pid + '" data-f="' + name + '" inputmode="decimal" value="' + esc(value) + '"></div>';
  return '<div class="card" data-spend="' + pid + '"><h2>' + esc(humanize(sp.project_id)) + '</h2>'
    + '<p style="margin-top:8px">' + (sp.over_budget ? '<span class="chip bad">Over budget</span>' : '<span class="chip ok">Within caps</span>')
    + (sp.over_cap_deliverables && sp.over_cap_deliverables.length ? ' <span class="chip warn">Over cap: ' + esc(sp.over_cap_deliverables.join(', ')) + '</span>' : '') + '</p>'
    + '<p class="msg">Spent ' + esc(sp.currency) + ' ' + esc(b.currency || 'USD') + (b.total ? ' of ' + esc(b.total) : '') + ' · ' + esc(sp.tool_units) + ' tool units' + (b.tool_cap_units ? ' of ' + esc(b.tool_cap_units) : '')
    + ' · ' + hrs + ' h' + (capHrs ? ' of ' + capHrs + ' h' : '') + ' · ' + esc(sp.entries) + ' entries · disclosure cap ' + Math.round((sp.disclosure_cap ?? 1) * 100) + '% per user</p>'
    + (manage ? '<details><summary>Caps and spend</summary><div class="form-grid">' + field('total', 'Total cap ($)', b.total ?? '') + field('time', 'Time cap (hours)', capHrs ?? '')
      + field('tools', 'Tool unit cap', b.tool_cap_units ?? '') + field('disclosure', 'Disclosure cap (%)', Math.round((sp.disclosure_cap ?? 1) * 100)) + '</div>'
      + '<div class="row"><button type="button" class="btn small" data-bsave="' + pid + '">Save caps</button></div>'
      + '<div class="inline"><select data-sk aria-label="Kind of spend"><option value="currency">$ spend</option><option value="tool">Tool units</option><option value="time">Time (minutes)</option></select>'
      + '<input data-sa aria-label="Amount" placeholder="Amount" inputmode="decimal"><button type="button" class="btn small" data-slog="' + pid + '">Log spend</button></div></details>' : '') + '</div>';
}

export function renderManage(s, force) {
  const manage = ['admin', 'master', 'owner'].includes(s.viewer_clearance);
  const q = s.queues;
  if (q) {
    paint($('seats'), seatsHtml(q), force);
    paint($('usage'), (q.spend || []).map((sp) => spendHtml(sp, manage)).join('') || '<div class="card empty">No projects are reporting spend.</div>', force);
  }
  const o = s.operator || {};
  if (o.access) {
    paint($('access'), '<div class="card"><h2>Live sessions (' + o.access.sessions.length + ')</h2>'
      + (o.access.sessions.map((x) => '<div class="item"><span class="grow"><b>' + esc(x.user_id) + '</b></span><span class="mono">in ' + esc(x.issued_at.slice(11, 19)) + 'Z · out ' + esc(x.expires_at.slice(11, 19)) + 'Z</span></div>').join('') || '<p class="msg">No live sessions.</p>')
      + '</div><div class="card"><h2>Roster</h2>' + o.access.users.map((u) => '<div class="item"><span class="chip">' + esc(u.clearance) + '</span><span class="grow"><b>' + esc(u.user_id) + '</b> <span class="msg">' + esc(u.kind) + '</span>'
        + '<span class="msg" style="display:block">' + esc(u.assigned && u.assigned.length ? u.assigned.join(', ') : 'no projects') + (u.disclosed_paths ? ' · ' + esc(u.disclosed_paths) + ' paths disclosed' : '') + '</span></span>'
        + '<span class="mono">' + (u.two_factor ? '2FA · ' : '') + (u.status !== 'active' ? esc(u.status) + ' · ' : '') + 'trust ' + esc(u.trust.band) + ' ' + esc(u.trust.score.toFixed(2)) + '</span></div>').join('') + '</div>', force);
  }
  if (o.locker) {
    const k = o.locker;
    paint($('locker'), '<div class="card"><h2>Tools</h2>' + (k.tools.map((t) => {
      const state = t.status === 'active' ? (t.holders.length ? 'in use' : 'caged') : t.status;
      const mine = t.declared_by === s.viewer_id;
      const solo = s.security?.eligible && s.security.enrolled && s.security.mode === 'individual';
      const decision = mine && !solo ? '<span class="msg">Another approver required. See Security.</span>'
        : (mine ? '<label>Fresh authenticator code<input data-nodirty inputmode="numeric" autocomplete="one-time-code" aria-label="Fresh authenticator code for ' + esc(t.tool_id) + '"></label>' : '')
        + '<button type="button" class="btn small" data-lkapp="' + esc(t.tool_id) + '">' + (mine ? 'Confirm as owner' : 'Approve') + '</button>';
      return '<div class="item"><span class="grow"><b>' + esc(t.tool_id) + '</b> <span class="msg">' + esc(t.capability) + ' · ' + esc(t.owner) + '</span>'
        + t.holders.map((h) => '<span class="msg" style="display:block">Held by ' + esc(h.user_id) + (h.project_id ? ' on ' + esc(h.project_id) : '') + ' since ' + esc(h.at.slice(5, 16).replace('T', ' ')) + 'Z</span>').join('')
        + '</span><span class="chip">' + esc(state) + '</span>' + (state === 'pending-approval' && o.is_top ? decision : '') + '</div>';
    }).join('') || '<p class="msg">No tools declared.</p>') + '</div>'
      + (k.requests && k.requests.length ? '<div class="card"><h2>Requests</h2>' + k.requests.map((r) => '<div class="item"><span class="chip">' + esc(r.status) + '</span><span class="grow">' + esc(r.request_id) + ' · ' + esc(r.kind) + ' · ' + esc(r.tool_id || r.capability || '') + ' on ' + esc(r.project_id || '-') + '</span></div>').join('') + '</div>' : '')
      + (k.grants && k.grants.length ? '<div class="card"><h2>Live material grants</h2>' + k.grants.map((g) => '<div class="item"><span class="grow">' + esc(g.tool_id) + ' to <b>' + esc(g.user_id) + '</b>' + (g.project_id ? ' on ' + esc(g.project_id) : '') + '</span><span class="mono">expires ' + esc(g.expires_at) + '</span></div>').join('') + '</div>' : ''), force);
  }
  if (!manage || !s.tree) return;
  const options = s.tree.projects.map((p) => '<option>' + esc(p.project_id) + '</option>').join('');
  paint($('users'), s.tree.users.map((u) => '<div class="item"><span class="chip">' + esc(u.clearance) + '</span><span class="grow"><b>' + esc(u.user_id) + '</b> <span class="msg">' + esc(u.kind) + ' · ' + esc(u.status) + '</span></span>'
    + (options ? '<span class="inline" data-nodirty style="margin:0"><select aria-label="Project for ' + esc(u.user_id) + '">' + options + '</select><button type="button" class="btn small" data-assign="' + esc(u.user_id) + '">Assign</button></span>' : '')
    + (u.user_id !== s.tree.admin_id ? '<button type="button" class="btn small" data-lock="' + esc(u.user_id) + '" data-locked="' + (u.status === 'active') + '">' + (u.status === 'active' ? 'Lock' : 'Unlock') + '</button>' : '') + '</div>').join(''), force);
  paint($('tprojects'), s.tree.projects.map((p) => '<div class="item"><span class="grow"><b>' + esc(p.project_id) + '</b><span class="msg" style="display:block">' + esc(p.required_clearance) + ' · tools: ' + esc(p.locker_tools.join(', ') || 'none') + ' · ' + esc(p.description_ref || 'no description file') + '</span></span>'
    + (p.checked_out_by ? '<span class="chip warn">Checked out by ' + esc(p.checked_out_by) + '</span>'
      : p.require_2fa ? '<button type="button" class="btn small" data-open="' + esc(p.project_id) + '">Open to check out</button>'
        : '<button type="button" class="btn small" data-co="' + esc(p.project_id) + '">Check out</button>') + '</div>').join('') || '<p class="msg">No projects enrolled.</p>', force);
}

export function portfolioReport() {
  const rows = byRecent(projectList()).filter((p) => !p.example).map((p) => {
    const r = p.resume || {};
    const steps = p.deliverables || [];
    return ['## ' + title(p),
      '- State: ' + (p.lifecycle || 'active') + (p.unavailable ? ', folder unavailable' : '') + (p.checked_out_by ? ', ' + p.checked_out_by + ' is working' : ''),
      '- Progress: ' + (steps.length ? steps.filter((x) => x.done).length + ' of ' + steps.length + ' steps' : 'no steps defined'),
      '- Last checkpoint: ' + (r.at ? r.at.slice(0, 10) + ' - ' + r.summary : 'none'),
      '- Blocker: ' + (r.blocker || 'none'),
      '- Next action: ' + (r.next || (p.next_steps || [])[0] || 'not recorded')].join('\n');
  });
  return ['# Portfolio report', 'For your workspace, not a client delivery. ' + new Date().toISOString().slice(0, 10), ...rows].join('\n\n') + '\n';
}

export function wireReport() {
  $('repcopy').onclick = () => copyText(portfolioReport(), $('repmsg'), $('repfallback'));
  $('repsave').onclick = () => {
    const a = document.createElement('a');
    a.download = 'portfolio-report.md';
    a.href = URL.createObjectURL(new Blob([portfolioReport()], { type: 'text/markdown' }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    $('repmsg').textContent = 'Report prepared.';
  };
}

export function wireActivation(report) {
  const run = async (path, body, text) => {
    $('actmsg').textContent = 'Checking...';
    const r = await api(path, body);
    report('actmsg', r, r.ok, text);
  };
  $('actform').onsubmit = (e) => {
    e.preventDefault();
    const serial = $('actserial').value.trim();
    $('actserial').value = '';
    $('actserial').removeAttribute('data-dirty');
    if (serial) run('/api/admin/activate', { serial }, 'Purchase activated.');
    else $('actmsg').textContent = 'Enter the serial from your purchase.';
  };
  $('actcheck').onclick = () => run('/api/admin/reverify', {}, 'Purchase re-checked.');
}

export function wireManage() {
  const report = async (id, r, ok, text) => {
    $(id).textContent = ok ? text : String(r.error || 'Request refused.').replace(/^qtr(-[a-z]+)?:\s*/, '');
    $(id).classList.toggle('bad', !ok);
    if (ok) await load(true);
  };
  wireActivation(report);
  wireReport();
  $('view-usage').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const pid = b.dataset.bsave || b.dataset.slog;
    if (!pid) return;
    const card = b.closest('[data-spend]');
    let r;
    if (b.dataset.bsave) {
      const get = (f) => card.querySelector('[data-f="' + f + '"]').value.trim();
      const num = (v) => (v === '' ? null : Number(v));
      r = await api('/api/admin/budget', {
        project_id: pid, total: num(get('total')), time_cap_ms: num(get('time')) === null ? null : num(get('time')) * 3600000,
        tool_cap_units: num(get('tools')), ...(get('disclosure') !== '' ? { disclosure_cap: Number(get('disclosure')) / 100 } : {}),
      });
    } else {
      const kind = card.querySelector('[data-sk]').value;
      const n = Number(card.querySelector('[data-sa]').value);
      const body = { project_id: pid, kind };
      if (kind === 'currency') body.amount = n;
      else if (kind === 'tool') { body.tool_id = 'manual'; body.units = n; }
      else body.ms = n * 60000;
      r = await api('/api/admin/spend', body);
    }
    if (r.ok) clean(card);
    report('usagemsg', r, r.ok, b.dataset.bsave ? 'Caps saved.' : 'Spend logged.');
  });
  $('locker').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-lkapp]');
    if (!b) return;
    const field = b.closest('.item').querySelector('input');
    if (field && !window.confirm('Approve your organization-wide tool ' + b.dataset.lkapp + ' as sole owner?')) return;
    const payload = { tool_id: b.dataset.lkapp, approve: true };
    if (field) { payload.confirm_self = true; payload.action_code = field.value.trim(); field.value = ''; }
    const r = await api('/api/admin/locker-decide', payload);
    report('lkmsg', r, !r.error, 'Approved ' + b.dataset.lkapp + '.');
  });
  $('lkform').onsubmit = async (e) => {
    e.preventDefault();
    const r = await api('/api/admin/locker-declare', { tool_id: $('lktool').value, capability: $('lkcap').value, org: $('lkorg').checked });
    if (r.declared) { e.target.reset(); clean(e.target); }
    report('lkmsg', r, r.declared, 'Declared ' + r.declared + (r.status === 'pending-approval' ? ' (awaits master or owner approval).' : '.'));
  };
  $('view-admin').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.assign) {
      const project_id = b.parentElement.querySelector('select').value;
      const r = await api('/api/admin/assign', { user_id: d.assign, project_id });
      report('admmsg', r, !r.error, d.assign + ' assigned to ' + project_id + '.');
    } else if (d.lock) {
      const r = await api('/api/admin/lock-user', { user_id: d.lock, locked: d.locked === 'true' });
      report('admmsg', r, !r.error, d.lock + (d.locked === 'true' ? ' locked.' : ' unlocked.'));
    } else if (d.co) {
      const r = await api('/api/checkout', { project_id: d.co });
      report('admmsg', r, r.checkout_token, 'Checked out ' + d.co + '.');
    }
  });
  $('userform').onsubmit = async (e) => {
    e.preventDefault();
    const r = await api('/api/admin/add-user', { user_id: $('nu').value, password: $('np').value, kind: $('nk').value, clearance: $('nc').value });
    if (r.added) { e.target.reset(); clean(e.target); }
    report('admmsg', r, r.added, 'Added ' + r.added + '.');
  };
  $('goalform').onsubmit = async (e) => {
    e.preventDefault();
    const r = await api('/api/admin/intent', { text: $('intent').value });
    if (r.ok) { e.target.reset(); clean(e.target); }
    report('intentmsg', r, r.ok, 'Goal recorded.');
  };
}

export const MANAGE_CLIENT = [renderQueues, seatsHtml, spendHtml, renderManage, portfolioReport, wireReport, wireActivation, wireManage].map(String).join('\n');
