// mun-serve.mjs - local dashboard server. Zero dependencies, localhost
// only. Serves a single-page dashboard + JSON API over the real project
// state. Read endpoints are session-gated; the /api/* write endpoints
// (users, checkout, intent, enroll) mutate tree/audit state.

import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadProject, statusView } from './mun-coordinator.mjs';
import { loadLauncher, masterView } from './mun-launcher.mjs';
import { verifyAudit, readAudit, appendAudit } from './mun-audit.mjs';
import { summarizeMetrics } from './mun-metrics.mjs';
import { replay } from './mun-events.mjs';
import {
  loadTree, saveTree, addUser, authenticate, verifySession,
  registerTreeProject, assignProject, checkout, checkin, lockUser,
  isTop, isAdminFor, canDo, roster,
} from './mun-tree.mjs';
import { lockerOf } from './mun-locker-gov.mjs';
import { moderationQueue } from './mun-comments.mjs';
import { listScopeRequests } from './mun-scopecr.mjs';
import { spendReport } from './mun-spend.mjs';
import { materialGrants } from './mun-materialize.mjs';

// Admin-panel actions map to capabilities: master/owner hold all caps
// implicitly; a project-scoped admin sees the panel but each action still
// checks its own cap.
const isAdminish = (user) => user.clearance === 'admin' || isTop(user);
const adminGate = (user, cap) => (canDo(user, cap) ? null : `${cap} required`);
import { discover } from './mun-discover.mjs';
import { loadProjectSigningKey } from './mun-scope.mjs';
import { scanProjectFiles } from './mun-files.mjs';
import { trustScore } from './mun-trust.mjs';
import { loadDisclosure, servedPaths } from './mun-disclosure.mjs';
import { existsSync as fsExists } from 'node:fs';

const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Muniment</title>
<style>
:root{--bg:#0d1117;--panel:#161b22;--edge:#2d333b;--fg:#e6edf3;--dim:#8b949e;--ok:#3fb950;--warn:#d29922;--bad:#f85149;--accent:#58a6ff}
*{box-sizing:border-box;margin:0}
body{background:var(--bg);color:var(--fg);font:14px/1.5 "Segoe UI",system-ui,sans-serif;padding:24px;max-width:1100px;margin:0 auto}
h1{font-size:20px;letter-spacing:.5px}
.sub{color:var(--dim);font-size:12px;margin-bottom:20px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px}
.card{background:var(--panel);border:1px solid var(--edge);border-radius:10px;padding:16px}
.card h2{font-size:12px;text-transform:uppercase;letter-spacing:1px;color:var(--dim);margin-bottom:10px}
.next{background:linear-gradient(90deg,rgba(88,166,255,.12),transparent);border-left:3px solid var(--accent)}
.next p{font-size:14px}
.task{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--edge)}
.task:last-child{border:none}
.badge{font-size:11px;padding:2px 8px;border-radius:10px;border:1px solid var(--edge)}
.b-active{color:var(--accent);border-color:var(--accent)}
.b-completed{color:var(--ok);border-color:var(--ok)}
.b-blocked,.b-failed{color:var(--bad);border-color:var(--bad)}
.b-decision,.b-review,.b-pending{color:var(--warn);border-color:var(--warn)}
.ev{color:var(--dim);font-size:13px;padding:5px 0;border-bottom:1px solid var(--edge)}
.ev:last-child{border:none}
.th{display:flex;gap:8px;align-items:center;padding:4px 0;font-size:13px}
.dot{width:8px;height:8px;border-radius:50%}
.d-active{background:var(--ok)}.d-stale{background:var(--warn)}.d-suspect{background:var(--bad)}.d-closed{background:var(--dim)}
.mono{font-family:Consolas,monospace;font-size:12px;color:var(--dim)}
</style></head>
<body>
<h1>Muniment</h1>
<div class="sub">local control plane &middot; <span id="ts"></span> <button onclick="signout()" style="padding:2px 10px;font-size:11px">sign out</button></div>
<div class="grid">
  <div class="card" id="logincard" style="display:none"><h2>Sign in</h2>
    <div id="loginbox">
      <input id="lu" placeholder="user" style="background:#0d1117;border:1px solid var(--edge);color:var(--fg);padding:6px;border-radius:6px">
      <input id="lp" type="password" placeholder="password" style="background:#0d1117;border:1px solid var(--edge);color:var(--fg);padding:6px;border-radius:6px">
      <button onclick="login()" style="padding:6px 14px">sign in</button>
      <span id="lmsg" class="mono"></span>
    </div>
  </div>
  <div id="root" style="grid-column:1/-1"></div>
