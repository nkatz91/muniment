import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createRegistry, saveRegistry, addTask,
} from '../src/qtr-identity.mjs';
import {
  createTree, saveTree, loadTree, addUser, authenticate, registerTreeProject, assignProject,
} from '../src/qtr-tree.mjs';
import {
  loadProject, createTask, assignTask, assignNext, startExecution,
  deliverTask, verifyDelivery, acceptTask, reportOutcome,
  reviewVerdict, statusView, nextPendingTask,
} from '../src/qtr-coordinator.mjs';
import { exportBundle, importBundle, pinSignerKey } from '../src/qtr-bundle.mjs';
import {
  createLauncher, registerProject, saveLauncher, launchThread, buildResumePack, loadLauncher,
} from '../src/qtr-launcher.mjs';

function makeProject(tasks = []) {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-coord-'));
  const reg = createRegistry({
    projectId: 'quittary', name: 'quittary', root: dir,
  });
  for (const [taskId, name] of tasks) addTask(reg, { taskId, name });
  mkdirSync(join(dir, 'state'), { recursive: true });
  saveRegistry(reg, join(dir, 'state', 'registry.json'));
  return dir;
}

function makeAuthTree(projectDir) {
  const tree = createTree({ adminId: 'nate', adminPassword: 'admin-pw-123' });
  addUser(tree, { user_id: 'devin', kind: 'model', password: 'devin-pw-123', clearance: 'operator' });
  addUser(tree, { user_id: 'reviewer', kind: 'human', password: 'rev-pw-123', clearance: 'operator' });
  saveTree(tree, projectDir);
  registerTreeProject(tree, projectDir, { project_id: 'quittary', canonical_root: projectDir });
  const ownerTok = authenticate(tree, projectDir, { user_id: 'nate', password: 'admin-pw-123' });
  assignProject(tree, projectDir, ownerTok, { user_id: 'devin', project_id: 'quittary' });
  assignProject(tree, projectDir, ownerTok, { user_id: 'reviewer', project_id: 'quittary' });
  const devinTok = authenticate(loadTree(projectDir), projectDir, { user_id: 'devin', password: 'devin-pw-123' });
  const revTok = authenticate(loadTree(projectDir), projectDir, { user_id: 'reviewer', password: 'rev-pw-123' });
  return { treeRoot: projectDir, ownerTok, devinTok, revTok };
}

