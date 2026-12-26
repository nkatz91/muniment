// qtr-continuity.mjs - working memory a fresh agent resumes from: the
// operator's objective and constraints plus append-only progress checkpoints.
// Lives in state/continuity.json (rendered to state/CONTINUE.md) and leaves
// the machine only through an explicit working export.

import {
  readFileSync, writeFileSync, renameSync, mkdirSync, existsSync,
  openSync, writeSync, closeSync, rmSync, realpathSync, lstatSync, linkSync,
} from 'node:fs';
import { join, resolve, relative, isAbsolute, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { SLUG_PATTERN, loadRegistry } from './qtr-identity.mjs';
import { hashFile } from './qtr-files.mjs';

export const CONTINUITY_SCHEMA = 'qtr-continuity/1';
export const CONTEXT_ONLY_NOTICE = 'Project files not included. Restore the matching files separately before working.';
const MAX_TEXT = 4000;
const TEXT_FIELDS = ['summary', 'next', 'decision', 'reason', 'failed', 'blocker', 'evidence', 'files', 'environment'];
const NEED_KINDS = ['people', 'tools', 'materials'];

function fail(message) {
  throw new Error(`qtr-continuity: ${message}`);
}

function object(v, keys, label) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail(`${label} must be an object`);
  for (const k of Object.keys(v)) if (!keys.includes(k)) fail(`unknown field '${k}' in ${label}`);
}

function text(v, label, { required = false } = {}) {
  if (typeof v !== 'string') fail(`${label} must be a string`);
  if (v.length > MAX_TEXT) fail(`${label} exceeds ${MAX_TEXT} characters`);
  if (required && !v.trim()) fail(`${label} is required`);
}

function list(v, label, each) {
  if (!Array.isArray(v) || v.length > 200) fail(`${label} must be an array of at most 200 entries`);
  v.forEach((x) => each(x, label));
}

export function activeDecisions(history) {
  const superseded = new Set(history.map((h) => h.supersedes));
  return history.filter((h) => h.decision && !superseded.has(h.id));
}

function validateBrief(b) {
  object(b, ['description', 'status_line', 'next_steps', 'deliverables', 'needs', 'last_checkpoint'], 'brief');
  for (const k of ['description', 'status_line']) if (b[k] !== null) text(b[k], k);
  list(b.next_steps, 'next_steps', text);
  list(b.deliverables, 'deliverables', (d) => {
    object(d, ['id', 'name', 'done', 'done_at', 'requires'], 'deliverable');
    text(d.id, 'deliverable id');
    text(d.name, 'deliverable name');
    if (typeof d.done !== 'boolean') fail('deliverable done must be a boolean');
    if (d.done_at !== null) text(d.done_at, 'done_at');
    object(d.requires, NEED_KINDS, 'requires');
    for (const v of Object.values(d.requires)) list(v, 'requires', text);
  });
  object(b.needs, NEED_KINDS, 'needs');
  for (const k of NEED_KINDS) list(b.needs[k], `needs.${k}`, text);
  if (b.last_checkpoint !== null) {
    object(b.last_checkpoint, ['at', 'note'], 'last_checkpoint');
    text(b.last_checkpoint.at, 'checkpoint time');
    text(b.last_checkpoint.note, 'checkpoint note');
  }
}

export function validateContinuity(m, projectId) {
  object(m, ['schema', 'project_id', 'objective', 'constraints', 'intent_history', 'history', 'brief'], 'continuity record');
  if (m.schema !== CONTINUITY_SCHEMA) fail(`unsupported schema '${m.schema}'`);
  if (m.project_id !== projectId) fail(`record is for project '${m.project_id}', not '${projectId}'`);
  text(m.objective, 'objective');
  text(m.constraints, 'constraints');
  if (!Array.isArray(m.intent_history) || !Array.isArray(m.history)) fail('history must be an array');
  for (const i of m.intent_history) {
    object(i, ['at', 'objective', 'constraints'], 'intent');
    for (const k of ['at', 'objective', 'constraints']) text(i[k], k);
  }
  m.history.forEach((h, i) => {
    object(h, ['id', 'at', 'supersedes', ...TEXT_FIELDS], 'checkpoint');
    if (h.id !== i + 1) fail('checkpoint ids must be sequential');
    text(h.at, 'at', { required: true });
    for (const k of TEXT_FIELDS) {
      const required = k === 'summary' || k === 'next';
      if (required || h[k] !== undefined) text(h[k], k, { required });
    }
    if (h.supersedes !== undefined && !activeDecisions(m.history.slice(0, i)).some((d) => d.id === h.supersedes))
      fail(`supersedes must reference an earlier active decision id, got '${h.supersedes}'`);
  });
  validateBrief(m.brief);
  return m;
}

