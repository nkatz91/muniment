// qtr-identity.mjs - quittary project identity, task records, and
// bounded status transitions. Node builtins only; local files only.

import { readFileSync, writeFileSync, renameSync, mkdirSync, openSync, writeSync, closeSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';

export const SCHEMA_VERSION = '1.0';
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,60}$/;

export const TASK_STATUSES = [
  'pending',
  'assigned',
  'executing',
  'delivered',
  'verified',
  'accepted',
  'blocked',
  'decision',
  'failed',
  // Historic statuses retained for read compatibility without rewriting records
  'active',
  'review',
  'completed',
];

// Bounded transitions. Anything not listed is rejected.
export const TRANSITIONS = new Map([
  ['pending', new Set(['assigned', 'active', 'blocked', 'failed'])],
  ['assigned', new Set(['executing', 'blocked', 'decision', 'failed'])],
  ['executing', new Set(['delivered', 'assigned', 'blocked', 'decision', 'failed'])],
  ['delivered', new Set(['verified', 'assigned', 'blocked', 'decision', 'failed'])],
  ['verified', new Set(['accepted', 'assigned', 'blocked', 'decision', 'failed'])],
  ['accepted', new Set()],
  ['blocked', new Set(['assigned', 'executing', 'active', 'failed'])],
  ['decision', new Set(['assigned', 'executing', 'active', 'blocked', 'failed'])],
  ['failed', new Set()],
  // Historic statuses kept bounded and readable (no direct active -> delivered shortcut)
  ['active', new Set(['completed', 'assigned', 'blocked', 'decision', 'review', 'failed'])],
  ['review', new Set(['verified', 'completed', 'assigned', 'failed', 'blocked', 'decision', 'active'])],
  ['completed', new Set()],
]);

function fail(message) {
  throw new Error(`qtr-identity: ${message}`);
}

export function validateSlug(value, field = 'id') {
  if (typeof value !== 'string' || !SLUG_PATTERN.test(value)) {
    fail(`invalid ${field} '${value}' (must match ${SLUG_PATTERN})`);
  }
  return value;
}

export function createRegistry({ projectId, name, root, aliases = [] }) {
  validateSlug(projectId, 'project_id');
  if (typeof name !== 'string' || !name.trim()) fail('project name required');
  if (typeof root !== 'string' || !root.trim()) fail('canonical_root required');
  const resolvedRoot = resolve(root);
  for (const a of aliases) validateSlug(a, 'alias');
  return {
    schema_version: SCHEMA_VERSION,
    project: {
      project_id: projectId,
      name,
      aliases: [...new Set(aliases)],
      canonical_root: resolvedRoot,
      created_at: new Date().toISOString(),
    },
    tasks: {},
  };
}

export function validateRegistry(reg) {
  const errors = [];
  if (!reg || typeof reg !== 'object') return ['registry is not an object'];
  if (reg.schema_version !== SCHEMA_VERSION)
    errors.push(`unsupported schema_version '${reg.schema_version}'`);
  const p = reg.project;
  if (!p || typeof p !== 'object') {
    errors.push('missing project block');
  } else {
    if (typeof p.project_id !== 'string' || !SLUG_PATTERN.test(p.project_id))
      errors.push(`invalid project_id '${p.project_id}'`);
    if (!p.name) errors.push('project missing name');
    if (!p.canonical_root) errors.push('project missing canonical_root');
  }
  if (!reg.tasks || typeof reg.tasks !== 'object' || Array.isArray(reg.tasks)) {
    errors.push('tasks must be an object keyed by task_id');
  } else {
    const names = new Map();
    for (const [key, t] of Object.entries(reg.tasks)) {
      if (!SLUG_PATTERN.test(key)) errors.push(`invalid task key '${key}'`);
      if (!t || t.task_id !== key)
        errors.push(`task '${key}' task_id mismatch`);
      if (t && !TASK_STATUSES.includes(t.status))
        errors.push(`task '${key}' has unknown status '${t.status}'`);
      const norm = t && t.name ? t.name.trim().toLowerCase() : '';
      if (norm) {
        if (names.has(norm))
          errors.push(`duplicate task name '${norm}' on '${key}' and '${names.get(norm)}'`);
        else names.set(norm, key);
      }
    }
  }
  return errors;
}