const okRun = (artPath, text) => ({
  executable: process.execPath,
  args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(artPath)}, ${JSON.stringify(text)})`],
});

const okCheck = (needle) => ({
  executable: process.execPath,
  args: ['-e', `const fs=require('node:fs'); if(!fs.readFileSync(process.env.QTR_ARTIFACT_PATH,'utf8').includes(${JSON.stringify(needle)})) process.exit(1);`],
});

test('loadProject rejects a wrong directory', () => {
  const dir = makeProject();
  try {
    assert.throws(() => loadProject(tmpdir()), /wrong project directory|cannot load/);
    assert.equal(loadProject(dir).registry.project.project_id, 'quittary');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('full bounded loop: create -> assign -> execute -> deliver -> verify -> accept', () => {
  const dir = makeProject();
  try {
    const { treeRoot, ownerTok, devinTok, revTok } = makeAuthTree(dir);
    createTask(dir, { taskId: 't-one', name: 'Task one' });
    const { task: assigned } = assignTask(dir, 't-one', 'coordinator', { worker: 'devin', revision: 'rev-1' });
    assert.equal(assigned.status, 'assigned');
    const art = join(dir, 'out-one.txt');
    const { task: running } = startExecution(dir, 't-one', {
      treeRoot, token: devinTok, revision: 'rev-1', run: okRun(art, 'task-one-result\n'),
    });
    assert.equal(running.status, 'executing');
    assert.ok(running.execution.receipt_id && running.execution.pid > 0);
    const { task: delivered } = deliverTask(dir, 't-one', {
      treeRoot, token: devinTok, revision: 'rev-1', artifact: art,
    });
    assert.equal(delivered.status, 'delivered');
    const { task: verified } = verifyDelivery(dir, 't-one', {
      treeRoot, token: revTok, check: okCheck('task-one-result'),
    });
    assert.equal(verified.status, 'verified');
    const { task: done } = acceptTask(dir, 't-one', { treeRoot, token: ownerTok });
    assert.equal(done.status, 'accepted');
    const view = statusView(dir);
    assert.equal(view.dropped, 0);
    assert.ok(view.lines.length >= 1);
    assert.match(view.next, /Next action:/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('review rejection clears obsolete delivery/execution and returns task to assigned for fresh start', () => {
  const dir = makeProject([['t-two', 'Task two']]);
  try {
    const { treeRoot, devinTok, revTok } = makeAuthTree(dir);
    assignTask(dir, 't-two', 'coordinator', { worker: 'devin' });
    const art = join(dir, 'out-two.txt');
    startExecution(dir, 't-two', { treeRoot, token: devinTok, run: okRun(art, 'draft-two\n') });
    deliverTask(dir, 't-two', { treeRoot, token: devinTok, artifact: art });
    // Unauthenticated rework on managed project fails closed
    assert.throws(() => reviewVerdict(dir, 't-two', false), /authenticated project session/i);
    reviewVerdict(dir, 't-two', false, 'gemini-checkpoint', { treeRoot, token: revTok });
    const { registry } = loadProject(dir);
    assert.equal(registry.tasks['t-two'].status, 'assigned');
    assert.equal(registry.tasks['t-two'].execution, undefined);
    assert.equal(registry.tasks['t-two'].delivery, undefined);
    assert.equal(registry.tasks['t-two'].verification, undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('assignNext picks first pending and fails when none remain', () => {
  const dir = makeProject([['a-first', 'Alpha'], ['b-second', 'Beta']]);
  try {
    const { task } = assignNext(dir);
    assert.equal(task.task_id, 'a-first');
    assert.equal(task.status, 'assigned');
    const { task: second } = assignNext(dir);
    assert.equal(second.task_id, 'b-second');
    assert.equal(second.status, 'assigned');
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

test('a verified Traveler keeps history but not authority, private actors or sender paths', (t) => {
  const dir = makeProject([['t-one', 'One']]);
  const target = mkdtempSync(join(tmpdir(), 'qtr-dest-'));
  t.after(() => { for (const d of [dir, target]) rmSync(d, { recursive: true, force: true }); });
  const { ownerTok, devinTok, revTok } = makeAuthTree(dir);
  const launcher = createLauncher();
  registerProject(launcher, { project_id: 'quittary', canonical_root: dir, approved_agents: ['local'],
    recognition: { identity_prompt: 'Local', forbidden_markers: [] } });
  saveLauncher(launcher, dir);
  const thread = launchThread(launcher, dir, 'quittary', 'local', { treeRoot: dir, token: revTok });
  assignTask(dir, 't-one', 'coordinator', { worker: 'devin' });
  startExecution(dir, 't-one', { token: devinTok, run: okRun(join(dir, 'report.txt'), 'pass') });
  deliverTask(dir, 't-one', { token: devinTok, artifact: 'report.txt' });
  verifyDelivery(dir, 't-one', { token: revTok, check: okCheck('pass') });
  const before = loadProject(dir).registry;
  const { text, findings, bundle } = exportBundle(dir, { working: true });
  assert.deepEqual(findings, []);
  assert.deepEqual(loadProject(dir).registry, before);
  const carried = JSON.stringify([bundle.sections.registry, bundle.sections.launcher]);
  assert.doesNotMatch(carried, /reviewer|tree_root|actor_id|assigned_worker|output_sha256/);
  assert.ok(!carried.includes(JSON.stringify(dir).slice(1, -1)));
  const task = bundle.sections.registry.tasks['t-one'];
  assert.equal(task.receipt_summary.artifact, 'report.txt');
  assert.equal(task.receipt_summary.verified_at, before.tasks['t-one'].verification.verified_at);
  assert.equal(task.needs_local_assignment, true);
  const path = join(dir, 'out.qtb.json');
  writeFileSync(path, text);
  pinSignerKey(join(target, 'state', 'trusted-keys.json'),
    { key_id: bundle.signer.key_id, public_pem: bundle.signer.public_pem, project_id: 'quittary' });
  assert.ok(importBundle(path, target, { confirmed: true }).staged);
  assert.equal(buildResumePack(loadLauncher(target), thread.thread_id, { standaloneRoot: target }).context_scope, 'unverified');
  assert.throws(() => acceptTask(target, 't-one', { treeRoot: dir, token: ownerTok }), /fresh local assignment/);
  assert.throws(() => assignTask(target, 't-one', 'coordinator', { worker: 'devin' }), /authenticated project session/);
  const local = makeAuthTree(target);
  assert.equal(assignTask(target, 't-one', 'coordinator', { treeRoot: target, token: local.ownerTok, worker: 'devin' }).task.status, 'assigned');
  assert.throws(() => deliverTask(target, 't-one', { token: local.devinTok, artifact: 'report.txt' }), /observed execution/);
});
