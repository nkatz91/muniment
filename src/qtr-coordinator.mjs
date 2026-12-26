// qtr-coordinator.mjs - bounded lifecycle coordinator:
//   pending -> assigned -> executing -> delivered -> verified -> accepted
// Fails closed BEFORE any mutation on wrong directory, unknown task, illegal
// transition, unobserved execution, missing/stale/future/mismatched/reused
// evidence, unverified delivery, or unauthenticated/unrelated-tree authority.

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  loadRegistry, saveRegistry, addTask, transitionTask, resolveTask,
  resolveProjectRoot,
} from './qtr-identity.mjs';
import { emitEvent, replay, contentRef } from './qtr-events.mjs';
import { summarize, nextAction } from './qtr-status.mjs';
import { samePath } from './qtr-continuity.mjs';
import {
  computeProjectRevision, computeScopeFingerprint, assertScopeUnchanged,
  verifyProjectAuthority, observeExecutionRun,
  validateExecutionEvidence, computeArtifactDigest, recordEvidenceLedger,
  runIndependentCheck,
} from './qtr-evidence.mjs';
import { treeAudit, canAccessProject } from './qtr-tree.mjs';

function fail(message) {
  throw new Error(`qtr-coordinator: ${message}`);
}

export function projectPaths(root) {
  return {
    registryPath: join(root, 'state', 'registry.json'),
    eventsPath: join(root, 'state', 'events.jsonl'),
  };
}

// Loads the registry AND enforces that `root` is the canonical project
// directory - refuses to coordinate the wrong project.
export function loadProject(root) {
  const { registryPath, eventsPath } = projectPaths(root);
  const registry = loadRegistry(registryPath);
  resolveProjectRoot(registry, resolve(root));
  return { registry, registryPath, eventsPath };
}

function resolveEffectiveTreeRoot(registry, task, treeRoot) {
  const canonicalRoot = registry.project.canonical_root;
  if (task?.needs_local_assignment) fail('transferred task requires a fresh local assignment');
  if (task?.tree_root && treeRoot && !samePath(task.tree_root, treeRoot)) {
    fail(`unrelated tree: task '${task.task_id}' is bound to a different tree_root`);
  }
  if (treeRoot) return resolve(treeRoot);
  if (task?.tree_root) return resolve(task.tree_root);
  if (existsSync(join(canonicalRoot, 'state', 'tree.json'))) return resolve(canonicalRoot);
  return null;
}

function resolveWorkerIdentity({ registry, task, treeRoot, token, worker }) {
  const canonicalRoot = registry.project.canonical_root;
  const projectId = registry.project.project_id;
  const effectiveTreeRoot = resolveEffectiveTreeRoot(registry, task, treeRoot);
  if (effectiveTreeRoot) {
    const { actor } = verifyProjectAuthority({
      treeRoot: effectiveTreeRoot,
      token,
      projectId,
      canonicalRoot,
      requireMember: true,
    });
    if (worker && worker !== actor.user_id) {
      fail(`worker mismatch: authenticated user '${actor.user_id}' does not match '${worker}'`);
    }
    return { worker: actor.user_id, treeRoot: effectiveTreeRoot };
  }
  if (typeof worker !== 'string' || !worker.trim()) {
    fail('worker identity is required');
  }
  return { worker: worker.trim(), treeRoot: null };
}

export function createTask(root, { taskId, name, note = '' }) {
  const { registry, registryPath } = loadProject(root);
  const task = addTask(registry, { taskId, name, note });
  saveRegistry(registry, registryPath);
  return task;
}

// First pending task in creation order; null when nothing is pending.
export function nextPendingTask(registry) {
  for (const t of Object.values(registry.tasks)) {
    if (t.status === 'pending') return t;
  }
  return null;
}

