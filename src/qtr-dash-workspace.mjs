// qtr-dash-workspace.mjs - the dashboard shell, sign-in, home, projects,
// travelers, activity and add-project pages. The markup is built here; the
// browser functions are inlined by qtr-serve.mjs from their own source, so
// they use page globals (ICONS, ART, TOK, STATUS, PAGE, NAVSEQ, KEPT).
/* global ICONS, ART, TOK, STATUS, PAGE, NAVSEQ, KEPT, LOADSEQ, LOADING, FORCE, COPYSEQ, SHOWN, RETURN, openProject, actionLabel, renderManage, renderQueues, copyText */
/* eslint-disable no-global-assign */

const icon = (paths) => `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24">${paths}</svg>`;
export const ICONS = {
  home: icon('<path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10"/><path d="M10 20v-6h4v6"/>'),
  folder: icon('<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>'),
  ticket: icon('<path d="M4 7h16v3a2 2 0 000 4v3H4v-3a2 2 0 000-4z"/><path d="M14 7v10" stroke-dasharray="2 2"/>'),
  clock: icon('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  chart: icon('<path d="M4 20h16"/><path d="M7 16v-5m5 5V6m5 10v-8"/>'),
  people: icon('<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3.3 2.6-5 5.5-5s4.900 1.700 5.500 5"/><path d="M15.5 5.3a3 3 0 010 5.6M17 14.3c2 .6 3.1 2.200 3.500 4.700"/>'),
  box: icon('<path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v8"/>'),
  settings: icon('<path d="M4 7h10m4 0h2M4 17h4m4 0h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>'),
  upload: icon('<path d="M12 15V4m0 0L8 8m4-4l4 4"/><path d="M5 14v5h14v-5"/>'),
  plus: icon('<path d="M12 5v14M5 12h14"/>'),
  arrow: icon('<path d="M5 12h14m-5-5l5 5-5 5"/>'),
  chevron: icon('<path d="M10 7l5 5-5 5"/>'),
  menu: icon('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  out: icon('<path d="M10 5H5v14h5M15 8l4 4-4 4m4-4H9"/>'),
};

const LOGO = '<svg aria-hidden="true" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="M6 3h11l6 6v13H6z"/><path d="M17 3v6h6"/><circle cx="13.5" cy="15.5" r="4"/><path d="M16 18l5 6"/></svg>';

export const ART = '<svg class="art" aria-hidden="true" viewBox="0 0 264 224" fill="none" stroke-linejoin="round" stroke-linecap="round">'
  + '<defs><pattern id="qDots" width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".8" fill="#eac581" opacity=".25"/></pattern></defs>'
  + '<rect width="264" height="224" fill="url(#qDots)" stroke="none"/>'
  + '<g stroke="#cfa55e"><path d="M30 82v62m98 0v60m104-126v63M132 23v66" stroke-dasharray="3 5" opacity=".6"/>'
  + '<path d="M30 144l102-58 100 55-104 61Z" fill="#343c33"/><path d="M30 113l102-58 100 55-104 61Z" fill="#414638"/>'
  + '<path d="M30 82l102-58 100 55-104 61Z" fill="#544f38" stroke="#f5d48a"/></g>'
  + '<g transform="matrix(.88 -.5 .86 .49 50 82)" stroke="#f5d48a" stroke-width="2"><path d="M8 10H55M8 29l4 4 8-10m10 5h56M8 49l4 4 8-10m10 5h40M8 69h10m12 0h48"/></g>'
  + '<g stroke="#f1be56" stroke-width="3"><path d="M30 92V82l9-5M123 29l9-5 9 5M232 89V79l-9-5"/></g></svg>';

const navButton = ([page, label, glyph]) => `<button type="button" class="navbtn" data-page="${page}">${ICONS[glyph]}<span>${label}</span></button>`;
const head = (eyebrow, title, actions = '') => `<header class="pagehead"><div><p class="eyebrow">${eyebrow}</p><h1 class="page-title" tabindex="-1">${title}</h1></div>${actions}</header>`;
const view = (id, body) => `<section id="view-${id}" class="view" hidden>${body}</section>`;
const fold = (id, title) => `<details class="card"><summary>${title}</summary><div id="${id}"></div></details>`;

export const SIGNIN_HTML = `<div id="signin" class="signin" hidden><main class="signin-box">
<div class="signin-art"><div class="brand">${LOGO}<span>Quittary</span></div>${ART.replace('id="qDots"', 'id="qDotsSignin"').replace('url(#qDots)', 'url(#qDotsSignin)')}</div>
<form id="loginform">
<label for="lu">Username</label><input id="lu" autocomplete="username" required>
<label for="lp">Password</label><input id="lp" type="password" autocomplete="current-password" required>
<label for="lf">Authentication code <span class="msg">(only if two-factor is on)</span></label><input id="lf" autocomplete="one-time-code">
<button type="submit" class="btn gold">Sign in</button>
<p id="lmsg" class="msg bad" role="alert"></p>
</form>
<form id="setupbox" hidden><h2 style="margin-top:12px">Set up this folder</h2>
<p class="lead">No administrator exists yet. Run <code>qtr init</code> in this workspace from an interactive terminal and complete the administrator prompts, then reload. If you used the installer, restart it.</p></form>
</main></div>`;

export const SHELL_HTML = `<div id="shell" class="shell" hidden>
<a class="skip" href="#main">Skip to content</a>
<aside class="rail" id="rail">
<div class="brand">${LOGO}<span>Quittary</span></div>
<button type="button" class="iconbtn menu-toggle" id="menubtn" aria-expanded="false" aria-controls="railnav" aria-label="Menu">${ICONS.menu}</button>
<div id="railnav">
<nav aria-label="Workspace">${[['home', 'Home', 'home'], ['projects', 'Projects', 'folder'], ['travelers', 'Travelers', 'ticket'], ['activity', 'Activity', 'clock']].map(navButton).join('')}</nav>
<div class="manage"><button type="button" class="navbtn" id="managebtn" aria-expanded="false" aria-controls="managenav"><span>Manage</span>${ICONS.chevron}</button>
<nav id="managenav" aria-label="Manage" hidden>${[['usage', 'Usage', 'chart'], ['access', 'People &amp; access', 'people'], ['locker', 'Tools and permissions', 'box'], ['admin', 'Administration', 'settings']].map(navButton).join('')}</nav></div>
<p class="keyhint"><kbd>Ctrl</kbd> <kbd>K</kbd> find a project</p>
<div class="who"><span class="avatar" id="avatar"></span><div><b id="whoname"></b><small id="whorole"></small></div>
<button type="button" class="iconbtn" id="signoutbtn" aria-label="Sign out" title="Sign out">${ICONS.out}</button></div>
</div></aside>
<main class="workspace" id="main" tabindex="-1">
<div id="offline" class="notice bad" role="alert" hidden><div></div></div>
${view('home', `${head('<span id="today"></span>', 'Your workspace', `<div class="actions"><button type="button" class="btn outline" id="h-open">${ICONS.upload} Open traveler</button><button type="button" class="btn dark" data-add>${ICONS.plus} Add project</button></div>`)}
<div id="homealerts"></div><div id="hero"></div><p id="heromsg" class="msg" role="status"></p><textarea id="herofallback" rows="8" readonly hidden aria-label="Agent brief to copy"></textarea>
<div id="recent"></div>`)}
${view('projects', `${head('Everything enrolled', 'Projects', `<div class="actions"><button type="button" class="btn dark" data-add>${ICONS.plus} Add project</button></div>`)}
<div data-nodirty><label for="psearch">Find a project (Ctrl or Cmd + K). Enter opens the first match.</label><input id="psearch" type="search" autocomplete="off" placeholder="Name, goal or status"></div>
<p><button type="button" class="link" data-example>Try an example</button> <span id="examplemsg" class="msg bad" role="alert"></span></p>
<div id="projects" style="margin-top:16px"></div><div id="launcheronly"></div>`)}
${view('travelers', `${head('Move work between machines', 'Travelers')}
<div class="card"><h2>Open a traveler</h2><p class="lead">Choose the traveler you received. Nothing is unpacked until you have compared the signer fingerprint and confirmed.</p>
<label for="impfile">${ICONS.ticket} Traveler file (.qtb.json)</label><input id="impfile" type="file" accept=".json,.qtb.json">
<label for="imppem">Signer key (.pem) - the sender's public key, needed the first time</label><input id="imppem" type="file" accept=".pem">
<label for="imppass">Transfer passphrase (only for an encrypted traveler)</label><input id="imppass" type="password" autocomplete="off">
<div class="row"><button type="button" class="btn gold" id="impbtn">Check traveler</button><span id="impmsg" class="msg" role="status"></span></div>
<div id="impstage"></div></div>
<div class="card" id="createcard"><h2>Create a traveler</h2><p class="lead">Pick the project. You will review its brief before creating the file.</p>
<div id="tpick"><div data-nodirty><label for="tproject">Project</label><select id="tproject"></select></div>
<div class="row"><button type="button" class="btn dark" id="tnext">Continue to project</button></div></div>
<div id="tempty" hidden><p class="msg">There is no project to pack yet.</p><div class="row"><button type="button" class="btn dark" data-add>Add project</button></div></div></div>`)}
${view('activity', `${head('Signed audit trail', 'Activity')}
<div id="allalerts"></div><div class="list" id="activity"></div>
<div class="section-head"><h2>Records</h2></div>
${fold('queues', 'Pending queues')}${fold('tasks', 'Tasks')}${fold('threads', 'Threads')}${fold('integrity', 'Audit integrity')}${fold('events', 'Event log')}`)}
${view('usage', `${head('Plan, people and spend', 'Usage')}<p id="usagemsg" class="msg" role="status"></p><div class="card" id="seats"></div>
<form class="card" id="actform" hidden><h2>Activate a purchase</h2><p class="lead">Local use needs no purchase. Quittary contacts quittary.dev only when you press one of these buttons.</p>
<label for="actserial">Purchase serial</label><input id="actserial" type="password" autocomplete="off" spellcheck="false">
<div class="row"><button type="submit" class="btn dark">Activate</button><button type="button" class="btn" id="actcheck">Re-check current purchase</button><span id="actmsg" class="msg" role="status"></span></div></form>
<div class="card" id="reportcard" hidden><h2>Portfolio report · Pro</h2><p class="lead">State, progress, last checkpoint, blocker and next action for every project. For your workspace, not a client delivery.</p>
<div class="row"><button type="button" class="btn" id="repcopy">Copy report</button><button type="button" class="btn" id="repsave">Download .md</button><span id="repmsg" class="msg" role="status"></span></div>
<textarea id="repfallback" rows="10" readonly hidden aria-label="Portfolio report to copy"></textarea></div>
<div id="usage"></div>`)}
${view('access', `${head('Who is in what', 'People &amp; access')}<div id="access"></div>`)}
${view('locker', `${head('Which tools exist and who holds them', 'Tools and permissions')}
<form class="card" id="lkform"><h2>Declare a tool</h2><div class="form-grid"><div><label for="lktool">Tool id</label><input id="lktool" placeholder="shell, browser" required></div>
<div><label for="lkcap">Capability</label><input id="lkcap" placeholder="shell, network-read" required></div></div>
<label class="check"><input type="checkbox" id="lkorg"> Offer to the whole organization</label>
<div class="row"><button type="submit" class="btn dark">Declare tool</button><span id="lkmsg" class="msg" role="status"></span></div></form><div id="locker"></div>`)}
${view('admin', `${head('People and settings', 'Administration')}
<p id="admmsg" class="msg" role="status"></p>
<div class="card"><h2>People</h2><div id="users"></div>
<details><summary>Add a person or model</summary><form id="userform"><div class="form-grid">
<div><label for="nu">User id</label><input id="nu" required autocomplete="off"></div><div><label for="np">Password</label><input id="np" type="password" autocomplete="new-password" required></div>
<div><label for="nk">Kind</label><select id="nk"><option>human</option><option>model</option></select></div>
<div><label for="nc">Access level</label><select id="nc"><option>viewer</option><option>operator</option><option>admin</option><option>master</option></select></div></div>
<div class="row"><button type="submit" class="btn dark">Add user</button></div></form></details></div>
<div class="card"><h2>Who is working</h2><div id="tprojects"></div></div>
<form class="card" id="goalform"><h2>Session goal</h2><label for="intent">What are you working toward today?</label><input id="intent" maxlength="500" required>
<div class="row"><button type="submit" class="btn">Record goal</button><button type="button" class="link" data-add>Find projects in a folder</button><span id="intentmsg" class="msg" role="status"></span></div></form>`)}
${view('add', `${head('Enroll a local folder', 'Add project')}
<form class="card" id="addform"><label for="a-path">Folder path on this computer</label><input id="a-path" required autocomplete="off" placeholder="C:\\Projects\\invoice-parser">
<div class="form-grid"><div><label for="a-id">Project ID</label><input id="a-id" required pattern="[a-z0-9][a-z0-9\\-]{1,60}" title="lowercase letters, numbers and hyphens" autocomplete="off"></div>
<div><label for="a-clearance">Access level</label><select id="a-clearance"><option>viewer</option><option selected>operator</option><option>admin</option></select></div></div>
<label for="a-name">Name (optional)</label><input id="a-name" maxlength="100" autocomplete="off">
<label for="a-goal">Objective (optional) - what done looks like</label><input id="a-goal" maxlength="500">
<div class="row"><button type="submit" class="btn gold">Add project</button><span id="a-msg" class="msg bad" role="alert"></span></div></form>
<form class="card" id="scanform"><h2>Not sure where it is?</h2><label for="dpath">Folder to scan for projects</label><input id="dpath" required placeholder="C:\\Projects">
<div class="row"><button type="submit" class="btn">Scan folder</button></div><div id="dresults"></div></form>`)}
<section id="root" class="view" hidden></section>
</main></div>`;

// ---- browser --------------------------------------------------------------------

export function $(id) { return document.getElementById(id); }

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Repaint only when content changed, and never over focus or unsaved input.
export function paint(el, html, force) {
  if (!el || el.sig === html || el.querySelector('[data-dirty]')) return false;
  if (!force && el.contains(document.activeElement)) return false;
  el.innerHTML = html;
  el.sig = html;
  return true;
}

export function clean(el) {
  el.querySelectorAll('[data-dirty]').forEach((x) => x.removeAttribute('data-dirty'));
}

export async function request(path, options) {
  try {
    const r = await fetch(path, { ...options, headers: { 'x-qtr-session': TOK || '', ...(options && options.headers) } });
    return { status: r.status, data: await r.json() };
  } catch {
    return { status: 0, data: { error: 'Could not reach the local server.' } };
  }
}

export async function api(path, body) {
  return (await request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) })).data;
}