</div>
<script>
// Dashboard markup is injected only after a session is verified - the
// DOM contains nothing but the sign-in card before then.
const DASH = [
 '<div class="grid">',
 '<div class="card next"><h2>Next action</h2><p id="next">...</p></div>',
 '<div class="card"><h2>Projects</h2><div id="projects"></div></div>',
 '<div class="card"><h2>Tasks</h2><div id="tasks"></div></div>',
 '<div class="card"><h2>Threads</h2><div id="threads"></div></div>',
 '<div class="card"><h2>Integrity</h2><div id="integrity" class="mono"></div></div>',
 '<div class="card" style="grid-column:1/-1"><h2>Recent events</h2><div id="events"></div></div>',
 '<div class="card" id="admincard" style="grid-column:1/-1;display:none"><h2>Admin</h2>',
 '<div id="adminpanel">',
 '<div id="firstRun" style="margin-bottom:12px;padding:10px;border:1px solid var(--accent);border-radius:8px">',
 '<b>Getting started</b>',
 '<div class="mono" style="margin:6px 0">want to scan for your projects? put a folder in the scan box below - or tell me where to start:</div>',
 '<input id="intent" placeholder="what do you want to get started on today?" style="width:300px;background:#0d1117;border:1px solid var(--edge);color:var(--fg);padding:6px;border-radius:6px">',
 '<button onclick="setIntent()" style="padding:6px 14px">set goal</button>',
 '<button data-dismiss-fr style="padding:6px 10px">dismiss</button>',
 '<span id="intentmsg" class="mono"></span></div>',
 '<div id="users"></div>',
 '<div style="margin-top:10px">',
 '<input id="nu" placeholder="new user id" style="background:#0d1117;border:1px solid var(--edge);color:var(--fg);padding:6px;border-radius:6px">',
 '<input id="np" placeholder="password" style="background:#0d1117;border:1px solid var(--edge);color:var(--fg);padding:6px;border-radius:6px">',
 '<select id="nk" style="padding:6px"><option>human</option><option>model</option></select>',
 '<select id="nc" style="padding:6px"><option>viewer</option><option>operator</option><option>admin</option></select>',
 '<button onclick="adduser()" style="padding:6px 14px">add user</button></div>',
 '<div id="tprojects" style="margin-top:12px"></div>',
 '<div style="margin-top:14px;border-top:1px solid var(--edge);padding-top:10px">',
 '<div class="mono" style="margin-bottom:6px">discover projects - point at a folder to find your projects</div>',
 '<input id="dpath" placeholder="C:/path/to/scan" style="width:280px;background:#0d1117;border:1px solid var(--edge);color:var(--fg);padding:6px;border-radius:6px">',
 '<button onclick="disc()" style="padding:6px 14px">scan</button>',
 '<div id="dresults" style="margin-top:8px"></div></div>',
 '</div></div></div>',
 '<div class="card" id="quecard" style="grid-column:1/-1;display:none"><h2>Queues</h2><div id="queues"></div></div>',
].join('');
let TOK = sessionStorage.getItem('MUN_tok') || null;
// Every server-supplied value interpolated into innerHTML goes through
// esc() - status lines, goals, ids, and event lines are attacker-writable
// via the API, and unescaped markup here is a session-theft vector.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function load(){
  const r = await fetch('/api/status',{headers:{'x-mun-session':TOK||''}}); const s = await r.json();
  document.getElementById('ts').textContent = new Date().toISOString();
  if(s.error==='auth required'){sessionStorage.removeItem('MUN_tok');TOK=null;root.innerHTML='';logincard.style.display='block';return;}
  if(s.needs_setup){root.innerHTML='<div class="card"><h2>Setup</h2><div class="ev">no tree initialized - run init-state first</div></div>';logincard.style.display='none';return;}
  logincard.style.display='none';
  if(!document.getElementById('next')){root.innerHTML=DASH;root.querySelectorAll('[data-dismiss-fr]').forEach(b=>b.onclick=()=>{firstRun.style.display='none'});}
  if(['admin','master','owner'].includes(s.viewer_clearance)){admincard.style.display='block';renderAdmin(s);}else{admincard.style.display='none';}
 if(s.queues&&document.getElementById('quecard')){quecard.style.display='block';renderQueues(s.queues);}
  document.getElementById('next').textContent = s.next;
  document.getElementById('projects').innerHTML = s.projects.map(p =>
    '<div class="task"><span>'+esc(p.project_id)+'</span><span class="mono">'+esc(p.threads.active)+' active &middot; '+esc(p.threads.suspect)+' suspect</span></div>').join('') || '<div class="ev">none</div>';
  document.getElementById('tasks').innerHTML = s.tasks.map(t =>
    '<div class="task"><span>'+esc(t.name)+'</span><span class="badge b-'+esc(t.status)+'">'+esc(t.status)+'</span></div>').join('') || '<div class="ev">no tasks</div>';
  document.getElementById('threads').innerHTML = s.threads.map(t =>
    '<div class="th"><span class="dot d-'+esc(t.state)+'"></span><span class="mono">'+esc(t.thread_id)+'</span><span>'+esc(t.harness)+'</span></div>').join('') || '<div class="ev">no threads</div>';
  document.getElementById('integrity').innerHTML =
    'audit chain: '+(s.audit_ok?'OK ('+esc(s.audit_checked)+' entries)':'BROKEN at seq '+esc(s.first_bad))+'<br>'+
    'events dropped: '+esc(s.dropped)+'<br>metrics: '+esc(s.metrics_total)+' entries';
  document.getElementById('events').innerHTML = s.lines.map(l => '<div class="ev">'+esc(l)+'</div>').join('') || '<div class="ev">quiet</div>';
}
async function api(path, body){
  const r = await fetch(path,{method:'POST',headers:{'content-type':'application/json','x-mun-session':TOK||''},body:JSON.stringify(body||{})});
  return r.json();
}
async function login(){
  const r = await api('/api/auth',{user_id:lu.value,password:lp.value});
  if(r.token){TOK=r.token;sessionStorage.setItem('MUN_tok',TOK);load();}
  else lmsg.textContent=' sign-in failed';
}
function signout(){sessionStorage.removeItem('MUN_tok');TOK=null;root.innerHTML='';logincard.style.display='block';}
async function setIntent(){
  const r = await api('/api/admin/intent',{text:intent.value});
  intentmsg.textContent = r.ok?' goal logged':' '+(r.error||'failed');
}
async function adduser(){
  const r = await api('/api/admin/add-user',{user_id:nu.value,password:np.value,kind:nk.value,clearance:nc.value});
  lmsg.textContent = r.added?' added '+r.added:' '+(r.error||'failed');
  load();
}
async function assign(uid,pid){
  await api('/api/admin/assign',{user_id:uid,project_id:pid});load();
}
async function lock(uid,locked){
  await api('/api/admin/lock-user',{user_id:uid,locked});load();
}
async function co(pid){
  const r = await api('/api/checkout',{project_id:pid});
  lmsg.textContent = r.checkout_token?' checked out '+pid:' '+(r.error||'denied');
  load();
}
async function disc(){
  dresults.innerHTML='<div class="ev">scanning...</div>';
  const r = await api('/api/admin/discover',{path:dpath.value});
  if(r.error){dresults.innerHTML='<div class="ev">'+esc(r.error)+'</div>';return;}
  dresults.innerHTML = r.candidates.map(c=>
    '<div class="th"><span class="badge b-'+(c.confidence==='high'||c.confidence==='managed'?'completed':c.confidence==='medium'?'pending':'blocked')+'">'+esc(c.confidence)+'</span>'+
    '<span><b>'+esc(c.suggested_id||c.dir)+'</b></span><span class="mono">'+esc(c.dir)+'</span></div>'+
    '<div class="ev" style="padding-left:20px">'+esc(c.signals.join(', '))+(c.active?' · active':' · idle')+'</div>'+
    (c.goal?'<div class="ev" style="padding-left:20px">goal: '+esc(c.goal)+'</div>':'')+
    (c.dependencies&&c.dependencies.length?'<div class="ev" style="padding-left:20px">deps: '+esc(c.dependencies.join(', '))+'</div>':'')+
    (c.exposure&&c.exposure.secrets_found?'<div class="ev" style="padding-left:20px;color:var(--warn)">exposure: '+esc(c.exposure.secrets_found)+' secret-shaped path(s) - proposed restricted</div>':'')+
    (c.confidence!=='managed'?'<div style="padding-left:20px;padding-bottom:6px"><button style="font-size:11px" data-enroll data-dir="'+esc(c.dir)+'" data-id="'+esc(c.suggested_id)+'" data-st="'+esc(c.suggested_status)+'">verify &amp; enroll</button></div>':'')
  ).join('') || '<div class="ev">no project-shaped directories found</div>';
  dresults.querySelectorAll('[data-enroll]').forEach(b=>b.onclick=()=>enroll(b.dataset.dir,b.dataset.id,b.dataset.st));
}
async function enroll(dir, sid, st){
  const id = prompt('project id', sid)||sid;
  const cl = prompt('required clearance (viewer/operator/admin)', 'operator')||'operator';
  const goal = prompt('project goal / status line', st)||st;
  const r = await api('/api/admin/enroll',{project_id:id, canonical_root:dir, required_clearance:cl, status_line:goal});
  lmsg.textContent = r.project_id?' enrolled '+r.project_id+' ('+r.files+' files)':' '+(r.error||'failed');
  dresults.innerHTML=''; load();
}
function renderQueues(q){
const h=[];
const sec=(t,items,fmt)=>{if(!items||!items.length)return;h.push('<div style="margin-top:8px"><b>'+esc(t)+' ('+items.length+')</b></div>');for(const i of items.slice(0,6))h.push('<div class="ev">'+fmt(i)+'</div>');};
if(q.roster)h.push('<div class="ev">seats: '+q.roster.users_active+(q.roster.users_cap?'/'+q.roster.users_cap:'')+' humans, '+q.roster.by_kind.model+' models'+(q.roster.over_cap?' - <b>OVER CAP</b>':'')+'</div>');
sec('comments to moderate',q.moderation_pending,c=>esc((c.project_id||'')+' / '+(c.task_id||'')+' - '+(c.author||'')+': '+c.excerpt));
sec('pending org tools',q.pending_org_tools,t=>esc(t.tool_id+' ('+t.capability+') declared by '+t.declared_by));
sec('tool requests',q.tool_requests,r=>esc(r.request_id+' - '+r.kind+' - '+(r.tool_id||r.capability||'')+' on '+r.project_id));
sec('scope requests pending decision',q.scope_pending,r=>esc((r.id||'')+' - '+(r.project_id||'')+' - '+(r.summary||'')));
sec('live material grants',q.material_grants&&q.material_grants.filter(g=>g.status==='live'),g=>esc(g.tool_id+' - '+g.user_id+' - '+(g.project_id||'')+' - expires '+g.expires_at));
if(q.spend&&q.spend.length)h.push('<div class="ev">spend: '+q.spend.map(x=>esc(x.project_id)+' '+x.currency+' cur / '+x.tool_units+' tools / '+Math.round(x.time_ms/1000)+'s'+(x.over_budget?' - <b>OVER BUDGET</b>':'')).join('<br>')+'</div>');
document.getElementById('queues').innerHTML=h.join('')||'<div class="ev">no pending items</div>';
}
async function renderAdmin(s){
  if(!s.tree){users.innerHTML='<div class="ev">no tree initialized</div>';return;}
  users.innerHTML = s.tree.users.map(u=>
    '<div class="th"><span class="badge">'+esc(u.clearance)+'</span><span>'+esc(u.user_id)+'</span><span class="mono">'+esc(u.kind)+' '+esc(u.status)+'</span>'+
    s.tree.projects.map(p=>' <button style="font-size:11px" data-assign data-uid="'+esc(u.user_id)+'" data-pid="'+esc(p.project_id)+'">+'+esc(p.project_id)+'</button>').join('')+
    (u.user_id!==s.tree.admin_id?' <button style="font-size:11px" data-lock data-uid="'+esc(u.user_id)+'" data-locked="'+(u.status==='active')+'">'+(u.status==='active'?'lock':'unlock')+'</button>':'')+
    '</div>').join('');
  users.querySelectorAll('[data-assign]').forEach(b=>b.onclick=()=>assign(b.dataset.uid,b.dataset.pid));
  users.querySelectorAll('[data-lock]').forEach(b=>b.onclick=()=>lock(b.dataset.uid,b.dataset.locked==='true'));
  tprojects.innerHTML = s.tree.projects.map(p=>
    '<div class="task"><span><b>'+esc(p.project_id)+'</b> <span class="mono">'+esc(p.required_clearance)+' · tools: '+(esc(p.locker_tools.join(', '))||'none')+' · '+esc(p.description_ref||'no description')+'</span>'+
    (p.status_line?'<div style="font-size:12px;color:#9ab;margin-top:2px">'+esc(p.status_line)+'</div>':'')+
    (p.next_steps&&p.next_steps.length?'<div style="font-size:11px;color:#789;margin-top:2px">next: '+esc(p.next_steps.join(' · '))+'</div>':'')+
    (p.checked_out_by?' <span class="badge b-blocked">checked out: '+esc(p.checked_out_by)+'</span>':'')+
    '</span><button data-co data-pid="'+esc(p.project_id)+'">check out</button></div>').join('');
  tprojects.querySelectorAll('[data-co]').forEach(b=>b.onclick=()=>co(b.dataset.pid));
}
load(); setInterval(load, 5000);
</script>
</body></html>`;

export function buildStatus(root) {
  const { registry } = loadProject(root);
  const { lines, next, dropped } = statusView(root);
  const launcher = loadLauncher(root);
  const mv = masterView(launcher);
  const auditPath = join(root, 'state', 'audit.jsonl');
  // When the project key exists, audit entries are signature-checked too -
  // a forged or recomputed chain reads BROKEN, not OK.
  const signer = loadProjectSigningKey(root);
  const audit = verifyAudit(auditPath, { publicPem: signer ? signer.publicPem : null });
  const metrics = summarizeMetrics(join(root, 'metrics', 'events.jsonl'));
  return {
    next,
    lines,
    dropped,
    projects: mv.projects,
    tasks: Object.values(registry.tasks).map((t) => ({
      task_id: t.task_id, name: t.name, status: t.status,
    })),
    threads: Object.values(launcher.threads).map((t) => ({
      thread_id: t.thread_id, project_id: t.project_id,
      harness: t.harness, state: t.state,
    })),
    audit_ok: audit.ok, audit_checked: audit.checked, first_bad: audit.first_bad_seq,
    metrics_total: metrics.total,
    tree: treeStatus(root),
  };
}

// Per-viewer queue surfaces: every section is entitlement-filtered and
// independently guarded - a queue the viewer can't see is null, never an
// error. Read-only; actions stay on the CLI where the ceremony lives.
function buildQueues(root, tree, token, user) {
  // Org-wide roster (seats, lockouts, tombstones, cap status) is admin
  // information - a viewer sees queues they're entitled to, never the
  // whole org's headcount.
  const q = { roster: isAdminish(user) ? roster(tree, root) : null };
  try {
    q.moderation_pending = moderationQueue(tree, root, token).map((c) => ({
      comment_id: c.comment_id, project_id: c.project_id, task_id: c.task_id,
      author: c.author, excerpt: String(c.text || '').slice(0, 80),
    }));
  } catch { q.moderation_pending = null; }
  const lk = lockerOf(tree);
  q.pending_org_tools = isTop(user)
    ? Object.values(lk.tools).filter((t) => t.status === 'pending-approval')
      .map((t) => ({ tool_id: t.tool_id, capability: t.capability, declared_by: t.declared_by }))
    : null;
  q.tool_requests = Object.values(lk.requests || {})
    .filter((r) => r.status === 'pending'
      && (isTop(user) || isAdminFor(user, r.project_id)))
    .map((r) => ({
      request_id: r.request_id, kind: r.kind, project_id: r.project_id,
      tool_id: r.tool_id, capability: r.capability, note: r.note,
    }));
  try {
    q.scope_pending = listScopeRequests(tree, root, token, {})
      .filter((r) => r.status === 'pending')
      .map((r) => ({ id: r.id || r.request_id, project_id: r.project_id, summary: r.summary }));
  } catch { q.scope_pending = null; }
  q.spend = [];
  for (const [pid, p] of Object.entries(tree.projects)) {
    if (p.lifecycle === 'archived' && !isTop(user) && !isAdminFor(user, pid)) continue;
    try {
      const r = spendReport(tree, root, token, { project_id: pid });
      q.spend.push({
        project_id: pid, currency: r.totals.currency, tool_units: r.totals.tool_units,
        time_ms: r.totals.time_ms, over_budget: r.over_budget,
        over_cap_deliverables: r.over_cap_deliverables,
      });
    } catch { /* not a member - invisible */ }
  }
  try { q.material_grants = materialGrants(tree, token, {}); }
  catch { q.material_grants = null; }
  return q;
}

function treeStatus(root) {
  if (!fsExists(join(root, 'state', 'tree.json'))) return null;
  const tree = loadTree(root);
  const disclosure = loadDisclosure(root);
  return {
    admin_id: tree.admin_id,
    users: Object.values(tree.users).map((u) => ({
      user_id: u.user_id, kind: u.kind, clearance: u.clearance,
      status: u.status, assigned: u.assigned,
      trust: trustScore(root, u.user_id),
      disclosed_paths: servedPaths(disclosure, u.user_id).size,
    })),
    projects: Object.values(tree.projects).map((p) => ({
      project_id: p.project_id, required_clearance: p.required_clearance,
      state: p.state, checked_out_by: p.checked_out_by || null,
      assigned_users: p.assigned_users,
      locker_tools: (p.locker_tools || []).map((t) => t.tool_id),
      description_ref: p.description_ref,
      status_line: p.status_line || null,
      next_steps: p.next_steps || [],
    })),
  };
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
  catch { return {}; }
}

export function startServer(root, { port = 4173, host = '127.0.0.1' } = {}) {
  // Optional API token: set MUNIMENT_DASH_TOKEN to require the x-mun-token
  // header on every request. Header-only: query-string tokens leak into
  // browser history and proxy logs. Off by default for single-user
  // localhost use; on for any shared-account machine.
  const token = process.env.MUNIMENT_DASH_TOKEN || null;
  // Auth throttling: per-user failure counting with a lockout window.
  // localhost-only doesn't mean trusted - any local process can POST.
  const authFails = new Map(); // user_id -> {count, lockedUntil}
  const AUTH_MAX_FAILS = 5, AUTH_LOCK_MS = 60_000;
  const server = createServer((req, res) => {
    const url = new URL(req.url, `http://${host}`);
    if (token) {
      if (req.headers['x-mun-token'] !== token) {
        res.writeHead(401); res.end('unauthorized');
        return;
      }
    }
    // --- admin/auth surface -------------------------------------------------
    // Write endpoints require a session token (x-mun-session header).
    // Admin-only endpoints additionally require clearance 'admin'.
    if (url.pathname.startsWith('/api/admin/') || url.pathname === '/api/auth'
        || url.pathname === '/api/checkout' || url.pathname === '/api/checkin') {
      res.setHeader('content-type', 'application/json');
      const handle = async () => {
        const body = await readBody(req);
        const tree = loadTree(root);
        const session = () => verifySession(tree, req.headers['x-mun-session']);
        switch (url.pathname) {
          case '/api/auth': {
            const key = String(body.user_id || '?');
            const rec = authFails.get(key);
            if (rec && rec.lockedUntil > Date.now())
              return { error: 'too many attempts - try again later' };
            try {
              const tok = authenticate(tree, root, { user_id: body.user_id, password: body.password, second_factor: body.second_factor });
              authFails.delete(key);
              return { token: tok };
            } catch (e) {
              const n = (rec ? rec.count : 0) + 1;
              authFails.set(key, { count: n, lockedUntil: n >= AUTH_MAX_FAILS ? Date.now() + AUTH_LOCK_MS : 0 });
              throw e;
            }
          }
          case '/api/admin/users': {
            const { user } = session();
            if (!isAdminish(user)) return { error: 'admin required' };
            return treeStatus(root);
          }
          case '/api/admin/add-user': {
            const { user } = session();
            const g = adminGate(user, 'invite-users'); if (g) return { error: g };
            const u = addUser(tree, body);
            saveTree(tree, root);
            return { added: u.user_id };
          }
          case '/api/admin/lock-user': {
            const { user } = session();
            const g = adminGate(user, 'remove-users'); if (g) return { error: g };
            const r = lockUser(tree, body.user_id, body.locked !== false);
            saveTree(tree, root);
            return r;
          }
          case '/api/admin/assign': {
            return assignProject(tree, root, req.headers['x-mun-session'], body);
          }
          case '/api/admin/intent': {
            const { user } = session();
            if (!isAdminish(user)) return { error: 'admin required' };
            if (typeof body.text !== 'string' || body.text.length > 500) return { error: 'bad intent' };
            appendAudit(join(root, 'state', 'audit.jsonl'), { actor: user.user_id, action: 'session-goal', target: body.text, signingKey: loadProjectSigningKey(root) });
            return { ok: true };
          }
          case '/api/admin/discover': {
            const { user } = session();
            if (!isAdminish(user)) return { error: 'admin required' };
            return discover(body.path || '');
          }
          case '/api/admin/enroll': {
            const { user } = session();
            const g = adminGate(user, 'create-project'); if (g) return { error: g };
            const p = registerTreeProject(tree, root, {
              project_id: body.project_id,
              canonical_root: body.canonical_root,
              required_clearance: body.required_clearance || 'operator',
              content_policy: Array.isArray(body.content_policy) ? body.content_policy : [],
            });
            p.status_line = typeof body.status_line === 'string' ? body.status_line : null;
            p.next_steps = Array.isArray(body.next_steps) ? body.next_steps.filter((s) => typeof s === 'string') : [];
            p.files_manifest = scanProjectFiles(body.canonical_root, { policy: p.content_policy });
            saveTree(tree, root);
            return { project_id: p.project_id, files: p.files_manifest.count };
          }
          case '/api/checkout':
            return checkout(tree, root, req.headers['x-mun-session'], body.project_id);
          case '/api/checkin':
            // Session-bound: the caller must hold a live session AND be
            // the checkout owner; expired tokens are refused inside.
            return checkin(tree, root, body.checkout_token,
              { sessionToken: req.headers['x-mun-session'] });
          default:
            return { error: 'unknown admin endpoint' };
        }
      };
      handle()
        .then((r) => res.end(JSON.stringify(r)))
        .catch((e) => { res.writeHead(400); res.end(JSON.stringify({ error: e.message })); });
      return;
    }
    // --- read surface: session-gated. No valid session -> nothing. -----
    if (url.pathname === '/api/status' || url.pathname === '/api/audit') {
      res.setHeader('content-type', 'application/json');
      if (!fsExists(join(root, 'state', 'tree.json'))) {
        res.end(JSON.stringify({ needs_setup: true }));
        return;
      }
      const tree = loadTree(root);
      let user;
      try { ({ user } = verifySession(tree, req.headers['x-mun-session'])); }
      catch { res.writeHead(401); res.end(JSON.stringify({ error: 'auth required' })); return; }
      if (url.pathname === '/api/status') {
        const s = buildStatus(root);
        s.viewer_clearance = user.clearance;
        s.queues = buildQueues(root, tree, req.headers['x-mun-session'], user);
        res.end(JSON.stringify(s));
      } else {
        if (!canDo(user, 'view-changelog')) { res.writeHead(403); res.end(JSON.stringify({ error: 'view-changelog required' })); return; }
        const { entries } = readAudit(join(root, 'state', 'audit.jsonl'));
        res.end(JSON.stringify(entries.slice(-20), null, 2));
      }
      return;
    }
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(HTML);
    } else {
      res.writeHead(404); res.end('not found');
    }
  });
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolvePromise(server));
  });
}

// CLI entry
if (process.argv[1] && process.argv[1].endsWith('mun-serve.mjs')) {
  const root = process.cwd();
  const pIdx = process.argv.indexOf('--port');
  const port = pIdx >= 0 ? Number(process.argv[pIdx + 1]) : undefined;
  startServer(root, port ? { port } : {}).then((s) => {
    const a = s.address();
    console.log(`Muniment dashboard: http://${a.address}:${a.port}`);
  });
}
