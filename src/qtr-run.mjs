// qtr-run.mjs - the run-policy runner, interface v1. A bounded pass over
// a project's declared deliverables: assign -> observe -> apply policy to
// barriers. Workers are external; the runner is the coordinator that
// decides whether a reported barrier may auto-resolve or parks for a
// human. Hard barriers (checkout expiry, 2FA, suspect quarantine,
// disclosure cap, seat cap) are never even consulted - they fail closed
// in their own modules.
//
// Modes (on the signed scope manifest):
//   barrier    every barrier parks for a human
//   auto       continuous assignment; barriers still park
//   auto-skip  declared-skippable barriers auto-resolve:
//              - decision: requires.human_input===false AND the report's
//                name is in requires.decisions AND the worker reported a
//                recommendation -> adopt THE RECOMMENDATION (the worker
//                has the context; the system invents no judgment). No
//                recommendation -> park 'indeterminate' (fail closed).
//              - review always parks for verification and authority acceptance
//              - soft depends stay skippable; hard depends on unfinished
//                work park 'hard-dependency'
// Refuses to run auto/auto-skip when any deliverable lacks requires -
// undeclared means human-gated by default.

import { existsSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  loadProjectSigningKey, signManifest, validateDeliverables,
  validateRunPolicy,
} from './qtr-scope.mjs';
import { loadRegistry, saveRegistry, addTask, transitionTask } from './qtr-identity.mjs';
import { emitEvent, contentRef } from './qtr-events.mjs';
import { computeProjectRevision, computeScopeFingerprint } from './qtr-evidence.mjs';
import {
  verifySession, isAdminFor, isTop, canDo, canAccessProject, treeAudit, loadTree,
} from './qtr-tree.mjs';

function fail(message) {
  throw new Error(`qtr-run: ${message}`);
}

function scopePath(root) { return join(root, 'state', 'scope.json'); }

function loadScope(root) {
  if (!existsSync(scopePath(root))) return null;
  return JSON.parse(readFileSync(scopePath(root), 'utf8'));
}

function saveScope(root, manifest, signingKey) {
  const signed = signManifest(manifest, signingKey.privatePem, signingKey.key_id);
  mkdirSync(join(root, 'state'), { recursive: true });
  writeFileSync(scopePath(root), JSON.stringify(signed, null, 2) + '\n');
  return signed;
}

function gate(tree, actor, project_id) {
  if (!canAccessProject(tree, actor, project_id)
    || (!isTop(actor) && !isAdminFor(actor, project_id) && !canDo(actor, 'run-policy', project_id)))
    fail('project assignment and run-policy capability or project admin required');
}

// ---- policy management ----------------------------------------------------------

export function setRunPolicy(tree, root, actorToken, { project_id, mode, skip = [] }) {
  const { user: actor } = verifySession(tree, actorToken);
  gate(tree, actor, project_id);
  const proj = tree.projects[project_id];
  if (!proj) fail(`unknown project '${project_id}'`);
  const signed = loadScope(proj.canonical_root);
  if (!signed) fail(`project '${project_id}' has no signed scope manifest`);
  const run_policy = { mode, skip };
  validateRunPolicy(run_policy);
  signed.manifest.run_policy = run_policy;
  const key = loadProjectSigningKey(proj.canonical_root);
  saveScope(proj.canonical_root, signed.manifest, key);
  treeAudit(root, { actor: actor.user_id, action: 'run-policy-set', target: `${project_id}:${mode}` });
  return run_policy;
}

export function setDeliverables(tree, root, actorToken, { project_id, deliverables }) {
  const { user: actor } = verifySession(tree, actorToken);
  gate(tree, actor, project_id);
  const proj = tree.projects[project_id];
  if (!proj) fail(`unknown project '${project_id}'`);
  const signed = loadScope(proj.canonical_root);
  if (!signed) fail(`project '${project_id}' has no signed scope manifest`);
  validateDeliverables(deliverables);
  signed.manifest.deliverables = deliverables;
  const key = loadProjectSigningKey(proj.canonical_root);
  saveScope(proj.canonical_root, signed.manifest, key);
  treeAudit(root, { actor: actor.user_id, action: 'deliverables-set', target: `${project_id}:${deliverables.length}` });
  return { project_id, deliverables: deliverables.map((d) => d.id) };
}

