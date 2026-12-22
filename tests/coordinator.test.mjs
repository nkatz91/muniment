import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createRegistry, saveRegistry, addTask,
} from '../src/giant-identity.mjs';
import {
  loadProject, createTask, assignTask, assignNext, reportOutcome,
  reviewVerdict, statusView, nextPendingTask,
} from '../src/giant-coordinator.mjs';

function makeProject(tasks = []) {
  const dir = mkdtempSync(join(tmpdir(), 'giant-coord-'));
  const reg = createRegistry({
    projectId: 'iron-giant', name: 'Iron Giant', root: dir,
  });
  for (const [taskId, name] of tasks) addTask(reg, { taskId, name });
  mkdirSync(join(dir, 'state'), { recursive: true });
  saveRegistry(reg, join(dir, 'state', 'registry.json'));
  return dir;
}

test('loadProject rejects a wrong directory', () => {
  const dir = makeProject();
  try {
    assert.throws(() => loadProject(tmpdir()), /wrong project directory|cannot load/);
    assert.equal(loadProject(dir).registry.project.project_id, 'iron-giant');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('full bounded loop: create -> assign -> report -> review -> complete', () => {
  const dir = makeProject();
  try {
    createTask(dir, { taskId: 't-one', name: 'Task one' });
    const { task: assigned } = assignTask(dir, 't-one');
    assert.equal(assigned.status, 'active');
    const { task: reviewed } = reportOutcome(dir, 't-one', 'review');
    assert.equal(reviewed.status, 'review');
    const { task: done } = reviewVerdict(dir, 't-one', true);
    assert.equal(done.status, 'completed');
    const view = statusView(dir);
    assert.equal(view.dropped, 0);
    assert.ok(view.lines.length >= 1);
    assert.match(view.next, /Next action:/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('review rejection returns task to active for rework', () => {
  const dir = makeProject([['t-two', 'Task two']]);
  try {
    assignTask(dir, 't-two');
    reportOutcome(dir, 't-two', 'review');
    reviewVerdict(dir, 't-two', false);
    const { registry } = loadProject(dir);
    assert.equal(registry.tasks['t-two'].status, 'active');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('assignNext picks first pending and fails when none remain', () => {
  const dir = makeProject([['a-first', 'Alpha'], ['b-second', 'Beta']]);
  try {
    const { task } = assignNext(dir);
    assert.equal(task.task_id, 'a-first');
    reportOutcome(dir, 'a-first', 'completed');
    const { task: second } = assignNext(dir);
    assert.equal(second.task_id, 'b-second');
    reportOutcome(dir, 'b-second', 'completed');
    assert.throws(() => assignNext(dir), /no pending tasks/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('reviewVerdict fails closed on non-review task', () => {
  const dir = makeProject([['t-three', 'Task three']]);
  try {
    assignTask(dir, 't-three');
    assert.throws(() => reviewVerdict(dir, 't-three', true), /not in review/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('nextPendingTask skips non-pending statuses', () => {
  const dir = makeProject([['task-x', 'Task X'], ['task-y', 'Task Y']]);
  try {
    assignTask(dir, 'task-x');
    reportOutcome(dir, 'task-x', 'blocked');
    const { registry } = loadProject(dir);
    assert.equal(nextPendingTask(registry).task_id, 'task-y');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