// Assigns a task with an authoritative nonempty revision and scope fingerprint;
// no execution implied.
export function assignTask(root, taskId, source = 'coordinator', { worker = null, revision = null, treeRoot = null, token = null } = {}) {
  const { registry, registryPath, eventsPath } = loadProject(root);
  const task = resolveTask(registry, taskId);
  const canonicalRoot = registry.project.canonical_root;
  const projectId = registry.project.project_id;
  // A transferred task is bound only by this tree's admin, never by what it carried.
  const rebinding = task.needs_local_assignment === true;
  if (rebinding) {
    if (['failed', 'accepted', 'completed'].includes(task.status)) fail('resolve the barrier or terminal state before assignment');
    const localTree = treeRoot || canonicalRoot;
    const { tree } = verifyProjectAuthority({ treeRoot: localTree, token, projectId, canonicalRoot, requireAdmin: true });
    if (typeof worker !== 'string' || !worker.trim()) fail('a local worker is required');
    if (!canAccessProject(tree, tree.users[worker.trim()], projectId)) fail('worker is not assigned to this project');
    delete task.needs_local_assignment;
    task.tree_root = resolve(localTree);
  }
  const boundRevision = (typeof revision === 'string' && revision.trim())
    ? revision.trim()
    : computeProjectRevision(canonicalRoot, projectId);
  // Blocked and decision barriers stay in place through a local rebinding.
  if (!rebinding || !['assigned', 'blocked', 'decision'].includes(task.status)) transitionTask(registry, task.task_id, 'assigned');
  task.assigned_at = new Date().toISOString();
  task.assigned_by = source;
  task.assigned_revision = boundRevision;
  task.scope_fingerprint = computeScopeFingerprint(canonicalRoot, projectId, task.task_id);
  const effectiveTreeRoot = resolveEffectiveTreeRoot(registry, task, treeRoot);
  if (effectiveTreeRoot) task.tree_root = effectiveTreeRoot;
  if (worker) task.assigned_worker = String(worker).trim();
  saveRegistry(registry, registryPath);
  const event = emitEvent(eventsPath, {
    source, kind: 'assigned', task_id: task.task_id,
  });
  return { task, event };
}

export function assignNext(root, source = 'coordinator', opts = {}) {
  const { registry } = loadProject(root);
  const task = nextPendingTask(registry);
  if (!task) fail('no pending tasks');
  return assignTask(root, task.task_id, source, opts);
}

// Observed execution start: spawns a controlled local executable and records a
// run receipt tied to project/task/worker/revision. Failed start never marks
// executing. Raw CLI args, env, and output text are never persisted in state.
export function startExecution(root, taskId, {
  treeRoot = null, token = null, worker = null, source = 'devin', revision = null, run = null,
} = {}) {
  const { registry, registryPath, eventsPath } = loadProject(root);
  const task = resolveTask(registry, taskId);
  const canonicalRoot = registry.project.canonical_root;
  const projectId = registry.project.project_id;
  assertScopeUnchanged(canonicalRoot, projectId, task);
  if (!['assigned', 'blocked', 'decision'].includes(task.status)) {
    fail(`task '${task.task_id}' is '${task.status}', cannot start execution`);
  }
  const { worker: resolvedWorker, treeRoot: boundTreeRoot } = resolveWorkerIdentity({
    registry, task, treeRoot, token, worker,
  });
  if (task.assigned_worker && resolvedWorker !== task.assigned_worker) {
    fail(`worker mismatch: task '${task.task_id}' is assigned to '${task.assigned_worker}', not '${resolvedWorker}'`);
  }
  const authoritativeRev = task.assigned_revision;
  if (!authoritativeRev || typeof authoritativeRev !== 'string' || !authoritativeRev.trim()) {
    fail(`task '${task.task_id}' lacks an authoritative assigned revision`);
  }
  if (revision !== null && revision !== undefined) {
    if (typeof revision !== 'string' || !revision.trim() || revision.trim() !== authoritativeRev) {
      fail(`revision mismatch: task '${task.task_id}' is bound to '${authoritativeRev}', not '${revision}'`);
    }
  }

  // Observe real local process start BEFORE any mutation
  const receipt = observeExecutionRun({
    canonicalRoot,
    projectId,
    taskId: task.task_id,
    worker: resolvedWorker,
    revision: authoritativeRev,
    run,
  });
  if (task.assigned_at && Date.parse(receipt.started_at) < Date.parse(task.assigned_at)) {
    fail(`stale execution start '${receipt.started_at}' predates assignment '${task.assigned_at}'`);
  }

  transitionTask(registry, task.task_id, 'executing');
  if (boundTreeRoot) task.tree_root = boundTreeRoot;
  task.execution = receipt;
  saveRegistry(registry, registryPath);
  const event = emitEvent(eventsPath, {
    source, kind: 'executing', task_id: task.task_id, ref: receipt.receipt_id,
  });
  return { task, event };
}

