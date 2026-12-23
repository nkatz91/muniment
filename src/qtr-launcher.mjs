// qtr-launcher.mjs - context launchers: per-project launch manifests,
// launch/resume packs, thread registry, suspect-context quarantine, and a
// master launcher view. Threads are launched into context; foreign context
// is flagged SUSPECT and quarantined - never auto-integrated.
// Spec: docs/context-launchers.md

import {
  readFileSync, writeFileSync, renameSync, mkdirSync, existsSync,
  openSync, writeSync, closeSync, rmSync,
} from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { SLUG_PATTERN, loadRegistry, resolveProjectRoot } from './qtr-identity.mjs';
import { emitEvent, replay } from './qtr-events.mjs';
import { summarize, nextAction } from './qtr-status.mjs';
import { readContinuity, localBrief, hasContinuity, nextStep } from './qtr-continuity.mjs';

export const THREAD_STATES = ['active', 'stale', 'suspect', 'closed'];
export const ADJUDICATIONS = ['confirm-foreign', 'restore'];

function fail(message) {
  throw new Error(`qtr-launcher: ${message}`);
}

function launcherPath(root) {
  return join(root, 'state', 'launcher.json');
}

export function createLauncher() {
  return { schema_version: '1.0', projects: {}, threads: {} };
}

export function loadLauncher(root) {
  const path = launcherPath(root);
  if (!existsSync(path)) return createLauncher();
  let l;
  try {
    l = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    fail(`cannot load launcher at ${path}: ${e.message}`);
  }
  if (!l || l.schema_version !== '1.0' || typeof l.projects !== 'object'
      || typeof l.threads !== 'object')
    fail(`invalid launcher file at ${path}`);
  return l;
}

export function saveLauncher(launcher, root) {
  const path = launcherPath(root);
  const lock = `${path}.writelock`;
  mkdirSync(dirname(lock), { recursive: true }); // fresh trees have no state/
  let fd;
  try {
    fd = openSync(lock, 'wx');
  } catch { fail(`locked: ${lock} exists`); }
  try { writeSync(fd, `${process.pid}\n`); } finally { closeSync(fd); }
  try {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(launcher, null, 2) + '\n', 'utf8');
    renameSync(tmp, path);
    return path;
  } finally {
    rmSync(lock, { force: true });
  }
}

// ---- manifests -------------------------------------------------------------

export function validateManifest(m) {
  const errors = [];
  if (!m || typeof m !== 'object') return ['manifest is not an object'];
  if (typeof m.project_id !== 'string' || !SLUG_PATTERN.test(m.project_id))
    errors.push(`invalid project_id '${m.project_id}'`);
  if (typeof m.canonical_root !== 'string' || !m.canonical_root.trim())
    errors.push('canonical_root required');
  if (!Array.isArray(m.approved_agents) || !m.approved_agents.length)
    errors.push('approved_agents must be a non-empty array');
  if (!m.recognition || typeof m.recognition !== 'object'
      || typeof m.recognition.identity_prompt !== 'string'
      || !m.recognition.identity_prompt.trim())
    errors.push('recognition.identity_prompt required');
  if (m.recognition && !Array.isArray(m.recognition.forbidden_markers || []))
    errors.push('recognition.forbidden_markers must be an array');
  return errors;
}

export function registerProject(launcher, manifest) {
  const errors = validateManifest(manifest);
  if (errors.length) fail(`invalid manifest: ${errors.join('; ')}`);
  launcher.projects[manifest.project_id] = {
    ...manifest,
    recognition: {
      identity_prompt: manifest.recognition.identity_prompt,
      forbidden_markers: [...(manifest.recognition.forbidden_markers || [])],
    },
    env: manifest.env || {},
    seed_bundle_ref: manifest.seed_bundle_ref || null,
    perimeter_ref: manifest.perimeter_ref || null,
    registered_at: new Date().toISOString(),
  };
  return launcher.projects[manifest.project_id];
}

// ---- threads ---------------------------------------------------------------

function threadSlug(projectId) {
  return `th-${projectId.slice(0, 20)}-${randomBytes(3).toString('hex')}`;
}

// Verifies the project manifest and, when the project root holds a registry,
// enforces identity match. Fails closed on mismatch.
export function launchThread(launcher, root, projectId, harness) {
  const m = launcher.projects[projectId];
  if (!m) fail(`no launch manifest for project '${projectId}'`);
  if (!m.approved_agents.includes(harness))
    fail(`harness '${harness}' not approved for project '${projectId}'`);
  if (existsSync(join(m.canonical_root, 'state', 'registry.json'))) {
    const reg = loadRegistry(join(m.canonical_root, 'state', 'registry.json'));
    if (reg.project.project_id !== projectId)
      fail(`manifest identity mismatch: registry says '${reg.project.project_id}'`);
    resolveProjectRoot(reg, resolve(m.canonical_root));
  }
  const id = threadSlug(projectId);
  const now = new Date().toISOString();
  launcher.threads[id] = {
    thread_id: id,
    project_id: projectId,
    harness,
    state: 'active',
    launched_at: now,
    last_event_at: now,
    seed_ref: m.seed_bundle_ref
      || createHash('sha256').update(`${projectId}:${now}`).digest('hex').slice(0, 16),
    suspect_reasons: [],
  };
  saveLauncher(launcher, root);
  emitEvent(join(root, 'state', 'events.jsonl'), {
    source: 'launcher', kind: 'launched', task_id: id,
  });
  return launcher.threads[id];
}

