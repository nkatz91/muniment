// qtr-serve.mjs - local dashboard server. Zero dependencies, localhost
// only. Serves a single-page dashboard + JSON API over the real project
// state. Read endpoints are session-gated; the /api/* write endpoints
// (users, checkout, intent, enroll) mutate tree/audit state.

import { createServer } from 'node:http';
import { Worker } from 'node:worker_threads';
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, realpathSync, mkdirSync, statSync, lstatSync } from 'node:fs';
import { join, sep, resolve, dirname, basename, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { loadProject, statusView } from './qtr-coordinator.mjs';
import { loadLauncher, masterView } from './qtr-launcher.mjs';
import { verifyAudit, readAudit, appendAudit } from './qtr-audit.mjs';
import { summarizeMetrics } from './qtr-metrics.mjs';
import { replay } from './qtr-events.mjs';
import {
  loadTree, saveTree, addUser, dashboardLogin, verifySession, canAccessProject,
  registerTreeProject, assignProject, checkout, checkin, lockUser, ownerRecovery, withAccountLock,
  isTop, isAdminFor, canDo, roster,
  setProjectBrief, markDeliverable, grantMaster, MASTER_WARNING, setLifecycle,
} from './qtr-tree.mjs';
import { pinSignerKey, exportBundle, scanForSecrets, importBundleText } from './qtr-bundle.mjs';
import { lockTraveler } from './qtr-travel-lock.mjs';
import { readDraft, consumeDraft } from './qtr-hook.mjs';
import { createExample } from './qtr-example.mjs';
import { prepareIntake, intakeMessage, askLocal, reviewIntake } from './qtr-intake.mjs';
import { INTAKE_CLIENT } from './qtr-dash-intake.mjs';
import { lockerOf, declareLockerTool, decideLockerTool, individualOwner } from './qtr-locker-gov.mjs';
import { moderationQueue } from './qtr-comments.mjs';
import { listScopeRequests } from './qtr-scopecr.mjs';
import { spendReport, setBudget, recordSpend } from './qtr-spend.mjs';
import { subscriptionStatus, reverifySubscription, activatePurchase, maskSerial, issueGrant } from './qtr-license.mjs';
import { loadLicensorKeys, verifyManifest } from './qtr-scope.mjs';
import { loadRegistry, saveRegistry } from './qtr-identity.mjs';
import { readContinuity, saveIntent, checkpoint, syncBrief, nextStep, localBrief, samePath } from './qtr-continuity.mjs';
import { DASH_CLIENT } from './qtr-dash-continuity.mjs';
import { DASH_STYLE } from './qtr-dash-style.mjs';
import { createInstaller } from './qtr-update.mjs';
import { ICONS, ART, SIGNIN_HTML, SHELL_HTML, WORKSPACE_CLIENT } from './qtr-dash-workspace.mjs';
import { PROJECT_CLIENT } from './qtr-dash-project.mjs';
import { MANAGE_CLIENT } from './qtr-dash-manage.mjs';
import { dashboardSecurity } from './qtr-dashboard-security.mjs';
import { SECURITY_CLIENT } from './qtr-dash-security.mjs';
import { reportEvent } from './qtr-analytics.mjs';
import { mcpBroker } from './qtr-mcp-broker.mjs';
import { materialGrants } from './qtr-materialize.mjs';

// Admin-panel actions map to capabilities: master/owner hold all caps
// implicitly; a project-scoped admin sees the panel but each action still
// checks its own cap.
const isAdminish = (user) => user.clearance === 'admin' || isTop(user);
const adminGate = (user, cap) => (canDo(user, cap) ? null : `${cap} required`);
import { discover } from './qtr-discover.mjs';
import { loadProjectSigningKey } from './qtr-scope.mjs';
import { scanProjectFiles, TIERS } from './qtr-files.mjs';
import { trustScore } from './qtr-trust.mjs';
import { loadDisclosure, servedPaths, checkDisclosureCap, recordDisclosure } from './qtr-disclosure.mjs';
import { existsSync as fsExists } from 'node:fs';

const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Quittary</title>
<style>${DASH_STYLE}</style></head>
<body>
<div id="boot" class="boot" role="status">Opening your workspace…</div>
${SIGNIN_HTML}
${SHELL_HTML}
<script>
const ICONS = ${JSON.stringify(ICONS)};
const ART = ${JSON.stringify(ART)};
let TOK = sessionStorage.getItem('QTR_tok') || null;
let STATUS = null, PAGE = null, NAVSEQ = 0, LOADSEQ = 0, LOADING = 0, FORCE = false, SHOWN = null, RETURN = null;
const KEPT = new Map();
${WORKSPACE_CLIENT}
${SECURITY_CLIENT}
${PROJECT_CLIENT}
${MANAGE_CLIENT}
${DASH_CLIENT}
${INTAKE_CLIENT}
boot();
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
  const q = { roster: isTop(user) ? roster(tree, root) : null,
            subscription: subscriptionStatus(root) };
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
        budget: r.budget, entries: r.entries,
        disclosure_cap: p.disclosure_cap ?? 1, lifecycle: p.lifecycle,
      });
    } catch { /* not a member - invisible */ }
  }
  try { q.material_grants = materialGrants(tree, token, {}); }
  catch { q.material_grants = null; }
  return q;
}

// Manager surface: alerts, live sessions, the locker cage, and the signed
// audit tail. Access + locker are admin-ish only (roster and tool custody
// are org data); the audit feed uses the same view-changelog gate as
// /api/audit. Read-only - actions stay on the CLI where the ceremony lives.
function buildOperatorView(root, tree, user, s, queues, verified) {
  const v = { alerts: [], activity: null, access: null, locker: null, is_top: isTop(user) };
  const org = isTop(user);
  if (org && !s.audit_ok) v.alerts.push({ level: 'bad', text: `audit chain BROKEN at seq ${s.first_bad}` });
  if (org && s.dropped > 0) v.alerts.push({ level: 'warn', text: `${s.dropped} event(s) dropped by log cap` });
  const suspect = s.projects.reduce((n, p) => n + (p.threads.suspect || 0), 0);
  if (suspect) v.alerts.push({ level: 'bad', text: `${suspect} suspect thread(s) open` });
  if (queues) {
    if (queues.roster && queues.roster.over_cap) v.alerts.push({ level: 'bad', text: 'seat cap exceeded' });
    if (queues.roster && queues.roster.over_project_cap) v.alerts.push({ level: 'bad', text: `over the project limit of your existing plan: ${queues.roster.projects_active} of ${queues.roster.projects_cap}` });
    for (const sp of queues.spend || []) {
      if (sp.over_budget) v.alerts.push({ level: 'warn', text: `project '${sp.project_id}' over budget` });
      if (sp.over_cap_deliverables?.length) v.alerts.push({ level: 'warn', text: `project '${sp.project_id}' over deliverable cap` });
    }
    if (queues.tool_requests) v.alerts.push(...queues.tool_requests.map((r) => ({ level: 'warn', text: `tool request ${r.request_id} pending on '${r.project_id}'` })));
    if (queues.pending_org_tools) v.alerts.push(...queues.pending_org_tools.map((t) => ({ level: 'warn', text: `org tool '${t.tool_id}' awaiting approval` })));
  }
  if (org) {
    const locked = Object.values(tree.users).filter((u) => u.status === 'locked');
    if (locked.length) v.alerts.push({ level: 'warn', text: `${locked.length} user(s) locked: ${locked.map((u) => u.user_id).join(', ')}` });
    const now = Date.now();
    // Context-trust alerts: drifted manifests and stale checkpoints are
    // "lost context wearing the costume of saved context" - surface them.
    const STALE_MS = 7 * 24 * 60 * 60 * 1000;
    for (const [pid, p] of Object.entries(tree.projects)) {
      // No background rescans: report the last check made when it was opened.
      const last = verified.get(pid);
      if (last && (!last.ok || last.otherNew > 0)) {
        v.alerts.push({
          level: last.missing ? 'bad' : 'warn',
          text: `'${pid}': review progress and scope. Last check (${last.at.slice(0, 16).replace('T', ' ')}Z): ${last.changed} changed / ${last.missing} missing / ${last.unexpected} new. Compare the project steps with the authorized objective.`,
        });
      }
      const ck = p.last_checkpoint && Date.parse(p.last_checkpoint.at);
      // A newer working-memory checkpoint supersedes an old check-in note.
      if (ck && now - ck > STALE_MS && !(Date.parse(latestCheckpointAt(p)) > now - STALE_MS)) {
        v.alerts.push({ level: 'warn', text: `'${pid}' context is ${Math.round((now - ck) / 86400000)}d stale (last checkpoint ${p.last_checkpoint.at.slice(0, 10)} by ${p.last_checkpoint.by})` });
      }
    }
    const sessions = Object.values(tree.sessions || {})
      .filter((x) => Date.parse(x.expires_at) > now)
      .map((x) => ({ user_id: x.user_id, issued_at: x.issued_at, expires_at: x.expires_at }));
    v.access = { sessions, users: s.tree.users };
    const lk = lockerOf(tree);
    v.locker = {
      tools: Object.values(lk.tools).map((t) => ({
        tool_id: t.tool_id, capability: t.capability, owner: t.owner,
        status: t.status, declared_by: t.declared_by, approved_by: t.approved_by,
        holders: Object.entries(t.checkouts || {}).map(([uid, c]) => ({ user_id: uid, project_id: c.project_id, at: c.at })),
      })),
      requests: Object.values(lk.requests || {}).map((r) => ({
        request_id: r.request_id, kind: r.kind, status: r.status,
        tool_id: r.tool_id, capability: r.capability, project_id: r.project_id,
      })),
      grants: (queues && queues.material_grants) || [],
    };
  }
  if (canDo(user, 'view-changelog')) {
    const { entries } = readAudit(join(root, 'state', 'audit.jsonl'));
    v.activity = entries.slice(-15).reverse()
      .map(maskPurchase)
      .map((e) => ({ ts: e.ts, actor: e.actor, action: e.action, target: e.target }));
  }
  return v;
}