// Single unified delivery gate shared by deliverTask and reportOutcome.
function executeDeliveryGate({
  root, registry, registryPath, eventsPath, task,
  treeRoot = null, token = null, worker = null, source = 'devin',
  artifact = null, revision = null, at = null, ref = null, evidence = null,
  name = null, recommendation = null,
  requireExecutingFirst = true, rejectCompleted = false, recordReport = false,
}) {
  const canonicalRoot = registry.project.canonical_root;
  const projectId = registry.project.project_id;
  assertScopeUnchanged(canonicalRoot, projectId, task);

  const effectiveTreeRoot = resolveEffectiveTreeRoot(registry, task, treeRoot);
  let resolvedWorker = worker;
  if (effectiveTreeRoot) {
    const { actor } = verifyProjectAuthority({
      treeRoot: effectiveTreeRoot,
      token,
      projectId,
      canonicalRoot,
      requireMember: true,
    });
    if (worker && worker !== actor.user_id) {
      fail(`worker mismatch: authenticated user '${actor.user_id}' does not match '${worker}'`);
    }
    if (evidence?.worker && evidence.worker !== actor.user_id) {
      fail(`worker mismatch: authenticated user '${actor.user_id}' does not match '${evidence.worker}'`);
    }
    resolvedWorker = actor.user_id;
  }

  if (requireExecutingFirst && (task.status !== 'executing' || !task.execution?.receipt_id)) {
    fail(`task '${task.task_id}' is '${task.status}', must have an observed execution start before delivery`);
  }

  const validated = validateExecutionEvidence({
    root, registry, task, source, ref, evidence, artifact,
    worker: resolvedWorker ?? evidence?.worker ?? null,
    revision: revision ?? evidence?.revision ?? task.execution?.revision ?? null,
    at,
  });

  if (rejectCompleted) {
    fail(`direct completion without independent verification and authority acceptance is refused for '${task.task_id}' (use deliverTask -> verifyDelivery -> acceptTask)`);
  }
  if (task.status !== 'executing' || !task.execution?.receipt_id) {
    fail(`task '${task.task_id}' is '${task.status}', must have an observed execution start before delivery`);
  }

  transitionTask(registry, task.task_id, 'delivered');
  if (effectiveTreeRoot) task.tree_root = effectiveTreeRoot;
  task.delivery = {
    ...validated,
    execution_receipt_id: task.execution.receipt_id,
    delivered_at: new Date().toISOString(),
  };
  if (recordReport) {
    task.report = {
      kind: 'delivered', name: name || null,
      recommendation: recommendation || null,
      reported_by: source, ref: validated.ref, at: task.delivery.delivered_at,
    };
  }
  recordEvidenceLedger(root, {
    ref: validated.ref,
    sha256: validated.sha256,
    project_id: validated.project_id,
    task_id: validated.task_id,
    worker: validated.worker,
    revision: validated.revision,
    artifact: validated.artifact,
    at: validated.at,
  });
  saveRegistry(registry, registryPath);
  const event = emitEvent(eventsPath, {
    source, kind: 'delivered', task_id: task.task_id, ref: validated.ref,
  });
  return { task, event };
}

// Delivers work with a real project-local artifact and computed SHA-256.
export function deliverTask(root, taskId, opts = {}) {
  const { registry, registryPath, eventsPath } = loadProject(root);
  const task = resolveTask(registry, taskId);
  return executeDeliveryGate({
    ...opts, root, registry, registryPath, eventsPath, task,
    requireExecutingFirst: true,
    rejectCompleted: false,
    recordReport: false,
  });
}