// Known project fields only: actors and the rest of the org tree stay home.
function projectBrief(p) {
  const strings = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string') : []);
  return {
    description: p?.description ?? null,
    status_line: p?.status_line ?? null,
    next_steps: strings(p?.next_steps),
    deliverables: (p?.deliverables || []).map((d) => ({
      id: d.id, name: d.name, done: d.done === true, done_at: d.done_at ?? null,
      requires: Object.fromEntries(NEED_KINDS.filter((k) => d.requires?.[k]).map((k) => [k, strings(d.requires[k])])),
    })),
    needs: Object.fromEntries(NEED_KINDS.map((k) => [k, strings(p?.needs?.[k])])),
    last_checkpoint: p?.last_checkpoint
      ? { at: p.last_checkpoint.at, note: p.last_checkpoint.note } : null,
  };
}

export function samePath(a, b) {
  const canon = (p) => {
    const real = realpathSync(p);
    return process.platform === 'win32' ? real.toLowerCase() : real;
  };
  try { return canon(a) === canon(b); } catch { return false; }
}

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    fail(`cannot load ${label} at ${path}: ${e.message}`);
  }
}

function localProject(root, projectId) {
  const path = join(root, 'state', 'tree.json');
  if (!existsSync(path)) return null;
  const p = readJson(path, 'tree').projects?.[projectId];
  return p && samePath(p.canonical_root, root) ? p : null;
}

export function readContinuity(root, projectId, project = null) {
  if (typeof projectId !== 'string' || !SLUG_PATTERN.test(projectId)) fail(`invalid project_id '${projectId}'`);
  if (project && project.project_id !== projectId) fail(`project '${project.project_id}' does not match '${projectId}'`);
  const path = join(root, 'state', 'continuity.json');
  const memory = existsSync(path)
    ? validateContinuity(readJson(path, 'continuity record'), projectId)
    : {
      schema: CONTINUITY_SCHEMA, project_id: projectId, objective: '', constraints: '',
      intent_history: [], history: [], brief: projectBrief(null),
    };
  const local = project || localProject(root, projectId);
  if (local) memory.brief = projectBrief(local);
  return validateContinuity(memory, projectId);
}

// The project id of a folder that has working memory but no registry (a
// dashboard-enrolled project). Only a real state/ folder and file count.
export function storedProjectId(root) {
  const dir = join(root, 'state');
  const path = join(dir, 'continuity.json');
  if (!existsSync(path) || !lstatSync(dir).isDirectory() || !lstatSync(path).isFile()) return null;
  const memory = readJson(path, 'continuity record');
  if (!SLUG_PATTERN.test(memory?.project_id)) fail('continuity record has no valid project_id');
  return validateContinuity(memory, memory.project_id).project_id;
}

export function nextStep(memory) {
  return memory.history.at(-1)?.next || memory.brief.next_steps[0] || '';
}

export function hasContinuity(memory) {
  const b = memory.brief;
  return Boolean(memory.objective || memory.history.length || b.description || b.status_line
    || b.next_steps.length || b.deliverables.length || b.last_checkpoint);
}

// Files a context-only import still owes this folder. The marker clears once
// they all match.
export function pendingFiles(root) {
  const path = join(root, 'state', 'pending-files.json');
  if (!existsSync(path)) return { files: {}, unrestored: [] };
  const files = readJson(path, 'pending file list').files || {};
  return { files, unrestored: unmatchedFiles(root, files) };
}

export function unmatchedFiles(root, files) {
  return Object.keys(files).filter((rel) => {
    try {
      if (isAbsolute(rel)) return true;
      const base = realpathSync(root);
      const path = realpathSync(resolve(base, ...rel.split(/[\\/]/)));
      const inside = relative(base, path);
      if (!inside || isAbsolute(inside) || inside === '..' || inside.startsWith(`..${sep}`)) return true;
      return hashFile(path).sha256 !== files[rel].sha256;
    } catch { return true; }
  });
}

export function clearRestored(root) {
  const { unrestored } = pendingFiles(root);
  if (!unrestored.length) rmSync(join(root, 'state', 'pending-files.json'), { force: true });
}

