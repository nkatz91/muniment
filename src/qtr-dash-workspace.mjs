// qtr-dash-workspace.mjs - the dashboard shell, sign-in, home, projects,
// travelers, activity and add-project pages. The markup is built here; the
// browser functions are inlined by qtr-serve.mjs from their own source, so
// they use page globals (ICONS, ART, TOK, STATUS, PAGE, NAVSEQ, KEPT).
/* global stopFileCheck, wireIntake, ICONS, ART, TOK, STATUS, PAGE, NAVSEQ, KEPT, LOADSEQ, LOADING, FORCE, SHOWN, RETURN, openProject, actionLabel, renderManage, renderQueues, renderSecurity, wireSecurity, clearSecurity */
/* eslint-disable no-global-assign */

import { readFileSync } from 'node:fs';
import { intakePanel } from './qtr-dash-intake.mjs';
import { SECURITY_HTML } from './qtr-dash-security.mjs';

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
<h1>Sign in</h1>
<label for="lu">Username</label><input id="lu" autocomplete="username" required>
<label for="lp">Password</label><input id="lp" type="password" autocomplete="current-password" required>
<label for="lf">Authentication code <span class="msg">(only if two-factor is on)</span></label><input id="lf" autocomplete="one-time-code">
<button type="submit" class="btn gold">Sign in</button>
<p id="lmsg" class="msg bad" role="alert"></p>
<p id="loginstatus" class="msg" role="status"></p>
<button type="button" class="btn" id="forgot" hidden>Forgot password?</button>
</form>
<div class="feedback-invite">
<p><b>New here?</b> How was your first experience with Quittary? <b>Returning?</b> What brought you back?</p>
<button type="button" class="link" data-feedback aria-haspopup="dialog">Share feedback</button>
</div>
<form id="ownerreset" hidden autocomplete="off">
<h1>Reset owner password</h1>
<p class="msg">Switch to the Quittary Dashboard terminal for this page. Type <b>recover</b> and press Enter. Paste the code below within five minutes. You can request another code if you need more time. Never share it.</p>
<label for="rcode">One-time reset code</label><input id="rcode" type="password" required autocomplete="off" maxlength="64">
<label for="rpass">New password</label><input id="rpass" type="password" aria-describedby="resethelp" autocomplete="new-password" minlength="8" maxlength="256" required>
<label for="rconfirm">Confirm new password</label><input id="rconfirm" type="password" autocomplete="new-password" minlength="8" maxlength="256" required>
<p id="resethelp" class="msg">Use at least 8 characters. This signs the owner out on all devices. Two-factor authentication stays on if enabled.</p>
<p id="rmsg" class="msg bad" role="alert"></p>
<button type="submit" class="btn gold">Reset password</button>
<button type="button" class="btn" id="cancelreset">Back to sign in</button>
</form>
<form id="setupbox" hidden><h1 style="margin-top:12px">Set up this folder</h1>
<p class="lead">No administrator exists yet. Run <code>qtr init</code> in this workspace from an interactive terminal and complete the administrator prompts, then reload. If you used the installer, restart it.</p></form>
</main></div>
<dialog id="feedback" class="feedback-box" aria-labelledby="feedback-title" aria-describedby="feedback-intro" data-nodirty>
<p class="eyebrow">Quittary &middot; Optional</p>
<h2 id="feedback-title">How did it go?</h2>
<p id="feedback-intro">What worked, what got in your way, or what brought you back? If a Traveler helped, we&rsquo;d love to hear how.</p>
<label for="feedback-note">Your comment (up to 500 characters)</label>
<textarea id="feedback-note" rows="5" maxlength="500" autofocus autocomplete="off" spellcheck="false" aria-describedby="feedback-privacy"></textarea>
<p class="msg" id="feedback-privacy">Leave out passwords, codes and private project details. Quittary doesn&rsquo;t save this comment. Closing this box clears it.</p>
<p>Send feedback to <b>support@quittary.dev</b>. We&rsquo;ll see your email address if you send it. We won&rsquo;t publish your story without permission.</p>
<div class="row">
<button type="button" class="btn gold" id="feedback-copy">Copy comment</button>
<button type="button" class="btn" id="feedback-draft">Draft in default mail app</button>
</div>
<p class="msg" id="feedback-status" role="status"></p>
<p class="msg" id="feedback-webmail">Using webmail? Copy your comment, then paste it into a new draft. These buttons open a new tab with only the address and subject filled in.</p>
<div class="row">
<button type="button" class="btn" id="feedback-gmail" aria-describedby="feedback-webmail">Gmail <span aria-hidden="true">&nearr;</span></button>
<button type="button" class="btn" id="feedback-outlook" aria-describedby="feedback-webmail">Outlook.com <span aria-hidden="true">&nearr;</span></button>
<button type="button" class="link" id="feedback-close">Close and clear</button>
</div>
</dialog>`;

const appVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
export const SHELL_HTML = `<div id="shell" class="shell" hidden>
<a class="skip" href="#main">Skip to content</a>
<aside class="rail" id="rail">
<div class="brand">${LOGO}<span>Quittary</span></div>
<button type="button" class="iconbtn menu-toggle" id="menubtn" aria-expanded="false" aria-controls="railnav" aria-label="Menu">${ICONS.menu}</button>
<div id="railnav">
<nav aria-label="Workspace">${[['home', 'Home', 'home'], ['projects', 'Projects', 'folder'], ['travelers', 'Travelers', 'ticket'], ['activity', 'Activity', 'clock'], ['security', 'Security', 'settings']].map(navButton).join('')}</nav>
<div class="manage"><button type="button" class="navbtn" id="managebtn" aria-expanded="false" aria-controls="managenav"><span>Manage</span>${ICONS.chevron}</button>
<nav id="managenav" aria-label="Manage" hidden>${[['usage', 'Usage', 'chart'], ['access', 'People &amp; access', 'people'], ['locker', 'Tools and permissions', 'box'], ['admin', 'Administration', 'settings']].map(navButton).join('')}</nav></div>
<div class="release-info"><span>Quittary <b id="appversion">${appVersion}</b></span>
<button type="button" id="checkversion" aria-describedby="versionnote" title="Contact the public npm registry only when clicked">Check for updates</button>
<small id="versionnote" role="status"></small>
<button type="button" id="installupdate" hidden>Install update</button>
<div id="installresult" role="status"></div>
<details id="updateguide" hidden><summary>Manual update instructions</summary><p>Save drafts. Stop the dashboard and back up the workspace, including state and metrics. Keep the original project folders. In the original workspace, with Node 22+ and npm, run:</p><code id="updatecmd"></code><p>Use this command for future launches. Check your projects and latest checkpoint. To roll back, stop it and use the previous launcher. Never run init to update.</p><span id="updatedocs"></span></details></div>
<p class="keyhint"><kbd>Ctrl</kbd> <kbd>K</kbd> find a project</p>
<div class="who"><span class="avatar" id="avatar"></span><div><b id="whoname"></b><small id="whorole"></small></div>
<button type="button" class="iconbtn" id="signoutbtn" aria-label="Sign out" title="Sign out">${ICONS.out}</button></div>
</div></aside>
<main class="workspace" id="main" tabindex="-1">
<div id="offline" class="notice bad" role="alert" hidden><div></div></div>
<div id="openstatus" class="notice plain" role="status" aria-live="polite" hidden style="position:fixed;bottom:16px;right:16px;max-width:min(380px,calc(100vw - 32px));z-index:10;pointer-events:none;margin:0"><div><span></span><progress aria-label="Opening project"></progress></div></div>
${view('home', `${head('<span id="today"></span>', 'Your workspace', `<div class="actions"><button type="button" class="btn outline" id="h-open">${ICONS.upload} Open traveler</button><button type="button" class="btn dark" data-add>${ICONS.plus} Add project</button></div>`)}
<div id="homealerts"></div><div id="hero"></div><p id="heromsg" class="msg" role="status"></p>
<div id="recent"></div>
<button type="button" class="link" data-feedback aria-haspopup="dialog">Share feedback about Quittary</button>`)}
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
<div id="tempty" hidden><p class="msg">There is no project to pack yet.</p><div class="row"><button type="button" class="btn dark" data-add>Add project</button></div></div></div>
<button type="button" class="link" data-feedback aria-haspopup="dialog">Tell us how your Traveler handoff went</button>`)}
${view('activity', `${head('Signed audit trail', 'Activity')}
<div id="allalerts"></div><div class="list" id="activity"></div>
<div class="section-head"><h2>Records</h2></div>
${fold('queues', 'Pending queues')}${fold('tasks', 'Tasks')}${fold('threads', 'Threads')}${fold('integrity', 'Audit integrity')}${fold('events', 'Event log')}`)}
${view('usage', `${head('Plan, people and spend', 'Usage')}<p id="usagemsg" class="msg" role="status"></p><div class="card" id="seats"></div>
<form class="card" id="actform" hidden><h2>Activate a purchase</h2><p class="lead">Individual local use needs no purchase. Activating or re-checking an existing purchase sends the serial to quittary.dev. New paid plans are paused.</p>
<label for="actserial">Purchase serial</label><input id="actserial" type="password" autocomplete="off" spellcheck="false">
<div class="row"><button type="submit" class="btn dark">Activate</button><button type="button" class="btn" id="actcheck">Re-check current purchase</button><span id="actmsg" class="msg" role="status"></span></div></form>
<div class="card" id="reportcard" hidden><h2>Portfolio report · Pro</h2><p class="lead">State, progress, last checkpoint, blocker and next action for every project. For your workspace, not a client delivery.</p>
<div class="row"><button type="button" class="btn" id="repcopy">Copy report</button><button type="button" class="btn" id="repsave">Download .md</button><span id="repmsg" class="msg" role="status"></span></div>
<textarea id="repfallback" rows="10" readonly hidden aria-label="Portfolio report to copy"></textarea></div>
<div id="usage"></div>`)}
${view('access', `${head('Who is in what', 'People &amp; access')}<div id="access"></div>`)}
${SECURITY_HTML}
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
${intakePanel('new')}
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
  const opts = { ...(options || {}) };
  const timeout = opts.timeout;
  delete opts.timeout;
  let timer = null;
  let ac = null;
  if (timeout && typeof AbortController !== 'undefined' && !opts.signal) {
    ac = new AbortController();
    opts.signal = ac.signal;
    timer = setTimeout(() => ac.abort(), timeout);
  }
  try {
    const r = await fetch(path, { ...opts, headers: { 'x-qtr-session': TOK || '', ...(opts.headers || {}) } });
    try {
      return { status: r.status, data: await r.json() };
    } catch (err) {
      if ((err && err.name === 'AbortError') || (ac && ac.signal.aborted)) {
        return { status: 0, timeout: true, data: { error: 'Request timed out.' } };
      }
      return { status: r.status, invalid: true, data: { error: 'Invalid response.' } };
    }
  } catch (err) {
    if ((err && err.name === 'AbortError') || (ac && ac.signal.aborted)) {
      return { status: 0, timeout: true, data: { error: 'Request timed out.' } };
    }
    return { status: 0, data: { error: 'Could not reach the local server.' } };
  } finally {
    if (timer) clearTimeout(timer);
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
  stopFileCheck();
  if (TOK) void request('/api/admin/mcp', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'signout' }) });
  sessionStorage.removeItem('QTR_tok');
  TOK = null;
  clearSecurity();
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
  return [p.resume?.at, p.resume?.task_at, p.last_checkin_at].filter((t) => Number.isFinite(Date.parse(t))).sort((a, b) => Date.parse(b) - Date.parse(a))[0]
    || (Number.isFinite(Date.parse(p.registered_at)) ? p.registered_at : '');
}

export function byRecent(list) {
  return [...list].sort((a, b) => (Date.parse(touched(b)) || 0) - (Date.parse(touched(a)) || 0) || a.project_id.localeCompare(b.project_id));
}

export function closedProject(p) {
  return ['archived', 'canceled', 'finished'].includes(p.lifecycle);
}

// Only what waits on a person. A recorded blocker alone may not.
export function cardReasons(p, queues) {
  if (closedProject(p)) return [];
  const reasons = [...(p.resume?.attention || [])];
  for (const [key, label] of [['scope_pending', 'Scope change pending'], ['tool_requests', 'Tool request pending'], ['moderation_pending', 'Comment awaiting review']]) {
    for (const r of queues?.[key] || []) if (r.project_id === p.project_id) reasons.push(label);
  }
  return reasons;
}

export function boardGroups(list, queues) {
  const groups = ['Needs your input', 'Other projects', 'Examples', 'Closed projects'].map((label) => ({ label, items: [] }));
  for (const p of byRecent(list)) {
    const reasons = cardReasons(p, queues);
    const i = closedProject(p) ? 3 : p.example ? 2 : reasons.length ? 0 : 1;
    groups[i].items.push({ p, reasons });
  }
  if (!groups[0].items.length) groups[1].label = 'Projects';
  return groups.filter((g) => g.items.length);
}

// Share of the checklist that is checked off: every step counts the same, and
// only a finished list reads 100%. No checklist means unknown, not 0%.
export function projectProgress(steps) {
  const total = steps.length;
  const done = steps.filter((s) => s.done === true).length;
  const percent = total ? Math.min(done === total ? 100 : 99, Math.round(100 * done / total)) : null;
  const label = total ? done + ' of ' + total + (total === 1 ? ' step' : ' steps') + ' done' : 'No steps yet';
  const value = total ? percent + '%' : '&mdash;';
  const ring = '<span class="completion' + (total ? '' : ' untracked') + '" title="' + label + '">'
    + '<svg aria-hidden="true" focusable="false" viewBox="0 0 48 48">'
    + '<circle class="ring-track" cx="24" cy="24" r="21" />'
    + (done ? '<circle class="ring-value" cx="24" cy="24" r="21" pathLength="100" stroke-dasharray="' + (100 * done / total) + ' 100" transform="rotate(-90 24 24)" />' : '')
    + '</svg><span' + (total ? '' : ' aria-hidden="true"') + '>' + value + '</span></span>';
  return { ring, label };
}

// The whole card opens the project, so it holds no other controls.
export function projectCard({ p, reasons }) {
  const progress = projectProgress(p.deliverables || []);
  const r = p.resume || {};
  const state = p.checked_out_by ? 'Checked out by ' + p.checked_out_by
    : p.lifecycle && p.lifecycle !== 'active' ? humanize(p.lifecycle) : reasons.length ? 'Needs your input' : 'Active';
  const line = reasons.length ? reasons[0] + (reasons.length > 1 ? ' + ' + (reasons.length - 1) + ' more' : '')
    : r.blocker ? 'Blocked: ' + r.blocker
      : r.next || (p.next_steps || [])[0] || p.status_line || p.description || 'No next step recorded';
  return '<button type="button" class="project-card' + (reasons.length ? ' attention' : '') + '" data-open="' + esc(p.project_id) + '">'
    + '<span class="card-heading"><span class="card-name"><span class="card-label">' + esc(state) + '</span>'
    + '<span class="card-title">' + esc(title(p)) + (p.example ? ' <span class="chip">Example</span>' : '') + '</span></span>' + progress.ring + '</span>'
    + '<span class="card-line">' + esc(line) + '</span>'
    + (p.unavailable ? '<span class="chip warn">Folder or saved context unavailable</span>' : '')
    + '<span class="card-steps">' + progress.label + '</span>'
    + '<span class="card-foot"><span class="time">' + esc(ago(touched(p)) || 'No activity') + '</span><span class="arrow">' + ICONS.arrow + '</span></span></button>';
}

// The open project keeps its card's ring and lists every reason behind it.
export function progressSummary(p, queues) {
  if (!p) return '';
  const steps = p.deliverables || [];
  const reasons = cardReasons(p, queues);
  if (!steps.length && !reasons.length) return '';
  const progress = projectProgress(steps);
  const counts = new Map();
  for (const reason of reasons) counts.set(reason, (counts.get(reason) || 0) + 1);
  const holds = [...counts].map(([reason, n]) => '<li>' + esc(n > 1 ? reason + ' (' + n + ')' : reason) + '</li>').join('');
  return '<section class="project-summary' + (reasons.length ? ' attention' : '') + '" aria-label="Project progress">'
    + '<div class="summary-count">' + progress.ring + '<div><span class="eyebrow">Project steps</span><div>' + progress.label + '</div></div></div>'
    + (holds ? '<div class="summary-holds"><b>Needs your input</b><ul>' + holds + '</ul></div>' : '')
    + '</section>';
}

export function boardHtml(groups) {
  return groups.map((g) => '<section class="board-group"><div class="section-head"><h2>' + esc(g.label) + '</h2><span class="msg">' + g.items.length + '</span></div>'
    + '<div class="project-grid">' + g.items.map(projectCard).join('') + '</div></section>').join('');
}

// Shown only when there is no project card to lead with.
export function heroHtml() {
  const all = projectList();
  if (all.some((p) => !closedProject(p))) return '';
  const art = '<div class="stub">' + ART + '</div>';
  if (all.length) {
    return '<div class="ticket"><div class="ticket-main"><p class="eyebrow">' + ICONS.ticket + ' All wrapped up</p><h2>No active projects</h2>'
      + '<p class="next">Your finished, canceled and archived projects are still listed under Projects.</p>'
      + '<div class="actions"><button type="button" class="btn gold" data-page="projects">View projects</button></div></div>' + art + '</div>';
  }
  const can = STATUS.can_enroll || isManager();
  return '<div class="ticket"><div class="ticket-main"><p class="eyebrow">' + ICONS.ticket + ' No projects yet</p><h2>Pick up where you left off.</h2>'
    + '<p class="next">A Traveler carries your recorded decisions and next step to another agent or computer.</p>'
    + (can ? '<div class="actions">' + (STATUS.can_enroll ? '<button type="button" class="btn gold" data-add>Add project</button>' : '')
      + (isOwner() ? '<button type="button" class="btn outline" data-example>Try an example</button>' : '')
      + (isManager() ? '<button type="button" class="btn outline" data-page="travelers">Open traveler</button>' : '') + '</div>'
      : '<p class="label">Ask an owner or administrator to assign you to a project.</p>')
    + '</div>' + art + '</div>';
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
  paint($('recent'), boardHtml(boardGroups(projectList().filter((p) => !closedProject(p)), STATUS.queues)));
}

// In the order the board shows them, so Enter opens the first card.
export function matches() {
  const q = $('psearch').value.trim().toLowerCase();
  const found = projectList().filter((p) => [p.project_id, title(p), p.description, p.status_line].join(' ').toLowerCase().includes(q));
  return boardGroups(found, STATUS.queues).flatMap((g) => g.items.map((x) => x.p));
}

export function renderProjects(force) {
  const all = projectList();
  paint($('projects'), boardHtml(boardGroups(matches(), STATUS.queues))
    || '<div class="list"><div class="empty">' + (all.length ? 'No project matches that search.' : 'No projects yet.') + '</div></div>', force);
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
  paint($('integrity'), STATUS.audit_ok === undefined ? '' : '<p class="' + (STATUS.audit_ok ? '' : 'bad') + '">Audit chain: ' + (STATUS.audit_ok ? 'intact (' + esc(STATUS.audit_checked) + ' entries)' : 'BROKEN at seq ' + esc(STATUS.first_bad)) + '</p>'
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
    access: !!o.access, locker: !!o.locker, admin: isManager(), security: !!STATUS.security?.human,
  };
  document.querySelectorAll('#railnav [data-page]').forEach((b) => { b.hidden = allowed[b.dataset.page] === false; });
  $('managebtn').parentElement.hidden = !['usage', 'access', 'locker', 'admin'].some((k) => allowed[k]);
  document.querySelectorAll('[data-add]').forEach((b) => { b.hidden = !STATUS.can_enroll; });
  document.querySelectorAll('[data-example]').forEach((b) => { b.hidden = !isOwner(); });
  $('actform').hidden = !q.subscription;
  $('reportcard').hidden = !isOwner();
  $('h-open').hidden = !isManager();
  $('createcard').hidden = !isOwner();
  $('intake-new').hidden = !isOwner();
  const none = !projectList().length;
  document.querySelector('#view-home .actions').hidden = none;
  $('tpick').hidden = none;
  $('tempty').hidden = !none;
}

export function render(force) {
  renderShell();
  if (STATUS.security) renderSecurity();
  renderHome();
  renderProjects(force);
  if (PAGE === 'project') {
    const current = projectList().find((p) => p.project_id === $('root').dataset.pid);
    paint($('project-summary'), progressSummary(current, STATUS.queues));
  }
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

export function clearOpenStatus() {
  const el = $('openstatus');
  if (!el) return;
  if (el._timer) { clearTimeout(el._timer); el._timer = null; }
  el.hidden = true;
  if (el.querySelector('span')) el.querySelector('span').textContent = '';
}

export function startOpenStatus(seq) {
  const el = $('openstatus');
  if (!el) return;
  clearOpenStatus();
  if (el.querySelector('span')) el.querySelector('span').textContent = 'Opening project...';
  el.hidden = false;
  el._timer = setTimeout(() => {
    el._timer = null;
    if (seq !== NAVSEQ || el.hidden) return;
    if (el.querySelector('span')) el.querySelector('span').textContent = 'Still loading the project record...';
  }, 1200);
}

export function go(page, quiet) {
  if (PAGE === 'security' && page !== PAGE && !$('view-security').canLeave()) return;
  if (page !== 'project') { stopFileCheck(); NAVSEQ++; clearOpenStatus(); }
  const changed = PAGE !== page;
  if (PAGE === 'security' && changed) $('view-security').cancelSetup();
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
  const rootEl = $('root');
  const key = page === 'project' ? 'project:' + rootEl.dataset.pid + (rootEl.dataset.openState ? ':' + rootEl.dataset.openState : '') : page;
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
    $('intake-new').intakeReset?.();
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
  stopFileCheck();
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
  $('lmsg').textContent = $('loginstatus').textContent = '';
  const r = await api('/api/auth', { user_id: $('lu').value, password: $('lp').value, second_factor: $('lf').value.trim() || undefined });
  if (!r.token) { $('lmsg').textContent = r.error || 'Sign-in failed.'; return; }
  TOK = r.token;
  sessionStorage.setItem('QTR_tok', TOK);
  $('lp').value = '';
  $('lf').value = '';
  load();
}

export async function checkVersion() {
  const button = $('checkversion'), note = $('versionnote');
  const install = $('installupdate'); install.hidden = true; install.onclick = null;
  $('updateguide').hidden = true; $('updatecmd').textContent = '';
  button.disabled = true;
  note.textContent = 'Checking npm...';
  try {
    const r = await fetch('https://registry.npmjs.org/quittary/latest', { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw Error();
    const { name, version } = await r.json();
    const current = $('appversion').textContent;
    if (name !== 'quittary' || ![current, version].every(v => typeof v === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v))) throw Error();
    const parts = current.split('.').map(Number);
    const delta = version.split('.').map((n, i) => Number(n) - parts[i]).find(n => n !== 0);
    note.textContent = delta > 0 ? 'Version ' + version + ' available. ' : delta < 0 ? 'Installed build is ahead of npm.' : 'Up to date. Latest public version: ' + version + '.';
    if (!(delta < 0) && isOwner() && STATUS?.viewer_clearance === 'owner' && location.hostname === '127.0.0.1') {
      install.textContent = delta > 0 ? 'Install update' : 'Install a local copy';
      install.hidden = false;
      install.onclick = () => installUpdate(version);
    }
    if (delta > 0) {
      if (isOwner()) {
        $('updatecmd').textContent = 'npx --prefix . --ignore-scripts quittary@' + version + ' serve --existing --open --port ' + location.port;
        $('updateguide').hidden = false;
        const docs = document.createElement('a');
        docs.href = 'https://quittary.com/travelers#update';
        docs.target = '_blank';
        docs.rel = 'noreferrer';
        docs.textContent = 'Desktop update instructions';
        $('updatedocs').replaceChildren(docs);
      }
      const a = document.createElement('a');
      a.href = 'https://github.com/quittary/quittary/releases'; a.target = '_blank'; a.rel = 'noreferrer'; a.textContent = 'Release notes'; note.append(a);
    }
  } catch { note.textContent = 'Unable to check for updates.'; }
  finally { button.disabled = false; }
}

export async function installUpdate(version) {
  if (!confirm('Install Quittary ' + version + ' on this computer? This downloads from npm, backs up workspace state and metrics locally (including private keys), and creates a separate launcher. Keep this backup private. Your current session will stay open.')) return;
  const button = $('installupdate'), check = $('checkversion'), result = $('installresult');
  button.disabled = check.disabled = true;
  result.textContent = 'Downloading, verifying and backing up your workspace...';
  try {
    const r = await api('/api/admin/install-update', {version,confirm:true});
    if (!r || r.error || r.version !== version || !r.launcher || !r.backup) {
      result.textContent = r?.error || 'Could not confirm installation. Check your connection and try again.';
      return;
    }
    button.hidden = true;
    result.textContent = 'Installed ' + version + '. Save drafts and stop this dashboard. ' + (r.launcher.endsWith('.lnk') ? 'Open the new Quittary shortcut on your desktop: ' : 'Open your new launcher: ');
    const path = document.createElement('code'); path.textContent = r.launcher; result.append(path);
    const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = 'Copy launcher path';
    copy.onclick = async () => { try { await navigator.clipboard.writeText(r.launcher); copy.textContent = 'Copied'; } catch { copy.textContent = 'Select the path above to copy it'; } };
    result.append(copy, document.createElement('br'), 'Backup: ' + r.backup + '. Keep your old launcher for rollback.');
  } catch { result.textContent = 'Could not confirm installation. Keep your original launcher.'; }
  finally { button.disabled = check.disabled = false; }
}

export function onClick(event) {
  const b = event.target.closest('button');
  if (!b) return;
  if (b.dataset.open) openProject(b.dataset.open);
  else if (b.dataset.page) go(b.dataset.page);
  else if (b.hasAttribute('data-add')) addProject();
  else if (b.hasAttribute('data-example')) tryExample(b);
  else if (b.dataset.url) window.open(b.dataset.url, '_blank', 'noopener');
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
  if ($('feedback').open) return;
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
  $('intake-new').intakeReset?.();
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

export function wireFeedback() {
  const dialog = $('feedback');
  const note = $('feedback-note');
  const status = $('feedback-status');
  for (const button of document.querySelectorAll('[data-feedback]')) {
    button.onclick = () => dialog.showModal();
  }
  dialog.onclose = () => { note.value = status.textContent = ''; };
  $('feedback-close').onclick = () => dialog.close();
  // Keep comments out of webmail URLs and browser history. Only the user pastes the text.
  function webmail(url) {
    window.open(url, '_blank', 'noopener,noreferrer');
    status.textContent = 'Paste your comment into the draft. If no tab opened, start a new message in your inbox.';
  }
  $('feedback-gmail').onclick = () => webmail('https://mail.google.com/mail/?view=cm&fs=1&to=support%40quittary.dev&su=Quittary%20feedback');
  $('feedback-outlook').onclick = () => webmail('https://outlook.live.com/mail/0/deeplink/compose?to=support%40quittary.dev&subject=Quittary%20feedback');
  note.oninput = () => { status.textContent = ''; };
  function comment() {
    const text = note.value.trim();
    if (!text) {
      status.textContent = 'Write a comment first.';
      note.focus();
    }
    return text;
  }
  $('feedback-copy').onclick = async () => {
    const text = comment();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      if (dialog.open && note.value.trim() === text) status.textContent = 'Copied. Paste your comment into an email.';
    } catch {
      if (!dialog.open || note.value.trim() !== text) return;
      note.focus();
      note.select();
      status.textContent = 'Comment selected. Use your device\'s Copy command.';
    }
  };
  $('feedback-draft').onclick = () => {
    const text = comment();
    if (!text) return;
    const body = encodeURIComponent(text.toWellFormed().replaceAll('\n', '\r\n'));
    const url = 'mailto:support@quittary.dev?subject=Quittary%20feedback&body=' + body;
    if (url.length > 1800) {
      status.textContent = 'This text may be too long for an email link. Use Copy comment and paste it into your email app.';
      return;
    }
    status.textContent = 'Review the draft before sending. If no app opened, use Copy comment instead.';
    window.location.href = url;
  };
}

export function boot() {
  wireFeedback();
  document.addEventListener('click', onClick);
  document.addEventListener('input', (e) => {
    if (e.target.matches('input,textarea,select') && !e.target.closest('[data-nodirty],#signin')) e.target.setAttribute('data-dirty', '');
  });
  document.addEventListener('keydown', onKey);
  $('loginform').onsubmit = login;
  const reset = $('ownerreset');
  function recoveryView(open) {
    reset.reset();
    $('lp').value = $('lf').value = $('lmsg').textContent = $('loginstatus').textContent = $('rmsg').textContent = '';
    $('loginform').hidden = open;
    reset.hidden = !open;
    $(open ? 'rcode' : 'lu').focus();
  }
  $('forgot').onclick = () => recoveryView(true);
  $('cancelreset').onclick = () => recoveryView(false);
  reset.onsubmit = async (event) => {
    event.preventDefault();
    if ($('rpass').value !== $('rconfirm').value) {
      $('rmsg').textContent = 'The passwords do not match.';
      $('rconfirm').focus();
      return;
    }
    const button = reset.querySelector('[type="submit"]');
    if (button.disabled) return;
    button.disabled = $('cancelreset').disabled = true;
    const result = await api('/api/owner-recovery', { code: $('rcode').value.trim(), password: $('rpass').value });
    button.disabled = $('cancelreset').disabled = false;
    if (!result.user_id) { $('rmsg').textContent = result.error || 'Reset failed.'; $('rcode').focus(); return; }
    recoveryView(false);
    $('lu').value = result.user_id;
    $('loginstatus').textContent = 'Password updated. Sign in with your new password.';
    $('lp').focus();
  };
  $('setupbox').onsubmit = (e) => e.preventDefault();
  $('signoutbtn').onclick = () => { if ($('view-security').canLeave()) signout(); };
  $('menubtn').onclick = () => showMenu(!$('rail').classList.contains('open'));
  $('managebtn').onclick = () => showManage($('managenav').hidden);
  $('checkversion').onclick = checkVersion;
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
  wireSecurity();
  wireManage();
  wireIntake('new');
  load();
  setInterval(() => { if (TOK && !LOADING && !$('shell').hidden) load(); }, 5000);
}

export const WORKSPACE_CLIENT = [
  $, esc, paint, clean, request, api, dlFile, signout, humanize, ago, isOwner, isManager, projectList, title, touched, byRecent,
  closedProject, cardReasons, boardGroups, projectProgress, projectCard, progressSummary, boardHtml, heroHtml, alertHtml, renderHome, matches, renderProjects, renderActivity, renderShell, render, showMenu,
  showManage, clearOpenStatus, startOpenStatus, go, addProject, slugFrom, load, showSignin, login, onClick, tryExample, onKey, submitProject, scanFolder, wireFeedback, boot, checkVersion, installUpdate,
].map(String).join('\n');