// Independent verification:
// - Requires distinct authenticated verifier with current project access bound
//   to the exact enrolled project ID and canonical folder (preserving task.tree_root).
// - Rejects self-verification, unauthenticated caller verifier names, arbitrary
//   JS callbacks, bare flags, scope changes, and unrelated trees.
// - Rehashes artifact BEFORE and AFTER the verifier-authorized check.
export function verifyDelivery(root, taskId, {
  treeRoot = null, token = null, check = null, source = 'gemini-checkpoint',
} = {}) {
  const { registry, registryPath, eventsPath } = loadProject(root);
  const task = resolveTask(registry, taskId);
  const projectId = registry.project.project_id;
  const canonicalRoot = registry.project.canonical_root;
  assertScopeUnchanged(canonicalRoot, projectId, task);

  const effectiveTreeRoot = resolveEffectiveTreeRoot(registry, task, treeRoot);
  const { actor } = verifyProjectAuthority({
    treeRoot: effectiveTreeRoot,
    token,
    projectId,
    canonicalRoot,
    requireMember: true,
  });

  if (task.status !== 'delivered' || !task.delivery || !task.execution?.receipt_id) {
    fail(`task '${task.task_id}' is '${task.status}', must be delivered with evidence before verification`);
  }
  if (actor.user_id === task.delivery.worker || actor.user_id === task.execution.worker) {
    fail(`self-verification refused: verifier '${actor.user_id}' cannot verify own delivery on '${task.task_id}'`);
  }
  if (!task.assigned_revision
      || task.delivery.revision !== task.assigned_revision
      || task.execution.revision !== task.assigned_revision) {
    fail(`revision mismatch across assignment/execution/delivery for '${task.task_id}'`);
  }

  // Recheck unchanged artifact on disk BEFORE running verification check
  const beforeCheck = computeArtifactDigest(canonicalRoot, task.delivery.artifact);
  if (beforeCheck.sha256 !== task.delivery.sha256) {
    fail(`artifact '${task.delivery.artifact}' changed since delivery`);
  }

  // Controlled artifact-specific check (also rehashes AFTER check)
  const result = runIndependentCheck({
    root: canonicalRoot,
    task,
    artifactPath: beforeCheck.absPath,
    sha256: beforeCheck.sha256,
    check,
  });

  transitionTask(registry, task.task_id, 'verified');
  if (effectiveTreeRoot) task.tree_root = effectiveTreeRoot;
  task.verification = {
    verifier: actor.user_id,
    verified_at: new Date().toISOString(),
    revision: task.assigned_revision,
    artifact: task.delivery.artifact,
    sha256: beforeCheck.sha256,
    exit_code: result.exit_code,
    pid: result.pid,
    output_sha256: result.output_sha256,
    check_digest: result.check_digest,
  };
  saveRegistry(registry, registryPath);
  const event = emitEvent(eventsPath, {
    source, kind: 'verified', task_id: task.task_id, ref: result.check_digest.slice(0, 16),
  });
  return { task, event };
}

// Designated authenticated authority acceptance ONLY:
// requires live verified session token of owner/master or in-scope project
// admin bound to the exact enrolled project ID and canonical folder, verified
// task state, unchanged scope, authoritative revision match, and unchanged SHA-256.
export function acceptTask(root, taskId, { treeRoot = null, token = null, source = 'human' } = {}) {
  const { registry, registryPath, eventsPath } = loadProject(root);
  const task = resolveTask(registry, taskId);
  const projectId = registry.project.project_id;
  const canonicalRoot = registry.project.canonical_root;
  assertScopeUnchanged(canonicalRoot, projectId, task);

  const effectiveTreeRoot = resolveEffectiveTreeRoot(registry, task, treeRoot);
  const { actor } = verifyProjectAuthority({
    treeRoot: effectiveTreeRoot,
    token,
    projectId,
    canonicalRoot,
    requireAdmin: true,
  });

  if (task.status !== 'verified' || !task.delivery || !task.verification) {
    fail(`task '${task.task_id}' is '${task.status}', must be independently verified before acceptance`);
  }
  if (!task.assigned_revision
      || task.delivery.revision !== task.assigned_revision
      || task.verification.revision !== task.assigned_revision) {
    fail(`revision mismatch across assignment/delivery/verification for '${task.task_id}'`);
  }

  // Recheck unchanged artifact on disk at acceptance time
  const rechecked = computeArtifactDigest(canonicalRoot, task.delivery.artifact);
  if (rechecked.sha256 !== task.delivery.sha256 || rechecked.sha256 !== task.verification.sha256) {
    fail(`artifact '${task.delivery.artifact}' changed since verification`);
  }

  transitionTask(registry, task.task_id, 'accepted');
  task.acceptance = {
    accepted_by: actor.user_id,
    clearance: actor.clearance,
    accepted_at: new Date().toISOString(),
    revision: task.assigned_revision,
    sha256: rechecked.sha256,
  };
  saveRegistry(registry, registryPath);
  const event = emitEvent(eventsPath, {
    source, kind: 'accepted', task_id: task.task_id, ref: rechecked.sha256.slice(0, 16),
  });
  treeAudit(effectiveTreeRoot, {
    actor: actor.user_id, action: 'task-accepted', target: `${projectId}:${task.task_id}`,
  });
  return { task, event };
}

