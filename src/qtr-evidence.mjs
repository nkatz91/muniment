// qtr-evidence.mjs - fail-closed execution evidence binding, observed process
// start receipts, computed artifact digests, reuse detection, and
// verifier-authorized independent artifact checks.
//
// Assignment, heartbeat, bare references, caller flags, role strings,
// arbitrary callbacks, and caller-supplied digests never prove execution,
// verification, or authority.

import {
  existsSync, readFileSync, writeFileSync, renameSync, mkdirSync,
  statSync, realpathSync, openSync, writeSync, closeSync, rmSync,
} from 'node:fs';
import { join, resolve, relative, isAbsolute, sep, dirname } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { REF_PATTERN, ISO_UTC_PATTERN } from './qtr-events.mjs';
import { samePath } from './qtr-continuity.mjs';
import {
  loadTree, verifySession, canAccessProject, isTop, isAdminFor,
} from './qtr-tree.mjs';

export const EVIDENCE_LEDGER_SCHEMA = 'qtr-evidence-ledger/1';
const FUTURE_SKEW_MS = 5000;
const FS_MTIME_TOLERANCE_MS = 1000;

function fail(message) {
  throw new Error(`qtr-evidence: ${message}`);
}

function ledgerPath(root) {
  return join(root, 'state', 'evidence-ledger.json');
}