// Centralized entitlement: delegates to canAccessProject (owner/master,
// in-scope project admins, or active workers with consistent explicit assignment).
function entitledTo(tree, user, pid) {
  return canAccessProject(tree, user, pid);
}

// Effective content tier: clearance-derived base, raised by any per-user
// max_tier grant. viewer->public, operator->internal, admin+->restricted.
function clearTierOf(user) {
  const base = { viewer: 0, operator: 1, admin: 3, master: 3, owner: 3 }[user.clearance];
  const granted = user.max_tier && TIERS.includes(user.max_tier) ? TIERS.indexOf(user.max_tier) : -1;
  return Math.max(base ?? 0, granted);
}

function treeStatus(root) {
  if (!fsExists(join(root, 'state', 'tree.json'))) return null;
  const tree = loadTree(root);
  const disclosure = loadDisclosure(root);
  return {
    admin_id: tree.admin_id,
    users: Object.values(tree.users).map((u) => ({
      user_id: u.user_id, kind: u.kind, clearance: u.clearance,
      status: u.status, assigned: u.assigned, two_factor: !!u.two_factor,
      trust: trustScore(root, u.user_id),
      disclosed_paths: servedPaths(disclosure, u.user_id).size,
    })),
    projects: Object.values(tree.projects).map((p) => ({
      project_id: p.project_id, required_clearance: p.required_clearance,
      name: p.name || null, example: !!p.example,
      state: p.state, checked_out_by: p.checked_out_by || null,
      require_2fa: !!p.require_2fa,
      assigned_users: p.assigned_users,
      locker_tools: (p.locker_tools || []).map((t) => t.tool_id),
      description_ref: p.description_ref,
      description: p.description || null,
      deliverables: p.deliverables || [],
      needs: p.needs || { people: [], tools: [], materials: [] },
      status_line: p.status_line || null,
      next_steps: p.next_steps || [],
    })),
  };
}

// The enrolled project and its real folder - never a path from the request.
function enrolledProject(tree, pid) {
  const p = Object.hasOwn(tree.projects, pid) ? tree.projects[pid] : null;
  if (!p) throw new Error(`unknown project '${pid}'`);
  const projectRoot = realpathSync(p.canonical_root);
  const registryPath = join(projectRoot, 'state', 'registry.json');
  const registry = existsSync(registryPath) ? loadRegistry(registryPath) : null;
  if (registry && registry.project.project_id !== pid)
    throw new Error(`project folder is registered as '${registry.project.project_id}', not '${pid}'`);
  const enrolledRoots = Object.values(tree.projects)
    .filter((x) => x.project_id !== pid).map((x) => x.canonical_root);
  return { p, projectRoot, registry, enrolledRoots };
}

function latestCheckpointAt(p) {
  try { return readContinuity(realpathSync(p.canonical_root), p.project_id, p).history.at(-1)?.at || null; }
  catch { return null; }
}

// Latest task movement and what waits on a person: names only, never notes.
function taskSignals(registry, root) {
  const attention = [];
  let task_at = null;
  for (const t of Object.values(registry?.tasks || {})) {
    const at = (Array.isArray(t.history) && t.history.at(-1)?.ts) || t.created_at;
    if (typeof at === 'string' && Number.isFinite(Date.parse(at)) && (!task_at || Date.parse(at) > Date.parse(task_at))) task_at = at;
    if (['completed', 'failed'].includes(t.status)) continue;
    const reason = t.reeval_pending ? 'Scope review' : t.status === 'decision' ? 'Decision needed' : t.status === 'review' ? 'Review needed' : '';
    if (reason) attention.push(`${reason}: ${t.name || t.task_id}`);
  }
  if (registry) attention.push(...humanSteps(registry, root));
  return { task_at, attention };
}

// Ready human steps of the signed route. A step behind an unfinished hard
// prerequisite is not actionable yet. Reads only the public scope and key.
function humanSteps(registry, root) {
  const pid = registry.project.project_id;
  const state = join(root, 'state');
  const keys = join(state, 'keys');
  const plain = (path) => {
    const info = lstatSync(path, { throwIfNoEntry: false });
    return info?.isFile() && info.size <= 1024 * 1024 ? readFileSync(path, 'utf8') : null;
  };
  try {
    if (![state, keys].every((dir) => lstatSync(dir, { throwIfNoEntry: false })?.isDirectory())) return [];
    const scope = plain(join(state, 'scope.json'));
    const pub = plain(join(keys, `${pid}.ed25519.pub`));
    if (!scope || !pub) return [];
    const signed = JSON.parse(scope);
    if (signed.manifest?.project_id !== pid || !verifyManifest(signed, pub).ok) return [];
    const task = (id) => (Object.hasOwn(registry.tasks, id) ? registry.tasks[id] : null);
    return (signed.manifest.deliverables || []).filter((d) => {
      const t = task(d.id);
      return d.requires?.human_input === true && !(t && (t.status !== 'pending' || t.reeval_pending))
        && !(d.requires.depends_on || []).some((dep) => dep.strength === 'hard' && task(dep.id)?.status !== 'completed');
    }).map((d) => `Human input: ${d.name}`);
  } catch { return []; } // An unreadable scope must not erase the checkpoint.
}

// Home needs the viewer's own projects, plus where each one left off for
// those allowed to read its memory. Never the memory itself or its location.
function shapeForViewer(s, tree, user) {
  s.viewer_id = user.user_id;
  s.security = {
    human: user.kind === 'human', enrolled: !!user.two_factor,
    owner: user.kind === 'human' && user.clearance === 'owner' && tree.admin_id === user.user_id,
    eligible: individualOwner(tree, user), mode: tree.locker?.approval_mode === 'individual' ? 'individual' : 'independent',
  };
  s.can_enroll = canDo(user, 'create-project');
  const mine = (id) => Object.hasOwn(tree.projects, id) && entitledTo(tree, user, id);
  s.tree.projects = s.tree.projects.filter((p) => entitledTo(tree, user, p.project_id));
  s.projects = s.projects.filter((p) => isTop(user) || mine(p.project_id));
  s.threads = s.threads.filter((t) => isTop(user) || mine(t.project_id));
  if (!isTop(user)) {
    s.tree.users = s.tree.users.filter((u) => u.user_id === user.user_id);
    for (const key of ['audit_ok', 'audit_checked', 'first_bad', 'metrics_total', 'dropped']) delete s[key];
  }
  for (const item of s.tree.projects) {
    const p = tree.projects[item.project_id];
    item.lifecycle = p.lifecycle;
    item.registered_at = p.registered_at;
    item.last_checkin_at = p.last_checkpoint?.at || null;
    if (!existsSync(p.canonical_root)) item.unavailable = true;
    if (!ownsContext(user, p.project_id)) continue;
    try {
      const { projectRoot, registry } = enrolledProject(tree, p.project_id);
      const memory = readContinuity(projectRoot, p.project_id, p);
      const recent = memory.history.at(-1);
      item.resume = {
        next: nextStep(memory), summary: recent?.summary || '', at: recent?.at || null,
        blocker: recent?.blocker || '', has_brief: !!(memory.objective || recent),
        ...taskSignals(registry, projectRoot),
      };
    } catch { item.unavailable = true; }
  }
}