// Barrier & delivery outcome reporting.
const BARRIER_KINDS = new Set(['blocked', 'decision', 'failed']);
const DELIVERY_KINDS = new Set(['delivered', 'review', 'completed']);

export function reportOutcome(root, taskId, kind, opts = {}) {
  if (!BARRIER_KINDS.has(kind) && !DELIVERY_KINDS.has(kind)) {
    fail(`invalid report kind '${kind}'`);
  }
  const { registry, registryPath, eventsPath } = loadProject(root);
  const task = resolveTask(registry, taskId);
  if (task.needs_local_assignment) fail('transferred task requires a fresh local assignment');

  if (BARRIER_KINDS.has(kind)) {
    const { source = 'devin', ref, name = null, recommendation = null } = opts;
    transitionTask(registry, task.task_id, kind);
    task.report = {
      kind, name: name || null,
      recommendation: recommendation || null,
      reported_by: source, at: new Date().toISOString(),
    };
    saveRegistry(registry, registryPath);
    const event = emitEvent(eventsPath, {
      source, kind, task_id: task.task_id,
      ref: ref || contentRef({ task: task.task_id, kind, at: new Date().toISOString() }),
    });
    return { task, event };
  }

  return executeDeliveryGate({
    ...opts, root, registry, registryPath, eventsPath, task,
    requireExecutingFirst: false,
    rejectCompleted: kind === 'completed',
    recordReport: true,
  });
}

// Reviewer verdict:
// - accept=false (rework) clears obsolete verification/delivery/execution and
//   returns task to 'assigned' so a fresh observed startExecution is required.
//   In managed projects (task.tree_root or local tree.json), requires auth.
// - accept=true fails closed unless independently verified and authorized.
export function reviewVerdict(root, taskId, accept, source = 'gemini-checkpoint', { treeRoot = null, token = null } = {}) {
  const { registry, registryPath, eventsPath } = loadProject(root);
  const task = resolveTask(registry, taskId);
  const effectiveTreeRoot = resolveEffectiveTreeRoot(registry, task, treeRoot);
  if (!['review', 'delivered', 'verified'].includes(task.status)) {
    fail(`task '${task.task_id}' is '${task.status}', not in review/delivered/verified`);
  }
  if (!accept) {
    if (effectiveTreeRoot && task.status !== 'review') {
      verifyProjectAuthority({
        treeRoot: effectiveTreeRoot,
        token,
        projectId: registry.project.project_id,
        canonicalRoot: registry.project.canonical_root,
        requireMember: true,
      });
    }
    if (task.status === 'review') {
      transitionTask(registry, task.task_id, 'active');
    } else {
      transitionTask(registry, task.task_id, 'assigned');
      delete task.verification;
      delete task.delivery;
      delete task.execution;
      task.assigned_at = new Date().toISOString();
    }
    saveRegistry(registry, registryPath);
    const event = emitEvent(eventsPath, {
      source, kind: 'verdict', task_id: task.task_id,
    });
    return { task, event };
  }
  if (task.status !== 'verified' || !task.delivery || !task.verification) {
    fail(`unverified: cannot accept task '${task.task_id}' without independent verification of delivered evidence`);
  }
  return acceptTask(root, taskId, { treeRoot: effectiveTreeRoot, token, source });
}

export function statusView(root) {
  const { eventsPath } = loadProject(root);
  const { rows, dropped } = replay(eventsPath);
  return { lines: summarize(rows), next: nextAction(rows), dropped };
}