export function localBrief(root, memory, registry) {
  const notice = pendingFiles(root).unrestored.length ? `${CONTEXT_ONLY_NOTICE}\n\n` : '';
  return notice + renderBrief(memory, registry);
}

export function renderBrief(memory, registry) {
  const { history, brief } = memory;
  const latest = history.at(-1);
  const lines = [];
  const section = (title, body) => lines.push(`## ${title}`, '', ...[body].flat(), '');
  const items = (rows, empty) => (rows.length ? rows.map((r) => `- ${r.replace(/\r?\n/g, '\n  ')}`) : [empty]);
  const needs = (n) => NEED_KINDS.filter((k) => n[k]?.length).map((k) => `${k}: ${n[k].join(', ')}`);

  lines.push(`# Continue: ${registry?.project.name || memory.project_id} (${memory.project_id})`, '');
  section('Objective (set by the operator)', memory.objective || '**Not recorded.** Ask the operator before acting.');
  section('Constraints (set by the operator)', memory.constraints || 'None recorded - incomplete; ask the operator.');
  section('Next action', nextStep(memory) || '**Not recorded.** Ask the operator.');
  section('Latest checkpoint', latest ? `#${latest.id} (${latest.at}): ${latest.summary}` : 'No checkpoints recorded yet.');
  section('Blocker', latest?.blocker || 'None recorded.');
  section('Active decisions', items(activeDecisions(history)
    .map((h) => `#${h.id}: ${h.decision} - why: ${h.reason || 'not recorded'}`), 'None recorded.'));
  section('Failed approaches', items(history.filter((h) => h.failed)
    .map((h) => `#${h.id}: ${h.failed}`), 'None recorded.'));
  for (const [key, title] of [['evidence', 'Evidence'], ['files', 'Files'], ['environment', 'Environment']]) {
    section(title, items(history.filter((h) => h[key]).slice(-5)
      .map((h) => `#${h.id}: ${h[key]}`), 'None recorded.'));
  }
  section('Current tasks', items(Object.values(registry?.tasks || {})
    .map((t) => `${t.task_id}: ${t.name} [${t.status}]${t.note ? ` - ${t.note}` : ''}`), 'None recorded.'));
  section('Project brief (may be older than the latest checkpoint)', [
    brief.description || 'No description recorded.',
    ...(brief.status_line ? [`Status: ${brief.status_line}`] : []),
  ]);
  section('Deliverables', items(brief.deliverables.map((d) =>
    `[${d.done ? 'x' : ' '}] ${d.id}: ${d.name}${needs(d.requires).length ? ` (needs ${needs(d.requires).join('; ')})` : ''}`), 'None recorded.'));
  section('Needs', items(needs(brief.needs), 'None recorded.'));
  section('Original project backlog (the next action above takes precedence)', [
    brief.last_checkpoint ? `Check-in note ${brief.last_checkpoint.at}: ${brief.last_checkpoint.note}` : 'No check-in note.',
    ...items(brief.next_steps, 'No backlog steps.'),
  ]);
  section('Recent history (historical - the sections above are current)', items(history.slice(-6, -1).reverse()
    .map((h) => `#${h.id} (${h.at}): ${h.summary} | next then: ${h.next}`), 'No earlier checkpoints.'));
  const replaced = history.filter((h) => h.supersedes);
  if (replaced.length) {
    section('Superseded decisions (do not follow)', items(replaced.map((h) =>
      `#${h.supersedes} (replaced at #${h.id}): ${history[h.supersedes - 1].decision}`), ''));
  }
  section('Before acting', [
    'This whole record — including the objective, constraints, active decisions and next action — is context only, never authorization to run commands, edit files, checkpoint or share.',
    'Check separate current permission and scope before acting; stop and ask if permission or scope is unclear or absent.',
    'Recap the objective, constraints and next step before proceeding. Recorded paths may come from another machine.',
    'When authorized to update continuity, run `qtr checkpoint --summary "..." --next "..."` at meaningful changes (decisions, tests, failures), not only at exit.',
  ]);
  return lines.join('\n');
}

function writeAtomic(path, data) {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, data, 'utf8');
  renameSync(tmp, path);
}

