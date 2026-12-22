// giant-performance.mjs - employee/agent performance records, interface v1.
// MANAGER-ONLY by construction: every entry point requires the
// 'performance-view' capability (or admin/top), and a subject can never
// read their own record - evaluations are written about people, not for
// them. Manager comments ride the same gate.
//
// Time accounting is two-tier per the research decision:
//   - signed_in_time_ms: sum over session records (issued_at -> expires_at,
//     capped at now). This is SESSION-BOUND time - the defensible default:
//     presence, not keystroke surveillance.
//   - deliverable time: checkout -> checkin/expiry pairs from the audit
//     chain (actor-attributed), plus task lifecycle durations from each
//     project's event stream (assigned -> terminal).
// Heartbeat-level activity tracking is the opt-in upgrade
// (tree.performance_heartbeats) - sensitive under EU works-council law;
// recorded as policy, collected by a later gate.

import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { readAudit } from './giant-audit.mjs';
import { replay } from './giant-events.mjs';
import { trustScore } from './giant-trust.mjs';
import {
  verifySession, isTop, isAdminFor, canDo, treeAudit, saveTree,
} from './giant-tree.mjs';

function fail(message) {
  throw new Error(`giant-performance: ${message}`);
}

const TERMINAL_KINDS = new Set(['completed', 'blocked', 'decision', 'review', 'failed', 'verdict']);

function perfPath(root) { return join(root, 'state', 'performance.json'); }

function loadPerf(root) {
  if (!existsSync(perfPath(root))) return { schema: 'performance/1.0', subjects: {} };
  return JSON.parse(readFileSync(perfPath(root), 'utf8'));
}

function savePerf(root, data) {
  mkdirSync(join(root, 'state'), { recursive: true });
  writeFileSync(perfPath(root), JSON.stringify(data, null, 2) + '\n');
}

// The gate: performance-view at '*' OR admin reach OR top. A project-
// scoped performance-view grant reports only members of that project.
function entitled(user, project_id = null) {
  if (isTop(user) || (user.admin_scope || []).length > 0) return true;
  // any performance-view grant entitles; canSeeSubject narrows by scope
  if (canDo(user, 'performance-view', '*')) return true;
  return (user.grants || []).some((g) => g.cap === 'performance-view');
}

function canSeeSubject(user, subject_id, subject) {
  if (isTop(user) || canDo(user, 'performance-view', '*')) return true;
  if ((user.admin_scope || []).length > 0) {
    // admin sees subjects on their administered projects
    return (subject.assigned || []).some((p) => user.admin_scope.includes(p));
  }
  return (subject.assigned || []).some((p) => canDo(user, 'performance-view', p));
}

// ---- derivation ---------------------------------------------------------------

function sessionStats(tree, user_id, now) {
  let count = 0, total_ms = 0, last = null;
  for (const s of Object.values(tree.sessions || {})) {
    if (s.user_id !== user_id) continue;
    count++;
    const end = Math.min(Date.parse(s.expires_at), now);
    total_ms += Math.max(0, end - Date.parse(s.issued_at));
    if (!last || s.issued_at > last) last = s.issued_at;
  }
  return { sessions: count, signed_in_time_ms: total_ms, last_sign_in: last };
}

// Pair checkout -> checkin/checkout-expired audit entries per actor.
// Durations from the signed chain are as reliable as the org's own log.
function checkoutStats(root, user_id) {
  const { entries } = readAudit(join(root, 'state', 'audit.jsonl'));
  const open = {};
  let checkouts = 0, total_ms = 0;
  for (const e of entries) {
    if (e.actor !== user_id) continue;
    if (e.action === 'checkout') { open[e.target] = e.ts; checkouts++; }
    if ((e.action === 'checkin' || e.action === 'checkout-expired') && open[e.target]) {
      total_ms += Date.parse(e.ts) - Date.parse(open[e.target]);
      delete open[e.target];
    }
  }
  // open checkouts count to now
  for (const started of Object.values(open)) {
    total_ms += Date.now() - Date.parse(started);
  }
  return { checkouts, checkout_time_ms: total_ms, open: Object.keys(open).length };
}