function safeProcessEnv() {
  const env = { DO_NOT_TRACK: '1' };
  for (const key of ['PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'COMSPEC', 'ComSpec', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return env;
}

// Deterministic nonempty authoritative project revision derived from current
// project identity and signed scope (when present).
export function computeProjectRevision(root, projectId) {
  const h = createHash('sha256').update(`project:${projectId}\n`);
  const scopePath = join(root, 'state', 'scope.json');
  if (existsSync(scopePath)) {
    h.update(readFileSync(scopePath));
  }
  return `rev-${h.digest('hex').slice(0, 16)}`;
}

// Per-deliverable scope fingerprint: hashes only the target deliverable's
// contract (when present in scope.json) so scope changes on Deliverable A
// invalidate Deliverable A without blocking unaffected independent deliverables.
export function computeScopeFingerprint(root, projectId, taskId) {
  const h = createHash('sha256').update(`scope:${projectId}:${taskId}\n`);
  const scopePath = join(root, 'state', 'scope.json');
  if (existsSync(scopePath)) {
    try {
      const parsed = JSON.parse(readFileSync(scopePath, 'utf8'));
      const manifest = parsed?.manifest || parsed;
      const list = Array.isArray(manifest?.deliverables) ? manifest.deliverables : [];
      const match = list.find((d) => d && d.id === taskId);
      if (match) {
        h.update(JSON.stringify(match));
      } else {
        h.update('no-deliverable-entry');
      }
    } catch {
      h.update(readFileSync(scopePath));
    }
  } else {
    h.update('no-scope-file');
  }
  return h.digest('hex').slice(0, 16);
}

// Fails closed if task is flagged reeval_pending or if its deliverable scope
// changed since assignment. Unaffected independent deliverables pass cleanly.
export function assertScopeUnchanged(root, projectId, task) {
  if (task.reeval_pending) {
    fail(`task '${task.task_id}' is flagged reeval_pending due to scope change`);
  }
  if (task.scope_fingerprint) {
    const current = computeScopeFingerprint(root, projectId, task.task_id);
    if (current !== task.scope_fingerprint) {
      fail(`scope changed for task '${task.task_id}' since assignment (re-evaluation required)`);
    }
  }
}

// Verifies authenticated tree session AND binds authority to the exact
// enrolled project ID and canonical folder. Rejects unrelated trees.
export function verifyProjectAuthority({
  treeRoot, token, projectId, canonicalRoot,
  requireAdmin = false, requireMember = true,
}) {
  if (!treeRoot || typeof treeRoot !== 'string' || !token || typeof token !== 'string') {
    fail('authenticated project session (treeRoot and token) is required');
  }
  const tree = loadTree(treeRoot);
  const { user: actor } = verifySession(tree, token);
  const proj = tree.projects[projectId];
  if (!proj) {
    fail(`unrelated tree: project '${projectId}' is not enrolled`);
  }
  if (!proj.canonical_root || !existsSync(proj.canonical_root) || !samePath(proj.canonical_root, canonicalRoot)) {
    fail(`unrelated tree: canonical folder mismatch for project '${projectId}'`);
  }
  if (requireAdmin) {
    if (!isTop(actor) && !isAdminFor(actor, projectId)) {
      fail(`access denied: '${actor.user_id}' lacks designated project authority for '${projectId}'`);
    }
  } else if (requireMember) {
    if (!canAccessProject(tree, actor, projectId)) {
      fail(`access denied: '${actor.user_id}' is not authorized for project '${projectId}'`);
    }
  }
  return { actor, tree, proj };
}

export function loadEvidenceLedger(root) {
  const p = ledgerPath(root);
  if (!existsSync(p)) return { schema: EVIDENCE_LEDGER_SCHEMA, entries: [] };
  const parsed = JSON.parse(readFileSync(p, 'utf8'));
  if (!parsed || parsed.schema !== EVIDENCE_LEDGER_SCHEMA || !Array.isArray(parsed.entries)) {
    fail(`invalid evidence ledger at ${p}`);
  }
  return parsed;
}

export function recordEvidenceLedger(root, entry) {
  const p = ledgerPath(root);
  const lock = `${p}.writelock`;
  mkdirSync(dirname(p), { recursive: true });
  let fd;
  try { fd = openSync(lock, 'wx'); } catch { fail(`locked: ${lock} exists`); }
  try { writeSync(fd, `${process.pid}\n`); } finally { closeSync(fd); }
  try {
    const ledger = loadEvidenceLedger(root);
    ledger.entries.push(entry);
    const tmp = `${p}.tmp-${process.pid}-${Date.now()}`;
    writeFileSync(tmp, JSON.stringify(ledger, null, 2) + '\n', 'utf8');
    renameSync(tmp, p);
    return entry;
  } finally {
    rmSync(lock, { force: true });
  }
}

// Resolves a project-local artifact path, verifies it exists as a regular file
// strictly inside canonicalRoot, and computes SHA-256 directly from disk.
export function computeArtifactDigest(canonicalRoot, artifactPath) {
  if (typeof artifactPath !== 'string' || !artifactPath.trim()) {
    fail('execution evidence artifact path is required');
  }
  const realRoot = realpathSync(canonicalRoot);
  const candidate = isAbsolute(artifactPath)
    ? resolve(artifactPath)
    : resolve(realRoot, artifactPath);

  if (!existsSync(candidate)) {
    fail(`execution evidence artifact does not exist: '${artifactPath}'`);
  }
  let st;
  try { st = statSync(candidate); } catch {
    fail(`execution evidence artifact unreadable: '${artifactPath}'`);
  }
  if (!st.isFile()) {
    fail(`execution evidence artifact must be a regular file: '${artifactPath}'`);
  }
  const realArtifact = realpathSync(candidate);
  const normRoot = process.platform === 'win32' ? realRoot.toLowerCase() : realRoot;
  const normArt = process.platform === 'win32' ? realArtifact.toLowerCase() : realArtifact;
  if (normArt === normRoot || !normArt.startsWith(normRoot + sep)) {
    fail(`execution evidence artifact escapes project root: '${artifactPath}'`);
  }
  const bytes = readFileSync(realArtifact);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const rel = relative(realRoot, realArtifact).split(sep).join('/');
  return { absPath: realArtifact, relPath: rel, sha256, bytes: bytes.length, mtimeMs: st.mtimeMs };
}

function parseIsoMs(value, label) {
  if (typeof value !== 'string' || !ISO_UTC_PATTERN.test(value)) {
    fail(`invalid ${label} UTC timestamp '${value}'`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) fail(`invalid ${label} UTC timestamp '${value}'`);
  return ms;
}

// Controlled local runner: actually spawns the caller-provided executable
// (shell: false, scrubbed env) and observes a successful start + exit 0.
// Never executes commands from recorded project text. Never stores raw CLI
// arguments, env, or stdout/stderr text in state — only receipt metadata + hash.
export function observeExecutionRun({
  canonicalRoot, projectId, taskId, worker, revision, run,
}) {
  if (!run || typeof run !== 'object' || Array.isArray(run)) {
    fail('observed process start requires a controlled run spec { executable, args }');
  }
  if (run.shell) {
    fail('shell execution is refused for controlled execution start');
  }
  if (typeof run.executable !== 'string' || !run.executable.trim()) {
    fail('controlled run spec requires a nonempty executable path');
  }
  const args = Array.isArray(run.args) ? run.args.map(String) : [];
  const startedAt = new Date().toISOString();
  const res = spawnSync(run.executable, args, {
    cwd: canonicalRoot,
    shell: false,
    env: safeProcessEnv(),
    encoding: 'utf8',
    timeout: run.timeoutMs || 15000,
  });
  const finishedAt = new Date().toISOString();
  if (res.error) {
    fail(`observed process start failed: ${res.error.message}`);
  }
  if (!Number.isInteger(res.pid) || res.pid <= 0) {
    fail('observed process start failed: no OS process ID observed');
  }
  if (res.status !== 0) {
    fail(`observed process exited with non-zero status ${res.status}`);
  }
  const outputSha256 = createHash('sha256')
    .update(`${res.stdout || ''}\n---\n${res.stderr || ''}`)
    .digest('hex');
  return {
    receipt_id: randomBytes(8).toString('hex'),
    project_id: projectId,
    task_id: taskId,
    worker,
    revision,
    pid: res.pid,
    exit_code: 0,
    started_at: startedAt,
    finished_at: finishedAt,
    output_sha256: outputSha256,
  };
}

// Validates all execution evidence gates BEFORE any registry/event mutation:
//   1. Absent evidence / bare ref / claim-only rejection
//   2. Project binding
//   3. Task binding
//   4. Worker binding (authenticated actor in managed projects)
//   5. Revision binding (ONLY authoritative nonempty task/execution revision;
//      never trusts caller-supplied evidence.expected_revision)
//   6. Freshness (rejects both stale timestamps predating assignment/start AND
//      future timestamps beyond clock skew)
//   7. Artifact existence inside project root + computed SHA-256
//   8. Reuse / replay rejection (by ref or computed SHA-256 across tasks)
export function validateExecutionEvidence({
  root, registry, task, source, ref, evidence, artifact, worker, revision, at,
  nowMs = Date.now(),
}) {
  const ev = evidence && typeof evidence === 'object' && !Array.isArray(evidence) ? evidence : null;
  const artPath = artifact ?? ev?.artifact ?? null;

  // 1. Absent evidence gate
  if (!ev && !artPath) {
    fail('absent execution evidence: real project-local artifact and bound metadata required');
  }

  // 2. Project binding gate
  const projectId = registry.project.project_id;
  if (ev?.project_id !== undefined && ev.project_id !== projectId) {
    fail(`project mismatch in execution evidence: expected '${projectId}', got '${ev.project_id}'`);
  }

  // 3. Task binding gate
  if (ev?.task_id !== undefined && ev.task_id !== task.task_id) {
    fail(`task mismatch in execution evidence: expected '${task.task_id}', got '${ev.task_id}'`);
  }

  // 4. Worker binding gate
  const claimedWorker = worker ?? ev?.worker ?? null;
  const expectedWorker = task.execution?.worker || task.assigned_worker || source || null;
  if (!claimedWorker || typeof claimedWorker !== 'string' || !claimedWorker.trim()) {
    fail('worker mismatch in execution evidence: worker identity is required');
  }
  if (ev?.worker !== undefined && worker && ev.worker !== worker) {
    fail(`worker mismatch in execution evidence: metadata worker '${ev.worker}' conflicts with '${worker}'`);
  }
  if (expectedWorker && claimedWorker !== expectedWorker) {
    fail(`worker mismatch in execution evidence: expected '${expectedWorker}', got '${claimedWorker}'`);
  }

  // 5. Authoritative revision binding gate (NEVER trusts evidence.expected_revision)
  const authoritativeRev = task.execution?.revision || task.assigned_revision || null;
  if (!authoritativeRev || typeof authoritativeRev !== 'string' || !authoritativeRev.trim()) {
    fail('revision mismatch in execution evidence: task has no authoritative assigned revision');
  }
  const claimedRev = revision ?? ev?.revision ?? null;
  if (ev?.revision !== undefined && revision && ev.revision !== revision) {
    fail(`revision mismatch in execution evidence: conflicting revision '${ev.revision}' vs '${revision}'`);
  }
  if (!claimedRev || typeof claimedRev !== 'string' || !claimedRev.trim()) {
    fail(`revision mismatch in execution evidence: revision '${authoritativeRev}' is required`);
  }
  if (claimedRev !== authoritativeRev) {
    fail(`revision mismatch in execution evidence: expected '${authoritativeRev}', got '${claimedRev}'`);
  }

  // 6. Freshness gate (rejects both stale and future timestamps)
  const evAt = at ?? ev?.at ?? new Date(nowMs).toISOString();
  const evMs = parseIsoMs(evAt, 'evidence.at');
  if (evMs > nowMs + FUTURE_SKEW_MS) {
    fail(`future execution evidence: timestamp '${evAt}' is in the future`);
  }
  const assignedAnchor = task.assigned_at || task.created_at;
  if (assignedAnchor) {
    const assignedMs = Date.parse(assignedAnchor);
    if (Number.isFinite(assignedMs) && evMs < assignedMs) {
      fail(`stale execution evidence: timestamp '${evAt}' predates task assignment '${assignedAnchor}'`);
    }
  }
  if (task.execution?.started_at) {
    const startedMs = Date.parse(task.execution.started_at);
    if (Number.isFinite(startedMs) && evMs < startedMs) {
      fail(`stale execution evidence: timestamp '${evAt}' predates execution start '${task.execution.started_at}'`);
    }
  }

  // 7. Artifact existence + computed SHA-256 + mtime freshness gate
  if (!artPath) {
    fail('execution evidence artifact does not exist: artifact path is required');
  }
  const digest = computeArtifactDigest(registry.project.canonical_root, artPath);
  if (digest.mtimeMs > nowMs + FUTURE_SKEW_MS) {
    fail(`future execution evidence: artifact mtime is in the future`);
  }
  if (task.execution?.started_at) {
    const startedMs = Date.parse(task.execution.started_at);
    if (Number.isFinite(startedMs) && digest.mtimeMs + FS_MTIME_TOLERANCE_MS < startedMs) {
      fail(`stale execution evidence: artifact mtime predates observed execution start '${task.execution.started_at}'`);
    }
  } else if (assignedAnchor) {
    const assignedMs = Date.parse(assignedAnchor);
    if (Number.isFinite(assignedMs) && digest.mtimeMs + FS_MTIME_TOLERANCE_MS < assignedMs) {
      fail(`stale execution evidence: artifact mtime predates task assignment '${assignedAnchor}'`);
    }
  }

  // 8. Reuse / replay gate (reject ref or artifact SHA-256 already used for another task)
  const normalizedRef = (typeof ref === 'string' && REF_PATTERN.test(ref))
    ? ref
    : digest.sha256.slice(0, 16);
  const ledger = loadEvidenceLedger(root);
  for (const prev of ledger.entries) {
    if (prev.task_id === task.task_id) continue;
    if (ref && prev.ref === ref) {
      fail(`reused execution evidence: ref '${ref}' was already used for task '${prev.task_id}'`);
    }
    if (prev.sha256 === digest.sha256) {
      fail(`reused execution evidence: artifact digest '${digest.sha256.slice(0, 16)}' was already used for task '${prev.task_id}'`);
    }
  }
  for (const other of Object.values(registry.tasks || {})) {
    if (other.task_id === task.task_id) continue;
    if (ref && (other.delivery?.ref === ref || other.report?.ref === ref)) {
      fail(`reused execution evidence: ref '${ref}' was already used for task '${other.task_id}'`);
    }
    if (other.delivery?.sha256 === digest.sha256) {
      fail(`reused execution evidence: artifact digest '${digest.sha256.slice(0, 16)}' was already used for task '${other.task_id}'`);
    }
  }

  return {
    project_id: projectId,
    task_id: task.task_id,
    worker: claimedWorker,
    revision: authoritativeRev,
    artifact: digest.relPath,
    sha256: digest.sha256,
    bytes: digest.bytes,
    at: evAt,
    ref: normalizedRef,
  };
}

// Verifier-authorized artifact-specific check:
// - Rejects arbitrary JS callbacks, bare flags, role strings, and caller digests.
// - Requires a controlled executable { executable, args } (shell: false, scrubbed env).
// - Passes the exact artifact path and expected SHA-256 via QTR_ARTIFACT_PATH /
//   QTR_ARTIFACT_SHA256 env vars (and supports '{artifact}' placeholder in args).
// - Rehashes the artifact AFTER the check to ensure the check did not mutate it.
// - Never copies untrusted stdout/stderr text into state records.
export function runIndependentCheck({ root, task, artifactPath, sha256, check }) {
  if (!check || typeof check !== 'object' || Array.isArray(check)) {
    fail('independent verification requires a controlled check spec { executable, args } (callbacks and flags are refused)');
  }
  if (check.shell) {
    fail('shell execution is refused for independent verification');
  }
  if (typeof check.executable !== 'string' || !check.executable.trim()) {
    fail('independent verification check requires a nonempty executable path');
  }
  const rawArgs = Array.isArray(check.args) ? check.args.map(String) : [];
  const args = rawArgs.map((a) => (a === '{artifact}' ? artifactPath : a));
  const env = {
    ...safeProcessEnv(),
    QTR_ARTIFACT_PATH: artifactPath,
    QTR_ARTIFACT_SHA256: sha256,
    QTR_TASK_ID: task.task_id,
  };
  const run = spawnSync(check.executable, args, {
    cwd: root,
    shell: false,
    env,
    encoding: 'utf8',
    timeout: check.timeoutMs || 15000,
  });
  if (run.error) fail(`independent verification executable error: ${run.error.message}`);
  if (!Number.isInteger(run.pid) || run.pid <= 0) {
    fail('independent verification failed: no OS process ID observed');
  }
  if (run.status !== 0) {
    fail(`independent verification exited with non-zero status ${run.status}`);
  }
  // Rehash artifact AFTER the verification check runs to prove immutability
  const after = computeArtifactDigest(root, artifactPath);
  if (after.sha256 !== sha256) {
    fail(`artifact '${after.relPath}' changed during independent verification`);
  }
  const outputSha256 = createHash('sha256')
    .update(`${run.stdout || ''}\n---\n${run.stderr || ''}`)
    .digest('hex');
  const checkDigest = createHash('sha256')
    .update(JSON.stringify({ task: task.task_id, sha256: after.sha256, outputSha256 }))
    .digest('hex');
  return {
    ok: true,
    exit_code: 0,
    pid: run.pid,
    output_sha256: outputSha256,
    check_digest: checkDigest,
  };
}