// Working memory for full local packs only; null when nothing is recorded.
function localContinuity(root, projectId) {
  const registryPath = join(root, 'state', 'registry.json');
  if (!existsSync(registryPath)) return null;
  const memory = readContinuity(root, projectId);
  if (!hasContinuity(memory)) return null;
  return { brief: localBrief(root, memory, loadRegistry(registryPath)), next: nextStep(memory) };
}

// The seed a new thread receives. Structured fields only. When the
// launcher's tree has a visibility manifest for this user, the pack lists
// ONLY allowed file paths - restricted paths cannot even be enumerated.
export function buildLaunchPack(launcher, projectId, visibility = null) {
  const m = launcher.projects[projectId];
  if (!m) fail(`no launch manifest for project '${projectId}'`);
  const pack = {
    project_id: m.project_id,
    canonical_root: m.canonical_root,
    identity_prompt: m.recognition.identity_prompt,
    env: m.env,
    seed_bundle_ref: m.seed_bundle_ref,
  };
  if (visibility) {
    pack.allowed_files = visibility.allowed;
    pack.files_withheld = visibility.denied;
  }
  if (existsSync(join(m.canonical_root, 'state', 'registry.json'))) {
    const reg = loadRegistry(join(m.canonical_root, 'state', 'registry.json'));
    const { rows } = replay(join(m.canonical_root, 'state', 'events.jsonl'));
    pack.current = {
      tasks: Object.fromEntries(
        Object.values(reg.tasks).map((t) => [t.task_id, t.status]),
      ),
      next_action: nextAction(rows),
      recent: summarize(rows, 3),
    };
  }
  const continuity = !visibility && localContinuity(m.canonical_root, projectId);
  if (continuity) {
    pack.brief = continuity.brief;
    if (continuity.next && pack.current) pack.current.next_action = continuity.next;
  }
  return pack;
}

// Delta pack: only what changed since the thread's last recorded event.
export function buildResumePack(launcher, threadId) {
  const t = launcher.threads[threadId];
  if (!t) fail(`unknown thread '${threadId}'`);
  const m = launcher.projects[t.project_id];
  if (!m) fail(`thread project '${t.project_id}' has no manifest`);
  const eventsPath = join(m.canonical_root, 'state', 'events.jsonl');
  const { rows } = replay(eventsPath);
  const since = rows.filter((r) => Date.parse(r.time) > Date.parse(t.last_event_at));
  const continuity = localContinuity(m.canonical_root, t.project_id);
  return {
    ...(continuity ? { brief: continuity.brief, next_action: continuity.next || null } : {}),
    thread_id: t.thread_id,
    project_id: t.project_id,
    identity_prompt: m.recognition.identity_prompt,
    delta: summarize(since, 10),
    delta_count: since.length,
  };
}

// ---- suspect detection -----------------------------------------------------

// Mechanical check: content belongs elsewhere if it names another registered
// project's identity, root, or this project's forbidden markers.
export function scanForForeign(launcher, threadId, content) {
  const t = launcher.threads[threadId];
  if (!t) fail(`unknown thread '${threadId}'`);
  const reasons = [];
  const text = String(content);
  for (const [pid, m] of Object.entries(launcher.projects)) {
    if (pid === t.project_id) continue;
    for (const marker of [pid, m.canonical_root, m.name || ''].filter(Boolean)) {
      if (text.includes(marker)) reasons.push(`foreign project marker '${marker}'`);
    }
  }
  const own = launcher.projects[t.project_id];
  for (const marker of (own && own.recognition.forbidden_markers) || []) {
    if (text.includes(marker)) reasons.push(`forbidden marker '${marker}'`);
  }
  return { suspect: reasons.length > 0, reasons };
}

export function flagSuspect(launcher, root, threadId, reasons) {
  const t = launcher.threads[threadId];
  if (!t) fail(`unknown thread '${threadId}'`);
  if (t.state === 'closed') fail(`thread '${threadId}' is closed`);
  t.state = 'suspect';
  t.suspect_reasons = [...new Set([...(t.suspect_reasons || []), ...reasons])];
  saveLauncher(launcher, root);
  return t;
}

// Gate: only active threads may write events or transition tasks.
export function assertWritable(thread) {
  if (!thread) fail('no thread');
  if (thread.state === 'suspect')
    fail(`thread '${thread.thread_id}' is SUSPECT - quarantined`);
  if (thread.state === 'closed')
    fail(`thread '${thread.thread_id}' is closed`);
}

export function adjudicate(launcher, root, threadId, verdict) {
  if (!ADJUDICATIONS.includes(verdict)) fail(`invalid adjudication '${verdict}'`);
  const t = launcher.threads[threadId];
  if (!t) fail(`unknown thread '${threadId}'`);
  if (t.state !== 'suspect') fail(`thread '${threadId}' is not suspect`);
  if (verdict === 'confirm-foreign') {
    t.state = 'closed';
  } else {
    t.state = 'active';
    t.suspect_reasons = [];
  }
  t.adjudicated_at = new Date().toISOString();
  saveLauncher(launcher, root);
  return t;
}

// ---- master view -----------------------------------------------------------

export function masterView(launcher) {
  const projects = Object.values(launcher.projects).map((m) => {
    const threads = Object.values(launcher.threads)
      .filter((t) => t.project_id === m.project_id);
    return {
      project_id: m.project_id,
      canonical_root: m.canonical_root,
      threads: {
        active: threads.filter((t) => t.state === 'active').length,
        stale: threads.filter((t) => t.state === 'stale').length,
        suspect: threads.filter((t) => t.state === 'suspect').length,
        closed: threads.filter((t) => t.state === 'closed').length,
      },
      approved_agents: m.approved_agents,
    };
  });
  return { projects, thread_count: Object.keys(launcher.threads).length };
}