export async function dlFile(f) {
  const dl = await fetch('/api/download?f=' + encodeURIComponent(f), { headers: { 'x-qtr-session': TOK } });
  if (!dl.ok) throw new Error('the download failed (' + dl.status + ')');
  const u = URL.createObjectURL(await dl.blob());
  const a = document.createElement('a');
  a.href = u;
  a.download = f;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}

// A reload drops every draft, cached page and in-flight response at once.
export function signout() {
  sessionStorage.removeItem('QTR_tok');
  TOK = null;
  location.reload();
}

export function humanize(id) {
  return String(id).split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

export function ago(at) {
  if (!at) return '';
  const s = Math.max(0, (Date.now() - Date.parse(at)) / 1000);
  if (s < 90) return 'just now';
  if (s < 5400) return Math.round(s / 60) + ' min ago';
  if (s < 129600) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' days ago';
}

export function isOwner() {
  return !!STATUS && ['master', 'owner'].includes(STATUS.viewer_clearance);
}

export function isManager() {
  return !!STATUS && ['admin', 'master', 'owner'].includes(STATUS.viewer_clearance);
}

// A hidden sample stays on disk and in administration, not in the workspace.
export function projectList() {
  return ((STATUS && STATUS.tree && STATUS.tree.projects) || []).filter((p) => !(p.example && p.lifecycle === 'archived'));
}

export function title(p) {
  return p.name || humanize(p.project_id);
}

export function touched(p) {
  return (p.resume && p.resume.at) || p.last_checkin_at || p.registered_at || '';
}

export function byRecent(list) {
  return [...list].sort((a, b) => String(touched(b)).localeCompare(String(touched(a))));
}

// The project to continue: latest checkpoint first, then check-in, then newest.
export function featured() {
  const open = projectList().filter((p) => !['archived', 'canceled', 'finished'].includes(p.lifecycle));
  const rank = (p) => (p.resume && p.resume.at ? 2 : p.last_checkin_at ? 1 : 0);
  // Real work always outranks the sample.
  return open.sort((a, b) => !!a.example - !!b.example || rank(b) - rank(a) || String(touched(b)).localeCompare(String(touched(a))))[0] || null;
}

export function projectRow(p) {
  const steps = p.deliverables || [];
  const done = steps.filter((d) => d.done).length;
  const state = p.checked_out_by ? 'Checked out by ' + p.checked_out_by
    : p.lifecycle && p.lifecycle !== 'active' ? humanize(p.lifecycle) : p.status_line || 'Ready';
  return '<button type="button" class="prow" data-open="' + esc(p.project_id) + '"><span class="folder">' + ICONS.folder + '</span>'
    + '<span><b>' + esc(title(p)) + (p.example ? ' <span class="chip">Example</span>' : '') + '</b><small>' + esc(p.description || p.status_line || p.project_id) + '</small></span>'
    + '<span class="progress"><small>' + (p.unavailable ? '<span class="bad">Folder unavailable</span>' : steps.length ? done + ' of ' + steps.length + ' steps' : esc(state)) + '</small>'
    + (steps.length ? '<span class="bar"><i style="width:' + Math.round((done / steps.length) * 100) + '%"></i></span>' : '') + '</span>'
    + '<small class="time">' + esc(ago(touched(p))) + '</small><span class="arrow">' + ICONS.arrow + '</span></button>';
}

export function heroHtml() {
  const p = featured();
  const art = '<div class="stub">' + ART + '</div>';
  if (!p && projectList().length) {
    return '<div class="ticket"><div class="ticket-main"><p class="eyebrow">' + ICONS.ticket + ' All wrapped up</p><h2>No active projects</h2>'
      + '<p class="next">Your finished, canceled and archived projects are still listed under Projects.</p>'
      + '<div class="actions"><button type="button" class="btn gold" data-page="projects">View projects</button></div></div>' + art + '</div>';
  }
  if (!p) {
    const can = STATUS.can_enroll || isManager();
    return '<div class="ticket"><div class="ticket-main"><p class="eyebrow">' + ICONS.ticket + ' No projects yet</p><h2>Pick up where you left off.</h2>'
      + '<p class="next">A Traveler carries your recorded decisions and next step to another agent or computer.</p>'
      + (can ? '<div class="actions">' + (STATUS.can_enroll ? '<button type="button" class="btn gold" data-add>Add project</button>' : '')
        + (isOwner() ? '<button type="button" class="btn outline" data-example>Try an example</button>' : '')
        + (isManager() ? '<button type="button" class="btn outline" data-page="travelers">Open traveler</button>' : '') + '</div>'
        : '<p class="label">Ask an owner or administrator to assign you to a project.</p>')
      + '</div>' + art + '</div>';
  }
  const r = p.resume || {};
  const next = r.next || (p.next_steps || [])[0] || '';
  const label = next ? 'Next step' : p.status_line ? 'Project status' : 'No next step recorded';
  const record = !next && isOwner() && !p.unavailable;
  const when = r.at ? 'Checkpoint ' + ago(r.at) : p.last_checkin_at ? 'Checked in ' + ago(p.last_checkin_at) : '';
  const cta = r.next ? 'Resume project' : record ? 'Set next step' : 'Open project';
  return '<div class="ticket"><div class="ticket-main"><p class="eyebrow">' + ICONS.ticket + ' Continue working <span class="when">' + esc(when) + '</span></p>'
    + '<h2>' + esc(title(p)) + (p.example ? ' <span class="chip">Example</span>' : '') + '</h2>'
    + '<p class="label">' + label + '</p><p class="next">' + esc(next || p.status_line || p.description || '') + '</p>'
    + (r.blocker ? '<span class="chip bad">Blocked: ' + esc(r.blocker) + '</span>' : '')
    + (p.unavailable ? '<span class="chip warn">Folder or saved context unavailable</span>' : '')
    + '<div class="actions"><button type="button" class="btn gold" data-open="' + esc(p.project_id) + '"' + (record ? ' data-record' : '') + '>' + cta + ' ' + ICONS.arrow + '</button>'
    + (r.has_brief ? '<button type="button" class="btn outline" data-copy="' + esc(p.project_id) + '">Copy agent brief</button>' : '') + '</div></div>'
    + art + '</div>'
    + (r.summary ? '<div class="strip"><span class="eyebrow">Last checkpoint</span><span>' + esc(r.summary) + '</span></div>' : '');
}

export function alertHtml(a) {
  return '<div class="notice' + (a.level === 'bad' ? ' bad' : '') + '"' + (a.level === 'bad' ? ' role="alert"' : '') + '><div>' + esc(a.text) + '</div></div>';
}

export function renderHome() {
  const alerts = (STATUS.operator && STATUS.operator.alerts) || [];
  const bad = alerts.filter((a) => a.level === 'bad');
  const rest = alerts.length - Math.min(bad.length, 2);
  paint($('homealerts'), bad.slice(0, 2).map(alertHtml).join('')
    + (rest ? '<p><button type="button" class="link" data-page="activity">' + rest + ' more item' + (rest > 1 ? 's' : '') + ' to review</button></p>' : ''));
  paint($('hero'), heroHtml());
  const shown = featured()?.project_id || '';
  if ($('heromsg').dataset.pid && $('heromsg').dataset.pid !== shown) clearCopy();
  const recent = byRecent(projectList()).slice(0, 4);
  paint($('recent'), recent.length
    ? '<div class="section-head"><h2>Recent projects</h2><button type="button" class="link" data-page="projects">View all ' + ICONS.arrow + '</button></div><div class="list">' + recent.map(projectRow).join('') + '</div>'
    : '');
}

export function matches() {
  const q = $('psearch').value.trim().toLowerCase();
  return byRecent(projectList()).filter((p) => [p.project_id, title(p), p.description, p.status_line].join(' ').toLowerCase().includes(q));
}

export function renderProjects(force) {
  const all = byRecent(projectList());
  const shown = matches();
  paint($('projects'), '<div class="list">' + (shown.map(projectRow).join('')
    || '<div class="empty">' + (all.length ? 'No project matches that search.' : 'No projects yet.') + '</div>') + '</div>', force);
  const known = new Set(all.map((p) => p.project_id));
  const only = (STATUS.projects || []).filter((p) => !known.has(p.project_id));
  paint($('launcheronly'), only.length
    ? '<div class="section-head"><h2>Launcher only</h2></div><div class="list">' + only.map((p) => '<div class="item"><span class="grow">' + esc(p.project_id) + '</span><span class="msg">launch manifest only - no workspace</span></div>').join('') + '</div>'
    : '', force);
}

export function renderActivity(force) {
  const o = STATUS.operator || {};
  paint($('allalerts'), (o.alerts || []).map(alertHtml).join(''), force);
  paint($('activity'), o.activity
    ? o.activity.map((e) => '<div class="item"><span class="mono">' + esc(e.ts.slice(5, 16).replace('T', ' ')) + 'Z</span><span class="grow" title="' + esc(e.action) + '"><b>' + esc(e.actor) + '</b> ' + esc(actionLabel(e.action)) + (e.target ? ' · ' + esc(e.target) : '') + '</span></div>').join('') || '<div class="empty">Nothing recorded yet.</div>'
    : '<div class="empty">The audit feed needs the view-changelog capability.</div>', force);
  const none = (t) => '<p class="msg">' + t + '</p>';
  paint($('tasks'), STATUS.tasks.map((t) => '<div class="item"><span class="grow">' + esc(t.name) + '</span><span class="chip' + (t.status === 'completed' ? ' ok' : ['blocked', 'failed'].includes(t.status) ? ' bad' : '') + '">' + esc(t.status) + '</span></div>').join('') || none('No tasks.'), force);
  paint($('threads'), STATUS.threads.map((t) => '<div class="item"><span class="mono grow">' + esc(t.thread_id) + '</span><span>' + esc(t.harness) + '</span><span class="chip">' + esc(t.state) + '</span></div>').join('') || none('No threads.'), force);
  paint($('integrity'), '<p class="' + (STATUS.audit_ok ? '' : 'bad') + '">Audit chain: ' + (STATUS.audit_ok ? 'intact (' + esc(STATUS.audit_checked) + ' entries)' : 'BROKEN at seq ' + esc(STATUS.first_bad)) + '</p>'
    + none('Events dropped: ' + esc(STATUS.dropped) + ' · metrics: ' + esc(STATUS.metrics_total) + ' entries'), force);
  paint($('events'), STATUS.lines.map((l) => '<div class="item">' + esc(l) + '</div>').join('') || none('Quiet.'), force);
}

export function renderShell() {
  const role = STATUS.viewer_clearance;
  $('whoname').textContent = STATUS.viewer_id;
  $('whoname').title = STATUS.viewer_id;
  $('whorole').textContent = role;
  $('avatar').textContent = STATUS.viewer_id.slice(0, 2);
  $('today').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const o = STATUS.operator || {};
  const q = STATUS.queues || {};
  const allowed = {
    travelers: isManager(), usage: !!(q.roster || (q.spend && q.spend.length)),
    access: !!o.access, locker: !!o.locker, admin: isManager(),
  };
  document.querySelectorAll('#railnav [data-page]').forEach((b) => { b.hidden = allowed[b.dataset.page] === false; });
  $('managebtn').parentElement.hidden = !['usage', 'access', 'locker', 'admin'].some((k) => allowed[k]);
  document.querySelectorAll('[data-add]').forEach((b) => { b.hidden = !STATUS.can_enroll; });
  document.querySelectorAll('[data-example]').forEach((b) => { b.hidden = !isOwner(); });
  $('actform').hidden = !q.subscription;
  $('reportcard').hidden = !isOwner();
  $('h-open').hidden = !isManager();
  $('createcard').hidden = !isOwner();
  const none = !projectList().length;
  document.querySelector('#view-home .actions').hidden = none;
  $('tpick').hidden = none;
  $('tempty').hidden = !none;
}

export function render(force) {
  renderShell();
  renderHome();
  renderProjects(force);
  renderActivity(force);
  renderQueues(STATUS.queues, force);
  renderManage(STATUS, force);
  const options = byRecent(projectList()).map((p) => '<option value="' + esc(p.project_id) + '">' + esc(title(p)) + (p.unavailable ? ' (folder unavailable)' : '') + '</option>').join('');
  const last = $('tproject').value;
  if (paint($('tproject'), options, force) && projectList().some((p) => p.project_id === last)) $('tproject').value = last;
}

export function showMenu(open) {
  $('rail').classList.toggle('open', open);
  $('menubtn').setAttribute('aria-expanded', String(open));
}

export function showManage(open) {
  $('managenav').hidden = !open;
  $('managebtn').setAttribute('aria-expanded', String(open));
}

export function go(page, quiet) {
  if (page !== 'project') NAVSEQ++;
  const changed = PAGE !== page;
  PAGE = page;
  document.querySelectorAll('.view').forEach((v) => { v.hidden = v.id !== (page === 'project' ? 'root' : 'view-' + page); });
  const section = page === 'project' || page === 'add' ? 'projects' : page;
  document.querySelectorAll('#railnav [data-page]').forEach((b) => {
    if (b.dataset.page === section) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  if (['usage', 'access', 'locker', 'admin'].includes(page)) showManage(true);
  showMenu(false);
  if (changed) {
    const shown = document.querySelector('.view:not([hidden])');
    shown.classList.remove('enter');
    void shown.offsetWidth;
    shown.classList.add('enter');
    window.scrollTo(0, 0);
  }
  // A new page or project moves focus to its heading; polling never does.
  const key = page === 'project' ? 'project:' + $('root').dataset.pid : page;
  const heading = document.querySelector('.view:not([hidden]) .page-title');
  if (heading) {
    document.title = heading.textContent + ' | Quittary';
    if (key !== SHOWN && !quiet) heading.focus({ preventScroll: true });
  }
  SHOWN = key;
}

export function addProject(path, id, goal) {
  go('add');
  if (path) {
    $('a-path').value = path;
    $('a-id').value = id || '';
    $('a-goal').value = goal || '';
    $('a-id').typed = !!id;
  }
  $('a-path').focus();
}

export function slugFrom(path) {
  return (String(path).split(/[\\/]/).filter(Boolean).pop() || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

export async function load(force) {
  if (!TOK) return showSignin();
  const token = TOK;
  const seq = ++LOADSEQ;
  // A forced repaint stays owed even if a newer request replaces this one.
  FORCE = FORCE || force === true;
  LOADING++;
  const { status, data } = await request('/api/status');
  LOADING--;
  if (token !== TOK || seq !== LOADSEQ) return;
  if (status === 401) return signout();
  if (data.needs_setup) return showSignin();
  if (data.error) {
    if (!STATUS) $('boot').textContent = data.error;
    $('offline').firstElementChild.textContent = data.error;
    $('offline').hidden = false;
    return;
  }
  $('offline').hidden = true;
  STATUS = data;
  render(FORCE);
  FORCE = false;
  if ($('shell').hidden) {
    $('boot').hidden = true;
    $('signin').hidden = true;
    $('shell').hidden = false;
    go('home');
  }
}

export async function showSignin() {
  const { data } = await request('/api/status');
  $('boot').hidden = true;
  $('signin').hidden = false;
  document.title = 'Sign in | Quittary';
  $('loginform').hidden = !!data.needs_setup;
  $('setupbox').hidden = !data.needs_setup;
  if (!data.needs_setup) $('lu').focus();
}

export async function login(event) {
  event.preventDefault();
  $('lmsg').textContent = '';
  const r = await api('/api/auth', { user_id: $('lu').value, password: $('lp').value, second_factor: $('lf').value.trim() || undefined });
  if (!r.token) { $('lmsg').textContent = r.error || 'Sign-in failed.'; return; }
  TOK = r.token;
  sessionStorage.setItem('QTR_tok', TOK);
  $('lp').value = '';
  $('lf').value = '';
  load();
}

export function onClick(event) {
  const b = event.target.closest('button');
  if (!b) return;
  if (b.dataset.open) openFrom(b);
  else if (b.dataset.page) go(b.dataset.page);
  else if (b.hasAttribute('data-add')) addProject();
  else if (b.hasAttribute('data-example')) tryExample(b);
  else if (b.dataset.copy) copyHeroBrief(b.dataset.copy);
  else if (b.dataset.url) window.open(b.dataset.url, '_blank', 'noopener');
}

export async function openFrom(button) {
  const record = button.hasAttribute('data-record');
  await openProject(button.dataset.open);
  const panel = $('d-check');
  if (record && PAGE === 'project' && panel) {
    panel.open = true;
    $('k-summary').focus();
  }
}

export async function tryExample(button) {
  const seq = NAVSEQ;
  button.disabled = true;
  const r = await api('/api/admin/example', {});
  button.disabled = false;
  const failed = r.project_id ? '' : r.error || 'The example could not be created.';
  $('heromsg').textContent = failed;
  $('examplemsg').textContent = failed;
  if (failed) return;
  await load(true);
  // Someone who moved on meanwhile is not pulled back.
  if (NAVSEQ === seq) openProject(r.project_id);
}

export function onKey(e) {
  if (e.key === 'Escape' && $('rail').classList.contains('open')) { showMenu(false); $('menubtn').focus(); return; }
  if ($('shell').hidden) return;
  const search = $('psearch');
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (PAGE !== 'projects') RETURN = { page: PAGE, focus: document.activeElement };
    go('projects', true);
    search.focus();
    search.select();
  } else if (document.activeElement !== search) return;
  else if (e.key === 'Enter') {
    const first = matches()[0];
    if (first) openProject(first.project_id);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    if (search.value) { search.value = ''; renderProjects(true); }
    else if (RETURN) { go(RETURN.page, true); RETURN.focus?.focus(); RETURN = null; }
  }
}

export function clearCopy() {
  $('heromsg').textContent = '';
  delete $('heromsg').dataset.pid;
  $('herofallback').value = '';
  $('herofallback').hidden = true;
}

export async function copyHeroBrief(pid) {
  clearCopy();
  const seq = ++COPYSEQ;
  $('heromsg').dataset.pid = pid;
  $('heromsg').textContent = 'Preparing the brief...';
  const { data } = await request('/api/project?id=' + encodeURIComponent(pid));
  if (seq !== COPYSEQ || featured()?.project_id !== pid) return;
  const c = data.continuation;
  if (!c || c.error) { $('heromsg').textContent = (c && c.error) || data.error || 'No brief available.'; return; }
  copyText(c.brief, $('heromsg'), $('herofallback'));
}

export async function submitProject(event) {
  event.preventDefault();
  const id = $('a-id').value.trim();
  $('a-msg').textContent = '';
  if (projectList().some((p) => p.project_id === id)) { $('a-msg').textContent = 'A project with this ID is already enrolled.'; return; }
  const button = event.target.querySelector('[type=submit]');
  button.disabled = true;
  const r = await api('/api/admin/enroll', {
    project_id: id, canonical_root: $('a-path').value.trim(), name: $('a-name').value.trim(),
    required_clearance: $('a-clearance').value, objective: $('a-goal').value.trim(),
  });
  button.disabled = false;
  if (!r.project_id) { $('a-msg').textContent = r.error || 'The project could not be added.'; return; }
  event.target.reset();
  $('a-id').typed = false;
  clean(event.target);
  await load(true);
  if (PAGE !== 'add') return;
  await openProject(r.project_id);
  if (r.warning && $('pmsg')) $('pmsg').textContent = r.warning;
}

export async function scanFolder(event) {
  event.preventDefault();
  const out = $('dresults');
  out.innerHTML = '<p class="msg">Scanning...</p>';
  const r = await api('/api/admin/discover', { path: $('dpath').value });
  if (r.error) { out.innerHTML = '<p class="msg bad">' + esc(r.error) + '</p>'; return; }
  out.innerHTML = r.candidates.map((c, i) => '<div class="item"><span class="grow"><b>' + esc(c.suggested_id || c.dir) + '</b> <span class="chip">' + esc(c.confidence) + '</span>'
    + '<span class="mono" style="display:block">' + esc(c.dir) + '</span><span class="msg">' + esc(c.signals.join(', ')) + (c.active ? ' · active' : ' · idle') + (c.goal ? ' · goal: ' + esc(c.goal) : '') + '</span>'
    + (c.exposure && c.exposure.secrets_found ? '<span class="msg warn" style="display:block">' + esc(c.exposure.secrets_found) + ' secret-shaped path(s), proposed restricted</span>' : '') + '</span>'
    + (c.confidence !== 'managed' && STATUS.can_enroll ? '<button type="button" class="btn small" data-found="' + i + '">Use this folder</button>' : '') + '</div>').join('')
    || '<p class="msg">No project-shaped folders found.</p>';
  out.querySelectorAll('[data-found]').forEach((b) => {
    const c = r.candidates[b.dataset.found];
    b.onclick = () => addProject(c.dir, c.suggested_id, c.goal);
  });
}

export function boot() {
  document.addEventListener('click', onClick);
  document.addEventListener('input', (e) => {
    if (e.target.matches('input,textarea,select') && !e.target.closest('[data-nodirty],#signin')) e.target.setAttribute('data-dirty', '');
  });
  document.addEventListener('keydown', onKey);
  $('loginform').onsubmit = login;
  $('setupbox').onsubmit = (e) => e.preventDefault();
  $('signoutbtn').onclick = signout;
  $('menubtn').onclick = () => showMenu(!$('rail').classList.contains('open'));
  $('managebtn').onclick = () => showManage($('managenav').hidden);
  $('psearch').oninput = () => renderProjects(true);
  $('h-open').onclick = () => { go('travelers'); $('impfile').focus(); };
  $('impbtn').onclick = () => impbundle();
  $('impfile').onchange = () => { $('impstage').textContent = ''; $('impmsg').textContent = ''; };
  $('tnext').onclick = async () => {
    const pid = $('tproject').value;
    if (!pid) return;
    await openProject(pid);
    const move = $('d-move');
    if (move && PAGE === 'project') { move.open = true; move.scrollIntoView({ block: 'center' }); $('tgo').focus(); }
  };
  $('addform').onsubmit = submitProject;
  $('scanform').onsubmit = scanFolder;
  $('a-path').addEventListener('input', () => {
    if (!$('a-id').typed) $('a-id').value = slugFrom($('a-path').value);
  });
  $('a-id').addEventListener('input', () => { $('a-id').typed = !!$('a-id').value; });
  wireManage();
  load();
  setInterval(() => { if (TOK && !LOADING && !$('shell').hidden) load(); }, 5000);
}

export const WORKSPACE_CLIENT = [
  $, esc, paint, clean, request, api, dlFile, signout, humanize, ago, isOwner, isManager, projectList, title, touched, byRecent,
  featured, projectRow, heroHtml, alertHtml, renderHome, matches, renderProjects, renderActivity, renderShell, render, showMenu,
  showManage, go, addProject, slugFrom, load, showSignin, login, onClick, openFrom, tryExample, onKey, clearCopy, copyHeroBrief, submitProject, scanFolder, boot,
].map(String).join('\n');
