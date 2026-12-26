// qtr-scopecr.mjs - scope change requests, interface v1. The signed
// scope manifest is the project's perimeter; changing it is a governed
// act, not an edit. Flow:
//   submit   project admin (or above) only - with supporting docs
//   pending  sits in state/scope-requests.json (travels with the project)
//   decide   master/owner applies or rejects; every step is audited and
//            the request itself is the transparency record
//   apply    re-signs the manifest; changed deliverables flag their tasks
//            'reeval_pending' until a human clears the re-eval
// Scope-change history is append-only - refused requests stay on record.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import {
  verifySession, isAdminFor, isTop, canDo, treeAudit,
} from './qtr-tree.mjs';
import {
  validateDeliverables, validateRunPolicy,
  createScopeManifest, signManifest, loadProjectSigningKey,
} from './qtr-scope.mjs';
import { setDeliverables, setRunPolicy } from './qtr-run.mjs';
import { loadRegistry, saveRegistry, transitionTask } from './qtr-identity.mjs';
import { computeProjectRevision, computeScopeFingerprint } from './qtr-evidence.mjs';

function fail(message) {
  throw new Error(`qtr-scopecr: ${message}`);
}

function requestsPath(root) { return join(root, 'state', 'scope-requests.json'); }

function loadRequests(dir) {
  if (!existsSync(requestsPath(dir))) return { schema: 'scope-requests/1.0', requests: {} };
  return JSON.parse(readFileSync(requestsPath(dir), 'utf8'));
}

function saveRequests(dir, data) {
  mkdirSync(join(dir, 'state'), { recursive: true });
  writeFileSync(requestsPath(dir), JSON.stringify(data, null, 2) + '\n');
}

const sha = (s) => createHash('sha256').update(String(s)).digest('hex');

// ---- submit ----------------------------------------------------------------------
// Admin-and-above only (project admin_scope, manage-access cap, or top).
// docs: [{name, text|sha256}] - supporting material travels with the
// request record; contents are hashed for the transparency trail.
export function submitScopeChange(tree, root, actorToken, {
  project_id, summary, deliverables = null, run_policy = null, docs = [],
}) {
  const { user: actor } = verifySession(tree, actorToken);
  const p = tree.projects[project_id];
  if (!p) fail(`unknown project '${project_id}'`);
  if (!isAdminFor(actor, project_id) && !isTop(actor)
    && !canDo(actor, 'manage-access', project_id))
    fail('project admin or above required to submit scope changes');
  if (!summary || !String(summary).trim()) fail('summary required');
  if (deliverables !== null) validateDeliverables(deliverables);
  if (run_policy !== null) validateRunPolicy(run_policy);
  if (deliverables === null && run_policy === null)
    fail('a scope change must carry deliverables or run_policy changes');
  const dir = p.canonical_root;
  const data = loadRequests(dir);
  const request_id = `scr_${randomBytes(8).toString('hex')}`;
  data.requests[request_id] = {
    request_id, project_id,
    summary: String(summary),
    deliverables, run_policy,
    docs: docs.map((d) => ({
      name: String(d.name || 'doc'),
      sha256: d.sha256 || (d.text ? sha(d.text) : null),
      text: d.text ? String(d.text) : undefined,
    })),
    submitted_by: actor.user_id,
    submitted_at: new Date().toISOString(),
    status: 'pending',
    decided_by: null, decided_at: null, decision_reason: null,
  };
  saveRequests(dir, data);
  treeAudit(root, {
    actor: actor.user_id, action: 'scope-change-submitted',
    target: `${project_id}:${request_id}`,
  });
  return data.requests[request_id];
}

// ---- decide ------------------------------------------------------------------------
// master/owner only. Applying a delivered change re-signs the scope
// manifest via the same governed paths; tasks whose deliverable changed
// (or whose deliverable id is new) flag reeval_pending until cleared.
export function decideScopeChange(tree, root, actorToken, {
  project_id, request_id, approve = false, reason = '',
}) {
  const { user: actor } = verifySession(tree, actorToken);
  if (!isTop(actor)) fail('master/owner required to decide scope changes');
  const p = tree.projects[project_id];
  if (!p) fail(`unknown project '${project_id}'`);
  const dir = p.canonical_root;
  const data = loadRequests(dir);
  const req = data.requests[request_id];
  if (!req) fail(`no request '${request_id}'`);
  if (req.status !== 'pending') fail(`request '${request_id}' already ${req.status}`);
  req.status = approve ? 'approved' : 'refused';
  req.decided_by = actor.user_id;
  req.decided_at = new Date().toISOString();
  req.decision_reason = String(reason || '');

  let reeval = [];
  if (approve) {
    // Founding approval: the first approved CR mints the signed scope
    // manifest itself - 'the machine proposes, a human signs'. Before
    // that signature exists there are no deliverables to re-evaluate.
    const founding = !existsSync(join(dir, 'state', 'scope.json'));
    if (founding) {
      const manifest = createScopeManifest({
        project_id,
        allowed_dirs: [dir],
        deliverables: req.deliverables || [],
        run_policy: req.run_policy || { mode: 'barrier', skip: [] },
        approver: actor.user_id,
      });
      const key = loadProjectSigningKey(dir);
      const signed = signManifest(manifest, key.privatePem, key.key_id);
      mkdirSync(join(dir, 'state'), { recursive: true });
      writeFileSync(join(dir, 'state', 'scope.json'), JSON.stringify(signed, null, 2) + '\n');
    } else {
      // Apply through the governed mutators so manifest signing + audit
      // stay identical to direct changes.
      if (req.deliverables) {
        const existing = currentDeliverables(dir);
        setDeliverables(tree, root, actorToken, { project_id, deliverables: req.deliverables });
        reeval = flagReeval(dir, existing, req.deliverables);
      }
      if (req.run_policy) {
        setRunPolicy(tree, root, actorToken, {
          project_id, mode: req.run_policy.mode, skip: req.run_policy.skip || [],
        });
      }
    }
  }

  saveRequests(dir, data);
  treeAudit(root, {
    actor: actor.user_id,
    action: approve ? 'scope-change-approved' : 'scope-change-refused',
    target: `${project_id}:${request_id}${reeval.length ? ` reeval=${reeval.join(',')}` : ''}`,
  });
  return { request: req, reeval_pending: reeval };
}