// Full working memory is for the owner/master who administers the project.
const ownsContext = (user, pid) => isTop(user) && isAdminFor(user, pid);

// Reporting follows the computer account, so only a one-person dashboard reports.
export function soloReportingOwner(tree, user) {
  return user?.kind === 'human' && user.status === 'active' && user.clearance === 'owner' && tree.admin_id === user.user_id
    && Object.values(tree.users).every((u) => u.kind === 'model' || u.user_id === user.user_id);
}

const maskPurchase = (e) => (String(e.action).startsWith('purchase-') ? { ...e, target: maskSerial(e.target) } : e);

function isLarge(files) {
  return files.some((f) => f.size > 256 * 1024)
    || files.reduce((total, f) => total + (f.size || 0), 0) > 10 * 1024 * 1024;
}

function continuationOf(tree, pid) {
  try {
    const { p, projectRoot, registry } = enrolledProject(tree, pid);
    const memory = readContinuity(projectRoot, pid, p);
    return {
      objective: memory.objective, constraints: memory.constraints,
      latest: memory.history.at(-1) || null, next: nextStep(memory), history: memory.history,
      brief: localBrief(projectRoot, memory,
        registry || (p.name ? { project: { name: p.name }, tasks: {} } : null)),
      draft: readDraft(projectRoot, memory),
      // Past the full-traveler caps: recommend context only before export.
      large_transfer: isLarge(Object.values(p.files_manifest?.files || {})),
    };
  } catch (e) { return { error: e.message }; }
}

async function readBody(req, limit = Infinity) {
  const chunks = [];
  let size = 0;
  // An oversized body is drained, not kept, so the refusal still reaches the client.
  for await (const c of req) if ((size += c.length) <= limit) chunks.push(c);
  if (size > limit) throw new Error('request too large');
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
  catch { return {}; }
}

function inspectFiles(res, project, progress) {
  return new Promise((resolveScan, reject) => {
    const worker = new Worker(new URL('./qtr-verify-worker.mjs', import.meta.url), {
      workerData: { manifest: project.files_manifest, root: project.canonical_root }, execArgv: [],
    });
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      res.off('close', cancel);
      void worker.terminate();
      if (result) resolveScan(result);
      else reject(new Error('File check unavailable'));
    };
    const cancel = () => finish(null);
    const limit = setTimeout(cancel, 10 * 60 * 1000);
    res.once('close', cancel);
    worker.on('error', cancel);
    worker.on('exit', cancel);
    worker.on('message', msg => {
      if (settled) return;
      if (msg.result) finish(msg.result);
      else if (progress && !res.writableNeedDrain) progress(msg);
    });
  });
}

