// giant-coordinator.mjs - the minimal coordinator: ties registry, events,
// and status into one bounded assign -> work -> report -> review loop.
// Fails closed: wrong directory, unknown task, illegal transition all throw.

import { join, resolve } from 'node:path';
import {
  loadRegistry, saveRegistry, addTask, transitionTask, resolveTask,
  resolveProjectRoot,
} from './giant-identity.mjs';
import { emitEvent, replay, contentRef } from './giant-events.mjs';
import { summarize, nextAction } from './giant-status.mjs';

function fail(message) {
  throw new Error(`giant-coordinator: ${message}`);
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

export function assignTask(root, taskId, source = 'coordinator') {
  const { registry, registryPath, eventsPath } = loadProject(root);
  const task = resolveTask(registry, taskId);
  transitionTask(registry, task.task_id, 'active');
  saveRegistry(registry, registryPath);
  const event = emitEvent(eventsPath, {
    source, kind: 'assigned', task_id: task.task_id,
  });
  return { task, event };
}

export function assignNext(root, source = 'coordinator') {
  const { registry } = loadProject(root);
  const task = nextPendingTask(registry);
  if (!task) fail('no pending tasks');
  return assignTask(root, task.task_id, source);
}

// Worker reports an outcome; kind must be a terminal-ish lifecycle kind.
const REPORT_KINDS = new Map([
  ['completed', 'completed'],
  ['blocked', 'blocked'],
  ['decision', 'decision'],
  ['review', 'review'],
  ['failed', 'failed'],
]);

export function reportOutcome(root, taskId, kind, { source = 'devin', ref, name = null, recommendation = null } = {}) {
  const to = REPORT_KINDS.get(kind);
  if (!to) fail(`invalid report kind '${kind}'`);
  const { registry, registryPath, eventsPath } = loadProject(root);
  const task = resolveTask(registry, taskId);
  transitionTask(registry, task.task_id, to);
  // Barrier reports carry their content on the task record: the runner's
  // auto-skip resolution needs the decision's declared name and the
  // worker's recommendation (events can't carry freeform fields).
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

// Reviewer verdict on a task currently in review. accept=true completes it;
// accept=false sends it back to active for rework.
export function reviewVerdict(root, taskId, accept, source = 'gemini-checkpoint') {
  const { registry, registryPath, eventsPath } = loadProject(root);
  const task = resolveTask(registry, taskId);
  if (task.status !== 'review')
    fail(`task '${task.task_id}' is '${task.status}', not in review`);
  transitionTask(registry, task.task_id, accept ? 'completed' : 'active');
  saveRegistry(registry, registryPath);
  const event = emitEvent(eventsPath, {
    source, kind: 'verdict', task_id: task.task_id,
  });
  return { task, event };
}

export function statusView(root) {
  const { eventsPath } = loadProject(root);
  const { rows, dropped } = replay(eventsPath);
  return { lines: summarize(rows), next: nextAction(rows), dropped };
}