function currentDeliverables(dir) {
  const sp = join(dir, 'state', 'scope.json');
  if (!existsSync(sp)) return [];
  try {
    return JSON.parse(readFileSync(sp, 'utf8')).manifest.deliverables || [];
  } catch { return []; }
}

// Tasks bound to a changed-or-new deliverable need a fresh eval before
// the runner advances them again.
function flagReeval(dir, before, after) {
  const beforeMap = new Map((before || []).map((d) => [d.id, JSON.stringify(d)]));
  const changed = after
    .filter((d) => !beforeMap.has(d.id) || beforeMap.get(d.id) !== JSON.stringify(d))
    .map((d) => d.id);
  if (!changed.length) return [];
  const rp = join(dir, 'state', 'registry.json');
  if (!existsSync(rp)) return changed;
  const reg = loadRegistry(rp);
  const flagged = [];
  for (const id of changed) {
    const task = reg.tasks[id];
    if (task && task.status !== 'accepted' && task.status !== 'completed' && task.status !== 'failed') {
      task.reeval_pending = true;
      flagged.push(id);
    }
  }
  if (flagged.length) saveRegistry(reg, rp);
  return flagged;
}

// A human clears the re-eval flag after reviewing the deliverable under
// the new scope - the runner parks flagged tasks until then.
// For nonterminal affected assignments, preserves prior evidence history while
// invalidating current execution/delivery/verification, rebinding revision,
// scope fingerprint, and assignment time, and requiring a fresh observed run
// before delivery. Preserves blocked/decision barriers and terminal outcomes.
const TERMINAL_STATUSES = new Set(['accepted', 'completed', 'failed']);
const INVALIDATE_TO_ASSIGNED = new Set(['executing', 'delivered', 'verified', 'active', 'review']);

export function clearReeval(tree, root, actorToken, { project_id, task_id }) {
  const { user: actor } = verifySession(tree, actorToken);
  const p = tree.projects[project_id];
  if (!p) fail(`unknown project '${project_id}'`);
  if (!isAdminFor(actor, project_id) && !isTop(actor))
    fail('project admin required to clear re-evaluation');
  const rp = join(p.canonical_root, 'state', 'registry.json');
  const reg = loadRegistry(rp);
  const task = reg.tasks[task_id];
  if (!task) fail(`no task '${task_id}'`);
  if (TERMINAL_STATUSES.has(task.status)) {
    fail(`cannot clear re-evaluation on terminal task '${task_id}' ('${task.status}')`);
  }
  if (!task.reeval_pending) return { task_id, cleared: false };

  const now = new Date().toISOString();
  const newFingerprint = computeScopeFingerprint(p.canonical_root, project_id, task_id);
  const newRevision = computeProjectRevision(p.canonical_root, project_id);
  const materialChange = !task.scope_fingerprint || task.scope_fingerprint !== newFingerprint;
  let invalidated = false;

  delete task.reeval_pending;

  if (task.status === 'pending') {
    task.scope_fingerprint = newFingerprint;
  } else if (materialChange) {
    if (task.execution || task.delivery || task.verification) {
      if (!Array.isArray(task.evidence_history)) task.evidence_history = [];
      task.evidence_history.push({
        superseded_at: now,
        reason: 'scope-change',
        previous_status: task.status,
        previous_revision: task.assigned_revision || null,
        previous_scope_fingerprint: task.scope_fingerprint || null,
        execution: task.execution || null,
        delivery: task.delivery || null,
        verification: task.verification || null,
      });
      delete task.verification;
      delete task.delivery;
      delete task.execution;
      invalidated = true;
    }
    if (INVALIDATE_TO_ASSIGNED.has(task.status)) {
      transitionTask(reg, task_id, 'assigned');
      invalidated = true;
    }
    // Preserve blocked/decision barriers in place without changing status.
    task.assigned_revision = newRevision;
    task.scope_fingerprint = newFingerprint;
    task.assigned_at = now;
  } else {
    task.scope_fingerprint = newFingerprint;
  }

  saveRegistry(reg, rp);
  treeAudit(root, { actor: actor.user_id, action: 'reeval-cleared', target: `${project_id}:${task_id}` });
  return { task_id, cleared: true, status: task.status, invalidated };
}

// Requests for one project (or everything the actor administers).
export function listScopeRequests(tree, root, actorToken, { project_id = null } = {}) {
  const { user: actor } = verifySession(tree, actorToken);
  const out = [];
  for (const [pid, p] of Object.entries(tree.projects)) {
    if (project_id && pid !== project_id) continue;
    if (!isAdminFor(actor, pid) && !isTop(actor)) continue;
    const data = loadRequests(p.canonical_root);
    for (const r of Object.values(data.requests)) out.push(r);
  }
  return out;
}