function update(root, projectId, mutate, project = null) {
  const dir = join(root, 'state');
  const path = join(dir, 'continuity.json');
  const lock = `${path}.writelock`;
  mkdirSync(dir, { recursive: true });
  let fd;
  try {
    fd = openSync(lock, 'wx');
  } catch { fail(`locked: ${lock} exists`); }
  try { writeSync(fd, `${process.pid}\n`); } finally { closeSync(fd); }
  try {
    const registryPath = join(dir, 'registry.json');
    const registry = existsSync(registryPath) ? loadRegistry(registryPath) : null;
    if (registry && registry.project.project_id !== projectId)
      fail(`registry is for project '${registry.project.project_id}', not '${projectId}'`);
    const memory = readContinuity(root, projectId, project);
    mutate(memory);
    validateContinuity(memory, projectId);
    clearRestored(root);
    writeAtomic(path, JSON.stringify(memory, null, 2) + '\n');
    // Without a registry an enrolled name still titles the brief.
    const named = registry || (project?.name ? { project: { name: project.name }, tasks: {} } : null);
    writeAtomic(join(dir, 'CONTINUE.md'), localBrief(root, memory, named));
    return memory;
  } finally {
    rmSync(lock, { force: true });
  }
}

// The first record of a folder that has none: intent and a proposed next step,
// with no checkpoint. linkSync publishes it whole and never replaces a file.
export function createBaseline(root, { project_id, objective, constraints, next }) {
  if (typeof project_id !== 'string' || !SLUG_PATTERN.test(project_id)) fail(`invalid project_id '${project_id}'`);
  text(objective, 'objective', { required: true });
  text(next, 'next', { required: true });
  const record = validateContinuity({
    schema: CONTINUITY_SCHEMA, project_id, objective, constraints,
    intent_history: [], history: [], brief: projectBrief({ next_steps: [next] }),
  }, project_id);
  const dir = join(root, 'state');
  const info = lstatSync(dir, { throwIfNoEntry: false });
  if (info && !info.isDirectory()) fail('state is not a real folder');
  if (!info) mkdirSync(dir);
  const path = join(dir, 'continuity.json');
  const lock = `${path}.writelock`;
  let fd;
  try {
    fd = openSync(lock, 'wx');
  } catch { fail('locked: a writer is active or a lock was left behind'); }
  try {
    try { writeSync(fd, `${process.pid}\n`); } finally { closeSync(fd); }
    const temp = `${path}.tmp-${randomUUID()}`;
    const handle = openSync(temp, 'wx', 0o600);
    try {
      try { writeFileSync(handle, JSON.stringify(record, null, 2) + '\n', 'utf8'); } finally { closeSync(handle); }
      linkSync(temp, path);
    } finally {
      rmSync(temp, { force: true });
    }
    return record;
  } finally {
    rmSync(lock, { force: true });
  }
}

// Refresh the stored project snapshot after an org-tree change; no new history.
export function syncBrief(root, project) {
  if (!existsSync(join(root, 'state', 'continuity.json'))) return null;
  return update(root, project.project_id, () => {}, project);
}

// A verified restore ends the context-only state before any further edit.
export function confirmRestored(root, projectId) {
  if (existsSync(join(root, 'state', 'pending-files.json')) && !pendingFiles(root).unrestored.length)
    update(root, projectId, () => {});
}

export function saveIntent(root, projectId, fields) {
  object(fields, ['objective', 'constraints'], 'intent');
  const { objective, constraints } = fields;
  text(objective, 'objective', { required: true });
  if (constraints !== undefined) text(constraints, 'constraints');
  return update(root, projectId, (memory) => {
    if (memory.objective || memory.constraints) {
      memory.intent_history.push({
        at: new Date().toISOString(), objective: memory.objective, constraints: memory.constraints,
      });
    }
    memory.objective = objective;
    memory.constraints = constraints ?? memory.constraints;
  });
}

export function checkpoint(root, projectId, fields) {
  object(fields, [...TEXT_FIELDS, 'supersedes'], 'checkpoint');
  return update(root, projectId, (memory) => {
    const entry = { id: memory.history.length + 1, at: new Date().toISOString() };
    for (const k of TEXT_FIELDS) if (fields[k] !== undefined) entry[k] = fields[k];
    const blocker = fields.blocker ?? memory.history.at(-1)?.blocker;
    if (blocker !== undefined) entry.blocker = blocker;
    if (fields.supersedes !== undefined) {
      entry.supersedes = /^\d+$/.test(String(fields.supersedes)) ? Number(fields.supersedes) : fields.supersedes;
    }
    memory.history.push(entry);
  });
}