// ---- the pass -------------------------------------------------------------------

export function runPass(tree, root, actorToken, { project_id }) {
  const { user: actor } = verifySession(tree, actorToken);
  gate(tree, actor, project_id);
  const proj = tree.projects[project_id];
  if (!proj) fail(`unknown project '${project_id}'`);
  if (proj.lifecycle && proj.lifecycle !== 'active')
    fail(`project '${project_id}' is ${proj.lifecycle} - only active projects run`);
  const pdir = proj.canonical_root;
  const signed = loadScope(pdir);
  const deliverables = (signed && signed.manifest.deliverables) || [];
  if (!deliverables.length) fail(`project '${project_id}' declares no deliverables`);
  const policy = (signed && signed.manifest.run_policy) || { mode: 'barrier', skip: [] };

  // Undeclared = human-gated: auto modes require every deliverable to
  // carry a requires block.
  if (policy.mode !== 'barrier'
    && deliverables.some((d) => !d.requires || typeof d.requires !== 'object')) {
    fail(`run mode '${policy.mode}' refused: deliverables lack requires blocks (undeclared is human-gated)`);
  }

  const registryPath = join(pdir, 'state', 'registry.json');
  const eventsPath = join(pdir, 'state', 'events.jsonl');
  const registry = loadRegistry(registryPath);
  const results = [];

  const resolveDecision = (task, d) => {
    const r = task.report || {};
    const canSkip = policy.mode === 'auto-skip' && policy.skip.includes('decision');
    if (!canSkip) return 'parked:decision';
    if (d.requires.human_input !== false) return 'parked:human-input';
    if (!(d.requires.decisions || []).includes(r.name)) return 'parked:undeclared-decision';
    if (!r.recommendation) return 'parked:indeterminate';
    // Adopt the worker's recommendation; attribution rides the event ref.
    const resumeStatus = task.execution ? 'executing' : 'assigned';
    transitionTask(registry, task.task_id, resumeStatus);
    emitEvent(eventsPath, {
      source: 'coordinator', kind: 'verdict', task_id: task.task_id,
      ref: contentRef({
        auto: true, policy_mode: policy.mode, adopted: r.recommendation,
        decision: r.name, recommended_by: r.reported_by,
      }),
    });
    return 'auto-resolved:decision';
  };

  const resolveReview = (task, d) => {
    // No automatic acceptance: review/delivered/verified work always parks for
    // independent verification and designated authority acceptance.
    if (task.status === 'delivered') return 'parked:verification';
    if (task.status === 'verified') return 'parked:acceptance';
    return 'parked:review';
  };

  for (const d of deliverables) {
    const done = (s) => results.push({ deliverable: d.id, outcome: s });
    // dependency gate: only accepted (or historic completed) dependencies satisfy hard depends
    let blockedBy = null;
    for (const dep of d.requires.depends_on || []) {
      const depTask = registry.tasks[dep.id];
      const depDone = depTask && (depTask.status === 'accepted' || depTask.status === 'completed');
      if (!depDone) {
        if (dep.strength === 'hard') { blockedBy = dep.id; break; }
        // soft dep on unfinished work stays skippable - proceed, noted
      }
    }
    if (blockedBy) { done(`parked:hard-dependency(${blockedBy})`); continue; }

    let task = registry.tasks[d.id];
    if (task?.needs_local_assignment) { done('parked:local-assignment'); continue; }
    // Re-evaluation gate: a scope change flagged this task - it parks
    // until a human clears the flag (qtr scope eval-clear).
    if (task && task.reeval_pending) { done('parked:re-eval'); continue; }
    if (!task) {
      if (d.requires.human_input === true) { done('parked:human-input'); continue; }
      task = addTask(registry, { taskId: d.id, name: d.name });
      transitionTask(registry, d.id, 'assigned');
      task.assigned_at = new Date().toISOString();
      task.assigned_by = 'coordinator';
      task.assigned_revision = computeProjectRevision(pdir, project_id);
      task.scope_fingerprint = computeScopeFingerprint(pdir, project_id, d.id);
      task.tree_root = resolve(root);
      emitEvent(eventsPath, {
        source: 'coordinator', kind: 'assigned', task_id: d.id,
        ref: contentRef({ auto: true, policy_mode: policy.mode, deliverable: d.id }),
      });
      done('assigned');
      continue;
    }
    switch (task.status) {
      case 'pending':
        if (d.requires.human_input === true) { done('parked:human-input'); break; }
        transitionTask(registry, d.id, 'assigned');
        task.assigned_at = new Date().toISOString();
        task.assigned_by = 'coordinator';
        task.assigned_revision = computeProjectRevision(pdir, project_id);
        task.scope_fingerprint = computeScopeFingerprint(pdir, project_id, d.id);
        task.tree_root = resolve(root);
        emitEvent(eventsPath, { source: 'coordinator', kind: 'assigned', task_id: d.id });
        done('assigned');
        break;
      case 'assigned': done('assigned'); break;
      case 'executing': done(task.execution?.finished_at ? 'awaiting-delivery' : 'executing'); break;
      case 'delivered': done('parked:verification'); break;
      case 'verified': done('parked:acceptance'); break;
      case 'accepted': done('accepted'); break;
      case 'active': done(task.execution?.receipt_id ? (task.execution.finished_at ? 'awaiting-delivery' : 'executing') : 'unconfirmed'); break;
      case 'decision': done(resolveDecision(task, d)); break;
      case 'review': done(resolveReview(task, d)); break;
      case 'blocked': done('parked:blocked'); break;
      case 'failed': done('failed'); break;
      case 'completed': done('completed'); break;
      default: done(`parked:${task.status}`);
    }
  }

  saveRegistry(registry, registryPath);
  const autoResolved = results.filter((r) => r.outcome.startsWith('auto-resolved'));
  if (autoResolved.length || policy.mode !== 'barrier') {
    treeAudit(root, {
      actor: actor.user_id, action: 'run-pass',
      target: `${project_id}:${policy.mode}:${results.map((r) => `${r.deliverable}=${r.outcome}`).join(',')}`,
    });
  }
  return { project_id, policy: policy.mode, results };
}