export function startServer(root, { port = 4173, host = '127.0.0.1', recovery = null, onUsage = reportEvent, install = createInstaller() } = {}) {
  // Optional API token: set QUITTARY_DASH_TOKEN to require the x-qtr-token
  // header on every request. Header-only: query-string tokens leak into
  // browser history and proxy logs. Off by default for single-user
  // localhost use; on for any shared-account machine.
  const token = process.env.QUITTARY_DASH_TOKEN || null;
  const localRecovery = host === '127.0.0.1' ? recovery : null;
  // Auth throttling: per-user failure counting with a lockout window.
  // localhost-only doesn't mean trusted - any local process can POST.
  const security = dashboardSecurity(root);
  const mcp = mcpBroker(root);
  const authFails = new Map(); // user_id -> {count, lockedUntil}
  const verified = new Map(); // project_id -> last manifest check
  let activeScans = 0;
  const AUTH_MAX_FAILS = 5, AUTH_LOCK_MS = 60_000;
  const server = createServer((req, res) => {
    const url = new URL(req.url, `http://${host}`);
    if (token) {
      if (req.headers['x-qtr-token'] !== token) {
        res.writeHead(401); res.end('unauthorized');
        return;
      }
    }
    if (url.pathname === '/api/mcp/read' || url.pathname === '/api/admin/mcp') {
      const admin = url.pathname === '/api/admin/mcp';
      const authority = '127.0.0.1:' + server.address().port;
      res.setHeader('cache-control', 'no-store');
      res.setHeader('content-type', 'application/json');
      // The browser route needs this origin; the MCP route refuses any browser.
      if (host !== '127.0.0.1' || req.socket.remoteAddress !== '127.0.0.1' || req.method !== 'POST'
          || req.headers.host !== authority || req.headers['content-type'] !== 'application/json'
          || (admin ? req.headers.origin !== 'http://' + authority
            : req.headers.origin !== undefined || req.headers['x-qtr-mcp'] !== '1')) {
        res.writeHead(403); res.end('{}');
        return;
      }
      readBody(req, 4096)
        .then((body) => res.end(JSON.stringify(admin ? mcp.manage(req.headers['x-qtr-session'], body) : mcp.read(body))))
        .catch(() => res.end(JSON.stringify(admin
          ? { error: 'Could not update the workspace connection. Check owner access, active folder, sign-in and authenticator.' }
          : { isError: true, content: [{ type: 'text', text: 'Read unavailable. Check the workspace and owner approval.' }] })));
      return;
    }
    if (url.pathname === '/api/admin/install-update') {
      const authority = '127.0.0.1:' + server.address().port;
      res.setHeader('cache-control','no-store');
      res.setHeader('content-type','application/json');
      if (host !== '127.0.0.1' || req.socket.remoteAddress !== '127.0.0.1' || req.method !== 'POST' || req.headers.host !== authority || req.headers.origin !== 'http://' + authority || req.headers['content-type'] !== 'application/json') {
        res.writeHead(403); res.end(JSON.stringify({error:'Use the local 127.0.0.1 dashboard.'})); return;
      }
      const authorize = () => {
        const { user } = verifySession(loadTree(root),req.headers['x-qtr-session']);
        if (user.kind !== 'human' || user.clearance !== 'owner' || res.destroyed) throw new Error('Owner required');
      };
      readBody(req,1024).then(async body => {
        try { authorize(); } catch { res.writeHead(403); return {error:'Sign in as the workspace owner.'}; }
        if (body?.confirm !== true || typeof body.version !== 'string' || Object.keys(body).length !== 2) return {error:'Confirm the exact update first.'};
        loadProject(root);
        return install({root, port:server.address().port, version:body.version, authorize});
      }).then(result=>res.end(JSON.stringify(result))).catch(()=>{
        res.writeHead(400);res.end(JSON.stringify({error:'Installation could not be verified. Your original launcher and workspace were not replaced. Check npm, disk space and workspace access, then check for updates again.'}));
      });
      return;
    }
    if (url.pathname === '/api/owner-recovery') {
      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'no-store');
      const authority = '127.0.0.1:' + server.address().port;
      if (!localRecovery || req.method !== 'POST' || req.socket.remoteAddress !== '127.0.0.1'
          || req.headers.host !== authority || req.headers.origin !== 'http://' + authority
          || req.headers['content-type'] !== 'application/json') {
        res.writeHead(403); res.end(JSON.stringify({ error: 'Use the local Quittary window to recover this workspace.' }));
        return;
      }
      readBody(req, 4096).then((body) => {
        const id = localRecovery.redeem(body.code, body.password);
        if (!id) { res.writeHead(400); res.end(JSON.stringify({ error: 'Invalid or expired code. Type recover in the dashboard terminal for a new one.' })); return; }
        authFails.delete(id);
        res.end(JSON.stringify({ user_id: id }));
      }).catch(() => {
        res.writeHead(400); res.end(JSON.stringify({ error: 'Could not confirm the reset. Check the workspace and try signing in.' }));
      });
      return;
    }
    // --- admin/auth surface -------------------------------------------------
    // Write endpoints require a session token (x-qtr-session header).
    // Admin-only endpoints additionally require clearance 'admin'.
    if (url.pathname.startsWith('/api/admin/') || url.pathname === '/api/auth'
        || url.pathname === '/api/checkout' || url.pathname === '/api/checkin'
        || url.pathname === '/api/deliverable' || url.pathname === '/api/file-write') {
      res.setHeader('content-type', 'application/json');
      let completedEvent;
      const handle = async () => {
        if (url.pathname === '/api/admin/security') {
          res.setHeader('cache-control', 'no-store');
          const authority = '127.0.0.1:' + server.address().port;
          if (req.method !== 'POST' || host !== '127.0.0.1' || req.headers.host !== authority
              || req.headers.origin !== 'http://' + authority || req.headers['content-type'] !== 'application/json')
            return { error: 'Open the local dashboard at its 127.0.0.1 address.' };
        }
        const body = await readBody(req, url.pathname === '/api/admin/intake' ? 128 * 1024 : url.pathname === '/api/admin/security' ? 4096 : Infinity);
        const tree = loadTree(root);
        const session = () => verifySession(tree, req.headers['x-qtr-session']);
        const account = (operation) => withAccountLock(root, req.headers['x-qtr-session'], operation);
        switch (url.pathname) {
          case '/api/auth': {
            const key = String(body.user_id || '?');
            const rec = authFails.get(key);
            if (rec && rec.lockedUntil > Date.now())
              return { error: 'too many attempts - try again later' };
            try {
              const tok = dashboardLogin(root, { user_id: body.user_id, password: body.password, second_factor: body.second_factor });
              authFails.delete(key);
              return { token: tok };
            } catch (e) {
              if (e.code === 'EEXIST' || e.message.startsWith('qtr-tree: locked:'))
                return { error: 'Workspace busy. Try signing in again in a moment.' };
              const n = (rec ? rec.count : 0) + 1;
              authFails.set(key, { count: n, lockedUntil: n >= AUTH_MAX_FAILS ? Date.now() + AUTH_LOCK_MS : 0 });
              throw e;
            }
          }
          case '/api/admin/security':
            return account((fresh, actor) => security.update(fresh, actor, req.headers['x-qtr-session'], body));
          case '/api/admin/users': {
            const { user } = session();
            if (!isTop(user)) return { error: 'owner or master access required' };
            return treeStatus(root);
          }
          case '/api/admin/add-user': {
            const { user } = session();
            const g = adminGate(user, 'invite-users'); if (g) return { error: g };
            // Master is allaccess: every project, every cap, org tool
            // approval, project deletion. Minting one is owner-only -
            // the same gate grantMaster enforces for promotions.
            if (body.clearance === 'master' && user.clearance !== 'owner')
              return { error: 'owner clearance required to mint master' };
            const u = addUser(tree, body);
            saveTree(tree, root);
            return { added: u.user_id };
          }
          case '/api/admin/grant-master': {
            // The acknowledge gate is server-side, not a UI checkbox.
            const promoted = grantMaster(tree, root, req.headers['x-qtr-session'], {
              user_id: body.user_id, acknowledge_master: body.acknowledge === true });
            return { user_id: promoted.user_id, clearance: promoted.clearance };
          }
          case '/api/admin/continuity': {
            const { user } = session();
            const pid = String(body.project_id || '');
            if (!ownsContext(user, pid)) return { error: 'owner or master access required' };
            const { p, projectRoot } = enrolledProject(tree, pid);
            if (body.kind === 'intent') saveIntent(projectRoot, pid, body.fields);
            else if (body.kind === 'checkpoint') checkpoint(projectRoot, pid, body.fields);
            else return { error: 'kind must be intent or checkpoint' };
            if (body.kind === 'checkpoint' && body.draft_id) consumeDraft(projectRoot, body.draft_id);
            let warning;
            try { syncBrief(projectRoot, p); } catch (e) { warning = `project brief not refreshed: ${e.message}`; }
            appendAudit(join(root, 'state', 'audit.jsonl'), { actor: user.user_id, action: `continuity-${body.kind}`, target: pid, signingKey: loadProjectSigningKey(root) });
            if (body.kind === 'checkpoint' && soloReportingOwner(tree, user)) completedEvent = 'checkpoint-saved';
            return { ok: true, warning };
          }
          case '/api/admin/example': {
            const { user } = session();
            if (!isTop(user)) return { error: 'owner or master access required' };
            if (body.action === 'hide') {
              for (const x of Object.values(tree.projects).filter((x) => x.example && x.lifecycle === 'active'))
                setLifecycle(tree, root, req.headers['x-qtr-session'], { project_id: x.project_id, lifecycle: 'archived' });
              return { ok: true };
            }
            const made = createExample(tree, root);
            appendAudit(join(root, 'state', 'audit.jsonl'), { actor: user.user_id, action: 'example-created', target: made.project_id, signingKey: loadProjectSigningKey(root) });
            return made;
          }
          case '/api/admin/project-name': {
            const { user } = session();
            const pid = String(body.project_id || '');
            if (!isTop(user)) return { error: 'owner or master access required' };
            if (!Object.hasOwn(tree.projects, pid)) return { error: 'unknown project' };
            const name = String(body.name ?? '').trim();
            if (name.length > 100) return { error: 'name is limited to 100 characters' };
            const { p, projectRoot, registry } = enrolledProject(tree, pid);
            p.name = name || null;
            if (registry) {
              registry.project.name = name || pid;
              saveRegistry(registry, join(projectRoot, 'state', 'registry.json'));
            }
            saveTree(tree, root);
            let warning;
            try { syncBrief(projectRoot, p); } catch (e) { warning = `brief not refreshed: ${e.message}`; }
            appendAudit(join(root, 'state', 'audit.jsonl'), { actor: user.user_id, action: 'project-renamed', target: pid, signingKey: loadProjectSigningKey(root) });
            return { ok: true, warning };
          }
          case '/api/admin/operator-brief': {
            const { user } = session();
            const pid = String(body.project_id || '');
            if (!isTop(user)) return { error: 'owner or master access required' };
            if (!Object.hasOwn(tree.projects, pid)) return { error: 'unknown project' };
            if (typeof body.text !== 'string') return { error: 'text must be a string' };
            const text = body.text.trim();
            if (text.length > 2000) return { error: 'the instruction is limited to 2000 characters' };
            if (scanForSecrets(text).length) return { error: 'that looks like it contains a secret - remove it first' };
            tree.projects[pid].operator_brief = text ? { text, at: new Date().toISOString() } : null;
            saveTree(tree, root);
            appendAudit(join(root, 'state', 'audit.jsonl'), { actor: user.user_id, action: 'operator-brief-updated', target: pid, signingKey: loadProjectSigningKey(root) });
            return { ok: true };
          }
          case '/api/admin/discard-draft': {
            const { user } = session();
            const pid = String(body.project_id || '');
            if (!isTop(user) || !ownsContext(user, pid)) return { error: 'owner or master access required' };
            const { p, projectRoot } = enrolledProject(tree, pid);
            const draft = readDraft(projectRoot, readContinuity(projectRoot, pid, p));
            return draft && draft.id === body.draft_id && consumeDraft(projectRoot, draft.id)
              ? { ok: true } : { error: 'that draft is no longer current' };
          }
          case '/api/admin/travel': {
            const { user } = session();
            const pid = String(body.project_id || '');
            if (!ownsContext(user, pid)) return { error: 'owner or master access required' };
            const { p, projectRoot, enrolledRoots } = enrolledProject(tree, pid);
            const contextOnly = body.context_only === true;
            const passphrase = body.encrypt === true ? body.traveler_passphrase : null;
            if (body.encrypt === true && (typeof passphrase !== 'string' || passphrase.length < 12))
              return { error: 'the transfer passphrase needs at least 12 characters' };
            account((fresh, actor) => {
              if (actor.clearance !== user.clearance || actor.user_id !== user.user_id) throw new Error('Account changed; please retry.');
              security.traveler(fresh, actor, body.action_code);
            });
            // Returned in the response only: /api/download serves any session.
            const { text, bundle, findings } = exportBundle(projectRoot, {
              working: true, project: p, enrolledRoots, keyPass: body.key_pass || undefined, contextOnly });
            if (findings.length) return { error: `refusing to export: ${findings.join('; ')}` };
            appendAudit(join(root, 'state', 'audit.jsonl'), { actor: user.user_id, action: 'traveler-created', target: pid, signingKey: loadProjectSigningKey(root) });
            if (soloReportingOwner(tree, user)) completedEvent = 'traveler-created';
            return {
              bundle_text: passphrase ? lockTraveler(text, passphrase) : text, encrypted: !!passphrase,
              signer_pub: bundle.signer.public_pem, key_id: bundle.signer.key_id, context_only: contextOnly,
            };
          }
          case '/api/admin/brief': {
            const saved = setProjectBrief(tree, root, req.headers['x-qtr-session'], {
              project_id: body.project_id, description: body.description,
              deliverables: body.deliverables, needs: body.needs });
            return { ok: true, warning: saved.continuity_warning };
          }
          case '/api/admin/export': {
            const { user } = session();
            const g = adminGate(user, 'issue-licenses'); if (g) return { error: g };
            // Browser flow: write bundle + signer pubkey into state/exports,
            // return download paths. The receiver needs BOTH files - the
            // pubkey is the out-of-band trust pin, not a secret.
            let source = root, selected = {};
            if (body.project_id) {
              const pid = String(body.project_id);
              if (!isAdminFor(user, pid)) return { error: 'admin for this project required' };
              const { p, projectRoot, enrolledRoots } = enrolledProject(tree, pid);
              source = projectRoot;
              selected = { project: p, enrolledRoots };
            }
            const { text, bundle, findings } = exportBundle(source, {
              ...selected, includeContent: body.include_content === true, keyPass: body.key_pass || undefined });
            if (findings.length) return { error: `refusing to export: ${findings.join('; ')}` };
            const dir = join(root, 'state', 'exports');
            mkdirSync(dir, { recursive: true });
            const stamp = new Date().toISOString().replace(/[:.]/g, '-');
            const out = join(dir, `${bundle.project_id}-${stamp}.qtb.json`);
            const pub = join(dir, `signer-${bundle.signer.key_id}.pem`);
            writeFileSync(out, text, 'utf8');
            writeFileSync(pub, bundle.signer.public_pem, 'utf8');
            appendAudit(join(root, 'state', 'audit.jsonl'), { actor: user.user_id, action: 'bundle-exported', target: out, signingKey: loadProjectSigningKey(root) });
            return { bundle: basename(out), pubkey: basename(pub), signer_key_id: bundle.signer.key_id };
          }
          case '/api/admin/import': {
            // Staged verify -> pin -> confirm, entirely from memory: an
            // inbound (possibly decrypted) traveler is never saved here.
            // confirmed=false returns the preview (signer fingerprint,
            // license, seal state) so the human verifies out-of-band first.
            const { user } = session();
            if (!isAdminish(user)) return { error: 'admin required' };
            const text = String(body.bundle_text || '');
            const tp = join(root, 'state', 'trusted-keys.json');
            const target = body.target_dir ? resolve(body.target_dir) : join(root, 'restored');
            const options = { trustedKeysPath: tp, travelerPassphrase: body.traveler_passphrase || null };
            // The first preview precedes folder selection. Check the real destination before pinning.
            const preview = importBundleText(text, body.confirmed === true ? target : null, options);
            // Working memory is the owner's: the same rule as creating it.
            if (preview.working && !isTop(user)) return { error: 'owner or master access required to open a working traveler' };
            let r = preview;
            if (body.confirmed === true) {
              account((fresh, actor) => {
                if (actor.clearance !== user.clearance || actor.user_id !== user.user_id) throw new Error('Account changed; please retry.');
                security.traveler(fresh, actor, body.action_code);
              });
              // Trust is written only for the signer of a traveler that opened and verified.
              if (body.pin_key_id && body.pin_pubkey) {
                if (preview.signer_key_id !== body.pin_key_id)
                  return { error: 'the signer does not match the fingerprint you confirmed' };
                pinSignerKey(tp, { key_id: body.pin_key_id, public_pem: body.pin_pubkey, project_id: preview.project_id, note: 'pinned via dashboard' });
              }
              r = importBundleText(text, target, { ...options, confirmed: true });
            }
            if (r.staged && r.recovery.agent_brief)
              r.brief = readFileSync(join(r.target, 'state', 'CONTINUE.md'), 'utf8');
            appendAudit(join(root, 'state', 'audit.jsonl'), { actor: user.user_id, action: r.staged ? 'bundle-imported' : 'bundle-staged', target: r.project_id || 'inbound', signingKey: loadProjectSigningKey(root) });
            if (r.staged && r.recovery.agent_brief && r.audit_chain_ok && soloReportingOwner(tree, user)) completedEvent = 'traveler-restored';
            return r;
          }
          case '/api/admin/ship': {
            // Deliver to a licensee: minted grant + per-recipient forensic
            // marks in plain .txt files + optional seal to their delivery key +
            // the delivery recorded in state/marks.json. All buttons, no
            // terminal: returns state/exports files for download.
            const { user } = session();
            const g = adminGate(user, 'issue-licenses'); if (g) return { error: g };
            const licensee = String(body.licensee || '').trim();
            if (!licensee) return { error: 'licensee id required' };
            const pid = String(body.project_id || '');
            if (!pid) return { error: 'project_id required' };
            if (!isAdminFor(user, pid)) return { error: 'admin for this project required' };
            const { p, projectRoot, enrolledRoots } = enrolledProject(tree, pid);
            const { privatePem, publicPem, key_id } = loadLicensorKeys(projectRoot, pid,
              { passphrase: body.key_pass || undefined });
            const grant = issueGrant({ privatePem, key_id }, {
              project_id: pid,
              licensee: {
                id: licensee,
                delivery_pubkey: body.delivery_pub ? String(body.delivery_pub) : undefined,
              },
              ttl_ms: body.ttl_ms ? Number(body.ttl_ms) : undefined,
            });
            const { text, findings, marking } = exportBundle(projectRoot, {
              project: p, enrolledRoots,
              includeContent: body.include_content === true,
              license: grant, keyPass: body.key_pass || undefined,
            });
            if (findings.length) return { error: `refusing to ship: ${findings.join('; ')}` };
            const dir = join(root, 'state', 'exports');
            mkdirSync(dir, { recursive: true });
            const stamp = new Date().toISOString().replace(/[:.]/g, '-');
            const safe = licensee.replace(/[^a-z0-9._-]/gi, '_');
            const out = join(dir, `ship-${safe}-${stamp}.qtb.json`);
            const pub = join(dir, `ship-${safe}-${stamp}-signer.pem`);
            const grj = join(dir, `ship-${safe}-${stamp}-grant.json`);
            writeFileSync(out, text, 'utf8');
            writeFileSync(pub, publicPem, 'utf8');
            writeFileSync(grj, JSON.stringify(grant, null, 2) + '\n', 'utf8');
            appendAudit(join(root, 'state', 'audit.jsonl'), { actor: user.user_id, action: 'deliverable-shipped', target: `${licensee}:${basename(out)}`, signingKey: loadProjectSigningKey(root) });
            // Hosted pickup: upload the signed bundle to the delivery
            // surface so the recipient needs nothing installed - a link.
            let pickup = null;
            if (body.publish === true) {
              try {
                const reg_url = (body.registry || 'https://quittary.dev').replace(/\/$/, '');
                const up = await fetch(`${reg_url}/api/shipment`, {
                  method: 'POST', headers: { 'content-type': 'application/json' },
                  body: text, signal: AbortSignal.timeout(15000),
                });
                const d = await up.json();
                if (up.ok) pickup = { url: d.url, expires_days: d.expires_days };
              } catch { /* publish is best-effort - files already downloaded */ }
            }
            return {
              files: [basename(out), basename(pub), basename(grj)],
              pickup,
              sealed: !!body.delivery_pub,
              marked: marking.marked > 0,
              marked_files: marking.marked,
              unmarked_files: marking.unmarked,
              note: 'send the recipient the bundle + signer pem; the grant is your copy of the terms',
            };
          }
          case '/api/deliverable': {
            return markDeliverable(tree, root, req.headers['x-qtr-session'], {
              project_id: body.project_id, deliverable_id: body.deliverable_id, done: body.done === true });
          }
          case '/api/file-write': {
            // Editing through the workspace: same tier gate as reading,
            // plus you must hold the checkout (or administer the project).
            // The manifest re-hashes the saved file so a legitimate edit
            // doesn't masquerade as drift; the write itself is audited.
            const { user } = session();
            const pid = String(body.project || ''), rel = String(body.path || '');
            const p = tree.projects[pid];
            if (!p || !entitledTo(tree, user, pid)) return { error: 'not assigned to this project' };
            const holder = Object.values(tree.checkouts || {})
              .some((c) => c.project_id === pid && c.user_id === user.user_id
                && (!c.expires_at || Date.parse(c.expires_at) > Date.now()));
            if (!holder && !isAdminFor(user, pid)) return { error: 'check the project out to edit its files' };
            const entry = p.files_manifest && p.files_manifest.files[rel];
            if (!entry) return { error: 'not in project manifest - new files land via the CLI scan' };
            const ftier = entry.tier || 'internal';
            if (TIERS.indexOf(ftier) > clearTierOf(user)) return { error: `'${ftier}' is above your clearance tier` };
            const text = String(body.text ?? '');
            if (text.length > 262144) return { error: 'write cap is 256KB' };
            const projRoot = realpathSync(p.canonical_root);
            const full = join(projRoot, rel);
            const resolvedDir = realpathSync(dirname(full));
            if (resolvedDir !== projRoot && !resolvedDir.startsWith(projRoot + sep))
              return { error: 'path escapes project root' };
            writeFileSync(full, text, 'utf8');
            entry.sha256 = createHash('sha256').update(text, 'utf8').digest('hex');
            entry.size = Buffer.byteLength(text, 'utf8');
            saveTree(tree, root);
            appendAudit(join(root, 'state', 'audit.jsonl'), { actor: user.user_id, action: 'file-edited', target: `${pid}:${rel}`, signingKey: loadProjectSigningKey(root) });
            return { ok: true, path: rel, size: entry.size };
          }
          case '/api/admin/lock-user': {
            const { user } = session();
            const g = adminGate(user, 'remove-users'); if (g) return { error: g };
            const r = lockUser(tree, body.user_id, body.locked !== false);
            saveTree(tree, root);
            return { user_id: r.user_id, status: r.status };
          }
          case '/api/admin/assign': {
            return assignProject(tree, root, req.headers['x-qtr-session'], body);
          }
          case '/api/admin/locker-declare': {
            const t = declareLockerTool(tree, root, req.headers['x-qtr-session'], {
              tool_id: body.tool_id, capability: body.capability, note: body.note || '', org: body.org === true });
            return { declared: t.tool_id, status: t.status };
          }
          case '/api/admin/budget': {
            // Usage controls: per-project currency/time/tool caps plus the
            // disclosure cap (what fraction of the manifest any one user
            // may ever be served). Audit-signed via setBudget/caps-set.
            const { user } = session();
            const b = setBudget(tree, root, req.headers['x-qtr-session'], {
              project_id: body.project_id, currency: body.currency || 'USD',
              total: body.total ?? null, per_deliverable: body.per_deliverable || {},
              time_cap_ms: body.time_cap_ms ?? null, tool_cap_units: body.tool_cap_units ?? null });
            if (body.disclosure_cap !== undefined) {
              if (!Number.isFinite(body.disclosure_cap) || body.disclosure_cap <= 0 || body.disclosure_cap > 1)
                return { error: 'disclosure_cap must be a fraction 0..1' };
              const p = tree.projects[body.project_id];
              p.disclosure_cap = body.disclosure_cap;
              saveTree(tree, root);
              appendAudit(join(root, 'state', 'audit.jsonl'), { actor: user.user_id, action: 'caps-set', target: `${body.project_id}:disclosure=${body.disclosure_cap}`, signingKey: loadProjectSigningKey(root) });
            }
            return { ok: true, budget: b };
          }
          case '/api/admin/spend': {
            const r = recordSpend(tree, root, req.headers['x-qtr-session'], {
              project_id: body.project_id, deliverable: body.deliverable || null,
              kind: body.kind, amount: body.amount ?? null,
              tool_id: body.tool_id || null, units: body.units ?? null,
              ms: body.ms ?? null, note: body.note || '' });
            return { ok: true, at: r.at };
          }
          case '/api/admin/locker-decide': {
            return account((fresh, actor) => {
              const decide = () => decideLockerTool(fresh, root, req.headers['x-qtr-session'], {
                tool_id: body.tool_id, approve: body.approve === true, reason: body.reason || '',
                confirm_self: body.confirm_self === true, action_code: body.action_code });
              return body.confirm_self === true ? security.limited(actor, decide) : decide();
            });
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
            if (!isTop(user)) return { error: 'owner or master access required' };
            return discover(body.path || '');
          }
          case '/api/admin/intake': {
            // Read-only: previews documents and checks a reply. Writes nothing.
            res.setHeader('Cache-Control', 'no-store');
            if (req.method !== 'POST') return { error: 'POST required' };
            const { user } = session();
            if (!isTop(user)) return { error: 'owner or master access required' };
            const allowed = ['action', 'project_id', 'path', 'extra', 'fingerprint', 'reply'];
            if (!body || Object.keys(body).some((k) => !allowed.includes(k))) return { error: 'unexpected field in request' };
            if (!['preview', 'ask', 'review'].includes(body.action)) return { error: 'action must be preview, ask or review' };
            if ((body.project_id === undefined) === (body.path === undefined)) return { error: 'choose either a project or a folder' };
            let pid = body.project_id;
            let dir;
            if (pid === undefined) {
              const g = adminGate(user, 'create-project'); if (g) return { error: g };
              // No network shares or device paths, before anything touches them.
              const local = (p) => typeof p === 'string' && isAbsolute(p) && !/^[\\/]{2}/.test(p);
              if (!local(body.path)) return { error: 'enter the full path of a folder on this computer' };
              if (!existsSync(body.path)) return { error: 'that folder does not exist on this computer' };
              dir = realpathSync(body.path);
              if (!local(dir)) return { error: 'enter the full path of a folder on this computer' };
              pid = Object.values(tree.projects).find((x) => samePath(x.canonical_root, dir))?.project_id;
            }
            let excludeRoots = Object.values(tree.projects).map((x) => x.canonical_root);
            if (pid !== undefined) {
              if (typeof pid !== 'string' || !ownsContext(user, pid)) return { error: 'owner or master access required' };
              ({ projectRoot: dir, enrolledRoots: excludeRoots } = enrolledProject(tree, pid));
            }
            const snapshot = () => prepareIntake(dir, { extra: body.extra, excludeRoots });
            const packet = snapshot();
            if (body.action === 'preview') {
              return { sources: packet.sources, fingerprint: packet.fingerprint, omitted: packet.omitted,
                local_model: packet.local_model, message: intakeMessage(packet) };
            }
            const changed = { error: 'the sources changed - preview again' };
            if (body.fingerprint !== packet.fingerprint) return changed;
            const draft = body.action === 'ask' ? await askLocal(packet) : reviewIntake(packet, body.reply);
            // The model may take a while: the session and the sources must still hold.
            if (!isTop(verifySession(loadTree(root), req.headers['x-qtr-session']).user))
              return { error: 'owner or master access required' };
            if (snapshot().fingerprint !== packet.fingerprint) return changed;
            return { draft };
          }
          case '/api/admin/enroll': {
            const { user } = session();
            const g = adminGate(user, 'create-project'); if (g) return { error: g };
            // Enrolling again would replace the project's assignments and brief.
            if (Object.hasOwn(tree.projects, body.project_id))
              return { error: `project '${body.project_id}' is already enrolled` };
            if (typeof body.canonical_root !== 'string' || !existsSync(body.canonical_root)
                || !statSync(body.canonical_root).isDirectory())
              return { error: 'that folder does not exist on this computer' };
            const folder = realpathSync(body.canonical_root);
            const holder = Object.values(tree.projects).find((x) => samePath(x.canonical_root, folder));
            if (holder) return { error: `that folder is already enrolled as '${holder.project_id}'` };
            const registryPath = join(folder, 'state', 'registry.json');
            const known = existsSync(registryPath) ? loadRegistry(registryPath).project.project_id : null;
            if (known && known !== body.project_id)
              return { error: `that folder is registered as '${known}' - use '${known}' as the Project ID` };
            // Scan first: a failed scan must not leave a half-enrolled project.
            const policy = Array.isArray(body.content_policy) ? body.content_policy : [];
            const manifest = scanProjectFiles(folder, { policy });
            const p = registerTreeProject(tree, root, {
              project_id: body.project_id,
              canonical_root: folder,
              required_clearance: body.required_clearance || 'operator',
              content_policy: Array.isArray(body.content_policy) ? body.content_policy : [],
            });
            const given = String(body.name || '').trim().slice(0, 100);
            const restoredName = known && loadRegistry(registryPath).project.name;
            p.name = given || (restoredName && restoredName !== p.project_id ? restoredName : null);
            let warning;
            const objective = String(body.objective || '').trim();
            if (objective && isTop(user)) {
              // Never replaces an objective that came with a restored folder.
              try {
                if (!readContinuity(folder, p.project_id).objective) saveIntent(folder, p.project_id, { objective });
              } catch (e) { warning = `objective not saved: ${e.message}`; }
            }
            // Only explicit input overrides a brief restored with the folder.
            if (typeof body.status_line === 'string' && body.status_line) p.status_line = body.status_line;
            if (Array.isArray(body.next_steps)) p.next_steps = body.next_steps.filter((s) => typeof s === 'string');
            p.files_manifest = manifest;
            saveTree(tree, root);
            return { project_id: p.project_id, files: p.files_manifest.count, warning };
          }
          case '/api/admin/activate': {
            const { user } = session();
            if (!isTop(user)) return { error: 'owner or master access required' };
            // Only the default issuer: a request body never picks the endpoint.
            const { purchase, note } = await activatePurchase(root, body.serial);
            return purchase.verified && !note ? { ok: true }
              : { error: note || 'the serial could not be verified' };
          }
          case '/api/admin/reverify': {
            const { user } = session();
            if (!isTop(user)) return { error: 'owner or master access required' };
            await reverifySubscription(root);
            return { ok: true };
          }
          case '/api/checkout':
            return checkout(tree, root, req.headers['x-qtr-session'], body.project_id,
              { second_factor: body.second_factor });
          case '/api/checkin':
            // Session-bound: the caller must hold a live session AND be
            // the checkout owner; expired tokens are refused inside.
            // project_id resolves the caller's own live checkout (the raw
            // qtc_ token need not transit the dashboard); note writes a
            // signed checkpoint - the saved context a returner resumes into.
            return checkin(tree, root, body.checkout_token || null,
              { sessionToken: req.headers['x-qtr-session'],
                note: body.note ?? null, projectId: body.project_id || null });
          default:
            return { error: 'unknown admin endpoint' };
        }
      };
      handle()
        .then((r) => {
          res.end(JSON.stringify(r));
          if (completedEvent && !r.error) onUsage(completedEvent);
        })
        .catch((e) => { res.writeHead(400); res.end(JSON.stringify({ error: e.message })); });
      return;
    }
    // --- read surface: session-gated. No valid session -> nothing. -----
    if (url.pathname === '/api/status' || url.pathname === '/api/audit'
        || url.pathname === '/api/project' || url.pathname === '/api/file') {
      res.setHeader('content-type', 'application/json');
      if (!fsExists(join(root, 'state', 'tree.json'))) {
        res.end(JSON.stringify({ needs_setup: true }));
        return;
      }
      const tree = loadTree(root);
      let user;
      try { ({ user } = verifySession(tree, req.headers['x-qtr-session'])); }
      catch { res.writeHead(401); res.end(JSON.stringify({ error: 'auth required' })); return; }
      if (url.pathname === '/api/status') {
        const s = buildStatus(root);
        s.viewer_clearance = user.clearance;
        const orgProject = loadProject(root).registry.project.project_id;
        if (!isTop(user) && !(Object.hasOwn(tree.projects, orgProject) && entitledTo(tree, user, orgProject))) {
          s.tasks = [];
          s.lines = [];
          s.next = '';
        }
        shapeForViewer(s, tree, user);
        s.queues = buildQueues(root, tree, req.headers['x-qtr-session'], user);
        if (!isTop(user)) {
          for (const key of ['spend', 'moderation_pending', 'scope_pending', 'tool_requests']) {
            if (Array.isArray(s.queues[key])) s.queues[key] = s.queues[key].filter((item) => entitledTo(tree, user, item.project_id));
          }
        }
        const plan = s.queues.subscription;
        s.queues.subscription = isTop(user) ? { ...plan, serial: maskSerial(plan.serial) } : null;
        s.operator = buildOperatorView(root, tree, user, s, s.queues, verified);
        res.end(JSON.stringify(s));
      } else if (url.pathname === '/api/project') {
        const pid = url.searchParams.get('id') || '';
        const p = tree.projects[pid];
        if (!p) { res.writeHead(404); res.end(JSON.stringify({ error: 'no project' })); return; }
        if (!entitledTo(tree, user, pid)) { res.writeHead(403); res.end(JSON.stringify({ error: 'not assigned to this project' })); return; }
        const mode = url.searchParams.get('view');
        const streaming = mode === 'verify';
        res.setHeader('Cache-Control', 'no-store');
        function sendProject(verify, tree, user, p) {
          const { registry } = loadProject(root);
          const launcher = loadLauncher(root);
          const { entries } = readAudit(join(root, 'state', 'audit.jsonl'));
          // Older clients read one list of new files; the counts stay complete.
          const shown = verify?.tool_count && !streaming
            ? { ...verify, unexpected: [...verify.unexpected, ...verify.tool_examples].slice(0, 10) } : verify;
          const myCheckout = Object.values(tree.checkouts || {})
            .some((c) => c.project_id === pid && c.user_id === user.user_id
              && (!c.expires_at || Date.parse(c.expires_at) > Date.now()));
          res.end(JSON.stringify({
            continuation: ownsContext(user, pid) ? continuationOf(tree, pid) : undefined,
            project: {
              project_id: pid, status_line: p.status_line || null,
              name: p.name || null, example: !!p.example,
              // The one text an owner chose to share; nothing else is implied.
              operator_brief: ownsContext(user, pid)
                || (user.clearance === 'operator' && p.assigned_users.includes(user.user_id))
                ? p.operator_brief || null : undefined,
              description: p.description || null,
              deliverables: p.deliverables || [], needs: p.needs || { people: [], tools: [], materials: [] },
              next_steps: p.next_steps || [], required_clearance: p.required_clearance,
              state: p.state, lifecycle: p.lifecycle, checked_out_by: p.checked_out_by || null,
              disclosure_cap: p.disclosure_cap ?? 1,
              // A check-in note is the owner's working context.
              last_checkpoint: (ownsContext(user, pid) && p.last_checkpoint) || null,
              require_2fa: !!p.require_2fa,
              canonical_root: isAdminFor(user, pid) ? p.canonical_root : null,
            },
            verify: shown,
            folder_available: existsSync(p.canonical_root),
            can_checkout: !p.checked_out_by, can_checkin: myCheckout,
            can_brief: isAdminFor(user, pid), is_admin: isAdminFor(user, pid),
            can_edit: myCheckout || isAdminFor(user, pid),
            tasks: Object.values(registry.tasks).filter((t) => t.project_id === pid)
              .map((t) => ({ task_id: t.task_id, name: t.name, status: t.status })),
            threads: Object.values(launcher.threads).filter((t) => t.project_id === pid)
              .map((t) => ({ thread_id: t.thread_id, harness: t.harness, state: t.state })),
            activity: entries.filter((e) => e.target === pid).slice(-15).reverse()
              .map((e) => ({ ts: e.ts, actor: e.actor, action: e.action, target: e.target })),
            files: p.files_manifest
              ? Object.entries(p.files_manifest.files).map(([path, f]) => ({ path, tier: f.tier || 'internal', size: f.size }))
              : [],
            served: servedPaths(loadDisclosure(root), user.user_id).size,
          }));
        }
        if (!p.files_manifest || !p.canonical_root) {
          if (streaming) { res.writeHead(409); res.end('{}'); }
          else sendProject(null, tree, user, p);
          return;
        }
        if (mode === 'summary') { sendProject({ pending: true }, tree, user, p); return; }
        if (activeScans >= 3) { res.writeHead(503); res.end(JSON.stringify({ error: 'File checks busy' })); return; }
        const emit = msg => res.write(JSON.stringify(msg) + '\n');
        if (streaming) {
          res.setHeader('Content-Type', 'application/x-ndjson');
          emit({ finding: true });
        }
        activeScans++;
        // The original project endpoint still returns a readable record if the scan fails.
        inspectFiles(res, p, streaming ? emit : null).catch(() => null).then(result => {
          if (res.destroyed) return;
          if (streaming && !result) throw new Error('Incomplete check');
          const fresh = loadTree(root);
          const actor = verifySession(fresh, req.headers['x-qtr-session']).user;
          const current = fresh.projects[pid];
          if (!current || !entitledTo(fresh, actor, pid) || current.canonical_root !== p.canonical_root
              || JSON.stringify(current.files_manifest) !== JSON.stringify(p.files_manifest)) throw new Error('Stale check');
          if (streaming) {
            res.end(JSON.stringify({ result }) + '\n');
          } else {
            sendProject(result || { ok: null, count: current.files_manifest.count, error: 'File check incomplete' }, fresh, actor, current);
          }
          if (!result) return;
          verified.set(pid, { ok: result.ok, at: result.checked_at, otherNew: result.counts.unexpected - result.tool_count, ...result.counts });
        }).catch(() => {
          if (res.destroyed || res.writableEnded) return;
          if (streaming) res.end(JSON.stringify({ error: 'File check incomplete' }) + '\n');
          else { res.writeHead(503); res.end(JSON.stringify({ error: 'File check incomplete' })); }
        }).finally(() => { activeScans--; });
      } else if (url.pathname === '/api/file') {
        // Serving a file is itself a disclosure event: entitled-only,
        // tier-gated, cap-checked, ledgered, and signed into the audit.
        const pid = url.searchParams.get('project') || '';
        const rel = url.searchParams.get('path') || '';
        const p = tree.projects[pid];
        if (!p || !entitledTo(tree, user, pid)) { res.writeHead(403); res.end(JSON.stringify({ error: 'not assigned to this project' })); return; }
        const entry = p.files_manifest && p.files_manifest.files[rel];
        if (!entry) { res.writeHead(404); res.end(JSON.stringify({ error: 'not in project manifest' })); return; }
        const ftier = entry.tier || 'internal';
        if (TIERS.indexOf(ftier) > clearTierOf(user)) {
          res.writeHead(403); res.end(JSON.stringify({ error: `'${ftier}' is above your clearance tier` })); return;
        }
        const chk = checkDisclosureCap(loadDisclosure(root), user.user_id, new Set([rel]), p.files_manifest.count, p.disclosure_cap ?? 1);
        if (!chk.allowed) {
          res.writeHead(403); res.end(JSON.stringify({ error: `disclosure cap reached (${(chk.cap * 100).toFixed(0)}% of manifest)` })); return;
        }
        try {
          const projRoot = realpathSync(p.canonical_root);
          const full = realpathSync(join(projRoot, rel));
          if (full !== projRoot && !full.startsWith(projRoot + sep)) { res.writeHead(403); res.end(JSON.stringify({ error: 'path escapes project root' })); return; }
          const data = readFileSync(full);
          recordDisclosure(root, user.user_id, new Set([rel]));
          appendAudit(join(root, 'state', 'audit.jsonl'), { actor: user.user_id, action: 'file-served', target: `${pid}:${rel}`, signingKey: loadProjectSigningKey(root) });
          const cap = 262144;
          res.end(JSON.stringify({ path: rel, tier: ftier, size: data.length, sha256: entry.sha256, truncated: data.length > cap, text: data.subarray(0, cap).toString('utf8') }));
        } catch { res.writeHead(404); res.end(JSON.stringify({ error: 'file missing on disk' })); }
      } else {
        if (!canDo(user, 'view-changelog')) { res.writeHead(403); res.end(JSON.stringify({ error: 'view-changelog required' })); return; }
        const { entries } = readAudit(join(root, 'state', 'audit.jsonl'));
        res.end(JSON.stringify(entries.slice(-20).map(maskPurchase)
          .map(({ note, ...e }) => (isTop(user) ? { ...e, note } : e)), null, 2));
      }
      return;
    }
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(localRecovery ? HTML.replace('id="forgot" hidden', 'id="forgot"') : HTML);
    } else if (url.pathname === '/api/download' && req.method === 'GET') {
      // Export downloads: session-gated, confined to state/exports.
      const t2 = loadTree(root);
      try { verifySession(t2, req.headers['x-qtr-session']); }
      catch { res.writeHead(401); res.end('auth required'); return; }
      const dir = join(root, 'state', 'exports');
      const name = basename(String(url.searchParams.get('f') || ''));
      const full = join(dir, name);
      if (!name || !existsSync(full) || dirname(realpathSync(full)) !== realpathSync(dir)) {
        res.writeHead(404); res.end('not found'); return;
      }
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}"` });
      res.end(readFileSync(full));
    } else {
      res.writeHead(404); res.end('not found');
    }
  });
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolvePromise(server));
  });
}