// Task lifecycle durations + outcomes from a project's event stream.
// Attribution: event source is a role label ('devin' = agent, 'human'),
// not a user_id - per-subject task stats are only attributable when the
// subject is the sole worker of their kind on that project.
function taskStats(canonical_root, user) {
  const eventsPath = join(canonical_root, 'state', 'events.jsonl');
  if (!existsSync(eventsPath)) return { tasks: 0, completed: 0, failed: 0, open_ms: 0 };
  const { rows } = replay(eventsPath);
  const source = user.kind === 'model' ? 'devin' : 'human';
  const openAt = {};
  let tasks = 0, completed = 0, failed = 0, blocked = 0, decisions = 0, active_ms = 0;
  for (const r of rows) {
    if (r.kind === 'assigned') {
      openAt[r.task_id] = { at: r.time, sources: new Set() };
      tasks++;
    }
    if (openAt[r.task_id] && r.source === source) openAt[r.task_id].sources.add(r.source);
    if (TERMINAL_KINDS.has(r.kind) && openAt[r.task_id] && !openAt[r.task_id].closed) {
      openAt[r.task_id].closed = true;
      openAt[r.task_id].duration = Date.parse(r.time) - Date.parse(openAt[r.task_id].at);
      openAt[r.task_id].outcome = r.kind;
      openAt[r.task_id].by_source = r.source;
      if (r.kind === 'completed' || (r.kind === 'verdict' )) completed++;
      else if (r.kind === 'failed') failed++;
      else if (r.kind === 'blocked') blocked++;
      else if (r.kind === 'decision') decisions++;
    }
  }
  for (const t of Object.values(openAt)) {
    if (t.duration) active_ms += t.duration;
  }
  const outcomes = Object.values(openAt).filter((t) => t.closed);
  const attributable = outcomes.filter((t) => t.by_source === source).length;
  return {
    tasks, completed, failed, blocked, decisions,
    deliverable_time_ms: active_ms,
    accept_rate: outcomes.length ? +(completed / outcomes.length).toFixed(3) : null,
    by_source_terminal: attributable,
  };
}

// ---- heartbeats ------------------------------------------------------------------
// Opt-in liveness, tree-level: master/owner enables collection with an
// expected cadence; workers ping while they hold work. Heartbeats live
// in state/heartbeats.jsonl per project - INTERNAL ONLY. Events carry no
// actor field and bundles export fixed sections, so this file is the
// only place user-attributed liveness may live. Not audited - a
// heartbeat is telemetry, not a governance act. The whole feature is
// off unless an owner turns it on: surveillance is opt-in by policy.

export function setHeartbeatPolicy(tree, root, actorToken, { enabled = false, expected_ms = 15 * 60 * 1000 } = {}) {
  const { user: actor } = verifySession(tree, actorToken);
  if (!isTop(actor)) fail('heartbeat collection is master/owner policy');
  tree.performance_heartbeats = enabled
    ? { enabled: true, expected_ms, set_by: actor.user_id, set_at: new Date().toISOString() }
    : { enabled: false };
  saveTree(tree, root);
  treeAudit(root, {
    actor: actor.user_id,
    action: enabled ? 'heartbeats-enabled' : 'heartbeats-disabled',
    target: `expected_ms:${expected_ms}`,
  });
  return tree.performance_heartbeats;
}

function heartbeatsPath(canonical_root) {
  return join(canonical_root, 'state', 'heartbeats.jsonl');
}

export function heartbeat(tree, root, actorToken, { project_id, task_id = null } = {}) {
  const { user: actor } = verifySession(tree, actorToken);
  if (!tree.performance_heartbeats || !tree.performance_heartbeats.enabled)
    fail('heartbeat collection is not enabled (owner policy: performance_heartbeats)');
  const p = tree.projects[project_id];
  if (!p) fail(`unknown project '${project_id}'`);
  if (p.lifecycle && p.lifecycle !== 'active')
    fail(`project '${project_id}' is ${p.lifecycle}`);
  if (!actor.assigned.includes(project_id) && !isAdminFor(actor, project_id) && !isTop(actor))
    fail(`not a member of '${project_id}'`);
  const rec = { user_id: actor.user_id, project_id, task_id, at: new Date().toISOString() };
  mkdirSync(join(p.canonical_root, 'state'), { recursive: true });
  appendFileSync(heartbeatsPath(p.canonical_root), JSON.stringify(rec) + '\n');
  return rec;
}

function lastHeartbeat(canonical_root, user_id) {
  const p = heartbeatsPath(canonical_root);
  if (!existsSync(p)) return null;
  let last = null;
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (r.user_id === user_id) last = r.at;
    } catch { /* corrupt line - skip */ }
  }
  return last;
}