// Advisory write lock: an exclusive sibling lock file is held across the
// tmp->rename window so a concurrent writer cannot interleave. Stale locks
// fail closed - a human removes them after confirming the writer is gone.
function withWriteLock(path, fn) {
  const lock = `${path}.writelock`;
  mkdirSync(dirname(lock), { recursive: true }); // fresh trees have no state/
  let fd;
  try {
    fd = openSync(lock, 'wx');
  } catch {
    fail(`locked: ${lock} exists (concurrent writer or stale lock)`);
  }
  try {
    writeSync(fd, `${process.pid}\n`);
  } finally {
    closeSync(fd);
  }
  try {
    return fn();
  } finally {
    rmSync(lock, { force: true });
  }
}

function saveJson(path, obj) {
  return withWriteLock(path, () => {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
    writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    renameSync(tmp, path);
    return path;
  });
}

export function saveRegistry(registry, path) {
  const errors = validateRegistry(registry);
  if (errors.length) fail(`refusing to save invalid registry: ${errors.join('; ')}`);
  saveJson(path, registry);
  return path;
}

export function loadRegistry(path) {
  let reg;
  try {
    reg = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    fail(`cannot load registry at ${path}: ${e.message}`);
  }
  const errors = validateRegistry(reg);
  if (errors.length) fail(`invalid registry at ${path}: ${errors.join('; ')}`);
  return reg;
}

export function addTask(registry, { taskId, name, note = '' }) {
  validateSlug(taskId, 'task_id');
  if (typeof name !== 'string' || !name.trim()) fail('task name required');
  const norm = name.trim().toLowerCase();
  if (registry.tasks[taskId]) fail(`task '${taskId}' already exists`);
  for (const t of Object.values(registry.tasks)) {
    if (t.name && t.name.trim().toLowerCase() === norm)
      fail(`task name '${name}' already used by '${t.task_id}'`);
  }
  registry.tasks[taskId] = {
    task_id: taskId,
    name: name.trim(),
    note,
    status: 'pending',
    created_at: new Date().toISOString(),
    history: [{ status: 'pending', ts: new Date().toISOString() }],
  };
  return registry.tasks[taskId];
}

export function transitionTask(registry, taskId, to) {
  if (!TASK_STATUSES.includes(to)) fail(`unknown status '${to}'`);
  const task = registry.tasks[taskId];
  if (!task) fail(`unknown task '${taskId}'`);
  const allowed = TRANSITIONS.get(task.status);
  if (!allowed || !allowed.has(to))
    fail(`illegal transition ${task.status} -> ${to} for task '${taskId}'`);
  task.status = to;
  task.history.push({ status: to, ts: new Date().toISOString() });
  return task;
}

export function resolveTask(registry, query) {
  if (typeof query !== 'string' || !query.trim()) fail('empty task query');
  const q = query.trim();
  if (registry.tasks[q]) return registry.tasks[q];
  const norm = q.toLowerCase();
  const matches = Object.values(registry.tasks).filter(
    (t) => t.name && t.name.trim().toLowerCase() === norm,
  );
  if (matches.length > 1) fail(`ambiguous task name '${q}'`);
  if (matches.length === 0) fail(`unknown task '${q}'`);
  return matches[0];
}

export function resolveProjectRoot(registry, cwd) {
  const expected = resolve(registry.project.canonical_root);
  const actual = resolve(cwd);
  if (expected.toLowerCase() !== actual.toLowerCase())
    fail(`wrong project directory: expected ${expected}, got ${actual}`);
  return expected;
}