// ---- watch mode ---------------------------------------------------------------------
// Daemon pass loop: an immediate pass, then a pass whenever the project's
// event stream changes (worker hand-ins land in events.jsonl). Each pass
// reloads the tree fresh - scope changes, re-eval flags, and lifecycle
// transitions made by other processes are picked up, not stale.
// Bounded by --passes/--idle for tests and unattended runs.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runWatch(tree, root, actorToken, {
  project_id, intervalMs = 5000, maxPasses = Infinity, maxIdle = Infinity,
} = {}) {
  const { user: actor } = verifySession(tree, actorToken);
  gate(tree, actor, project_id);
  const proj = tree.projects[project_id];
  if (!proj) fail(`unknown project '${project_id}'`);
  const eventsPath = join(proj.canonical_root, 'state', 'events.jsonl');
  const stamp = () => {
    try { const s = statSync(eventsPath); return `${s.mtimeMs}:${s.size}`; }
    catch { return 'none'; }
  };
  let last = stamp(), passes = 0, idle = 0;
  const history = [];
  const once = async () => {
    passes++;
    try {
      history.push(runPass(loadTree(root), root, actorToken, { project_id }));
    } catch (e) {
      history.push({ error: e.message });
      if (/only active projects run|no deliverables|project assignment/.test(e.message)) throw e; // fatal: nothing left to watch
    }
  };
  await once();
  while (passes < maxPasses && idle < maxIdle) {
    await sleep(intervalMs);
    const now = stamp();
    if (now === last) { idle++; continue; }
    last = now; idle = 0;
    await once();
  }
  return { project_id, passes, idle_checks: idle, history };
}