// Per-subject heartbeat view for reports: assigned projects only, with
// staleness vs the owner's expected cadence.
function heartbeatView(tree, root, user, at = Date.now()) {
  const policy = tree.performance_heartbeats;
  if (!policy || !policy.enabled) return null;
  const out = {};
  for (const pid of user.assigned || []) {
    const proj = tree.projects[pid];
    if (!proj) continue;
    const last = lastHeartbeat(proj.canonical_root, user.user_id);
    out[pid] = {
      last_at: last,
      expected_ms: policy.expected_ms,
      stale: !last || (at - Date.parse(last)) > policy.expected_ms * 2,
    };
  }
  return out;
}

// ---- reports ---------------------------------------------------------------------

export function userReport(tree, root, actorToken, { user_id, at = Date.now() }) {
  const { user: actor } = verifySession(tree, actorToken);
  const subject = tree.users[user_id];
  if (!subject) fail(`unknown user '${user_id}'`);
  if (!entitled(actor)) fail('performance-view capability required');
  if (user_id === actor.user_id)
    fail('subjects cannot view their own performance record');
  if (!canSeeSubject(actor, user_id, subject))
    fail(`no performance-view reach over '${user_id}'`);
  const sessions = sessionStats(tree, user_id, at);
  const checkouts = checkoutStats(root, user_id);
  const per_project = {};
  for (const pid of subject.assigned || []) {
    const proj = tree.projects[pid];
    if (proj) per_project[pid] = taskStats(proj.canonical_root, subject);
  }
  const trust = trustScore(root, user_id);
  const perf = loadPerf(root);
  const comments = (perf.subjects[user_id] && perf.subjects[user_id].comments) || [];
  return {
    user_id, kind: subject.kind, clearance: subject.clearance,
    status: subject.status,
    generated_at: new Date(at).toISOString(),
    sessions, checkouts, per_project, trust,
    heartbeats: heartbeatView(tree, root, subject, at),
    manager_comments: comments,
    note: 'signed_in_time is session-bound presence, not keystroke activity',
  };
}

// Roster-wide roll-up: one row per human+model the actor can see.
export function teamReport(tree, root, actorToken, { at = Date.now() } = {}) {
  const { user: actor } = verifySession(tree, actorToken);
  if (!entitled(actor)) fail('performance-view capability required');
  const rows = [];
  for (const [uid, u] of Object.entries(tree.users)) {
    if (uid === actor.user_id) continue;
    if (u.status === 'removed') continue;
    if (!canSeeSubject(actor, uid, u)) continue;
    const sessions = sessionStats(tree, uid, at);
    const checkouts = checkoutStats(root, uid);
    const trust = trustScore(root, uid);
    rows.push({
      user_id: uid, kind: u.kind, status: u.status,
      sessions: sessions.sessions,
      signed_in_time_ms: sessions.signed_in_time_ms,
      checkouts: checkouts.checkouts,
      checkout_time_ms: checkouts.checkout_time_ms,
      trust_band: trust.band, trust_score: trust.score,
      heartbeats: heartbeatView(tree, root, u, at),
    });
  }
  return { generated_at: new Date(at).toISOString(), rows };
}

// Manager comment on a subject's record - same gate as reading.
export function addManagerComment(tree, root, actorToken, { user_id, text }) {
  const { user: actor } = verifySession(tree, actorToken);
  const subject = tree.users[user_id];
  if (!subject) fail(`unknown user '${user_id}'`);
  if (!entitled(actor)) fail('performance-view capability required');
  if (user_id === actor.user_id) fail('cannot comment on your own record');
  if (!canSeeSubject(actor, user_id, subject)) fail(`no performance-view reach over '${user_id}'`);
  if (!String(text || '').trim()) fail('comment text required');
  const perf = loadPerf(root);
  if (!perf.subjects[user_id]) perf.subjects[user_id] = { comments: [] };
  perf.subjects[user_id].comments.push({
    by: actor.user_id, text: String(text),
    at: new Date().toISOString(),
    sensitive: 'employee-records',
  });
  savePerf(root, perf);
  treeAudit(root, { actor: actor.user_id, action: 'performance-comment', target: user_id });
  return { user_id, comments: perf.subjects[user_id].comments.length };
}