// Best effort, argument array only: a failed launch leaves the server running.
function openBrowser(url) {
  const [command, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  const failed = () => console.log(`open ${url} in your browser`);
  try {
    spawn(command, args, { stdio: 'ignore', detached: true }).on('error', failed).unref();
  } catch { failed(); }
}

// CLI entry
if (process.argv[1] && process.argv[1].endsWith('qtr-serve.mjs')) {
  const root = process.cwd();
  if (process.argv.includes('--existing')) {
    // Upgrades never initialize an empty or incomplete workspace.
    if (!existsSync(join(root, 'state', 'tree.json')) || !existsSync(join(root, 'state', 'registry.json'))) {
      console.error('Existing workspace not found. Stop here and reopen your original Quittary folder. Do not run init.');
      process.exit(1);
    }
    loadTree(root);
    loadProject(root);
  }
  const pIdx = process.argv.indexOf('--port');
  const hIdx = process.argv.indexOf('--host');
  const port = pIdx >= 0 ? Number(process.argv[pIdx + 1]) : undefined;
  // --host 0.0.0.0 serves the LAN. Off-localhost always wants
  // QUITTARY_DASH_TOKEN set - the session model assumes a trusted
  // channel, and bare LAN HTTP is not one.
  const host = hIdx >= 0 ? process.argv[hIdx + 1] : undefined;
  if (host && host !== '127.0.0.1' && !process.env.QUITTARY_DASH_TOKEN)
    console.warn('warning: serving off-localhost without QUITTARY_DASH_TOKEN - set it');
  const launch = process.argv.includes('--open');
  const recovery = (!host || host === '127.0.0.1') && process.stdin.isTTY && process.stdout.isTTY
    ? ownerRecovery(root) : null;
  startServer(root, { port, host, recovery }).catch((err) => {
    // The launcher needs its own loopback listener, never a different app on the same port.
    if (!launch || (host && host !== '127.0.0.1') || err.code !== 'EADDRINUSE') throw err;
    console.log(`Port ${port ?? 4173} is busy. Opening this workspace on a free local port instead.`);
    return startServer(root, { port: 0, host: '127.0.0.1', recovery });
  }).then((s) => {
    const a = s.address();
    console.log(`quittary dashboard: http://${a.address}:${a.port}`);
    if (recovery) {
      console.log('Forgot your owner password? Type recover here and press Enter.');
      const terminal = createInterface({ input: process.stdin, output: process.stdout });
      terminal.on('line', (line) => {
        if (line.trim().toLowerCase() !== 'recover') return;
        try {
          const code = recovery.issue();
          console.log(`Owner reset for http://127.0.0.1:${a.port} only. Expires in 5 minutes. Never share this code.\n${code}`);
        } catch { console.log('No active workspace owner is available for recovery.'); }
      });
      terminal.on('SIGINT', () => { terminal.close(); s.close(); });
      s.once('close', () => terminal.close());
    }
    if (launch && process.env.QUITTARY_NO_OPEN !== '1' && a.address === '127.0.0.1')
      openBrowser(`http://127.0.0.1:${a.port}`);
  });
}
