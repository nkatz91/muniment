import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync, mkdirSync, rmSync, existsSync, readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createTree, saveTree, loadTree, addUser, authenticate,
  registerTreeProject, assignProject, unassignProject,
} from '../src/qtr-tree.mjs';
import { createRegistry, saveRegistry, loadRegistry } from '../src/qtr-identity.mjs';
import { createTask, assignTask } from '../src/qtr-coordinator.mjs';
import { declareLockerTool } from '../src/qtr-locker-gov.mjs';

const REPO = dirname(dirname(fileURLToPath(import.meta.url)));
const QTR_CLI = join(REPO, 'qtr.mjs');

const OWNER_PW = 'owner-pw-12345';
const ADMIN_PW = 'admin-pw-12345';
const OP_PW = 'oper-pw-12345';
const MULTI_PW = 'multi-pw-12345';

function seedProjectDir(dir, projectId, taskIds = ['shared-task']) {
  mkdirSync(join(dir, 'state'), { recursive: true });
  saveRegistry(
    createRegistry({ projectId, name: `Project ${projectId}`, root: dir }),
    join(dir, 'state', 'registry.json'),
  );
  for (const tid of taskIds) {
    createTask(dir, { taskId: tid, name: `Task ${tid}` });
    assignTask(dir, tid, 'coordinator');
  }
}

function snapshotProject(dir) {
  const readIf = (rel) => {
    const p = join(dir, rel);
    return existsSync(p) ? readFileSync(p, 'utf8') : null;
  };
  return {
    registry: readIf('state/registry.json'),
    events: readIf('state/events.jsonl'),
    comments: readIf('state/comments.json'),
  };
}

function setupOrg() {
  const base = mkdtempSync(join(tmpdir(), 'qtr-handin-'));
  const orgRoot = join(base, 'org');
  const projARoot = join(base, 'proj-a');
  const projBRoot = join(base, 'proj-b');
  const mismatchRoot = join(base, 'proj-mismatch');

  // Seed org root with its own registry containing 'shared-task' so any
  // improper fallback to ROOT would be caught immediately.
  seedProjectDir(orgRoot, 'org-root', ['shared-task']);
  seedProjectDir(projARoot, 'proj-a', ['shared-task', 'admin-task', 'owner-task']);
  seedProjectDir(projBRoot, 'proj-b', ['shared-task', 'infer-task']);
  seedProjectDir(mismatchRoot, 'wrong-id-on-disk', ['shared-task']);

  const tree = createTree({ adminId: 'nate', adminPassword: OWNER_PW });
  addUser(tree, { user_id: 'boss', kind: 'human', password: ADMIN_PW, clearance: 'admin' });
  addUser(tree, { user_id: 'op', kind: 'human', password: OP_PW, clearance: 'operator' });
  addUser(tree, { user_id: 'multi', kind: 'human', password: MULTI_PW, clearance: 'operator' });
  tree.users.boss.admin_scope = ['proj-a'];

  registerTreeProject(tree, orgRoot, { project_id: 'proj-a', canonical_root: projARoot });
  registerTreeProject(tree, orgRoot, { project_id: 'proj-b', canonical_root: projBRoot });
  registerTreeProject(tree, orgRoot, { project_id: 'proj-mismatch', canonical_root: mismatchRoot });
  saveTree(tree, orgRoot);

  const ownerTok = authenticate(loadTree(orgRoot), orgRoot, { user_id: 'nate', password: OWNER_PW });
  assignProject(loadTree(orgRoot), orgRoot, ownerTok, { user_id: 'op', project_id: 'proj-a' });
  assignProject(loadTree(orgRoot), orgRoot, ownerTok, { user_id: 'op', project_id: 'proj-b' });
  assignProject(loadTree(orgRoot), orgRoot, ownerTok, { user_id: 'multi', project_id: 'proj-a' });
  assignProject(loadTree(orgRoot), orgRoot, ownerTok, { user_id: 'multi', project_id: 'proj-b' });

  // Declare an active org tool so --request-tool mints a real locker request
  declareLockerTool(loadTree(orgRoot), orgRoot, ownerTok, {
    tool_id: 'my-tool', capability: 'shell', note: 'synthetic tool', org: true,
  });
  const t = loadTree(orgRoot);
  t.locker.tools['my-tool'].status = 'active';
  saveTree(t, orgRoot);

  // Revoke op from proj-a (op remains assigned only to proj-b)
  unassignProject(loadTree(orgRoot), orgRoot, ownerTok, { user_id: 'op', project_id: 'proj-a' });

  return { base, orgRoot, projARoot, projBRoot, mismatchRoot };
}

function runHandIn(orgRoot, args) {
  return spawnSync(process.execPath, [QTR_CLI, 'hand-in', ...args], {
    cwd: orgRoot,
    env: { ...process.env, QTR_ROOT: orgRoot, DO_NOT_TRACK: '1' },
    encoding: 'utf8',
    timeout: 20000,
  });
}

function assertLockReleased(orgRoot) {
  assert.equal(
    existsSync(join(orgRoot, 'state', 'tree.json.writelock')),
    false,
    'tree account lock must be released after hand-in',
  );
}

test('revoked operator hand-in with --comment and --request-tool is denied with zero side effects; assigned sibling and single-assignment inference succeed', () => {
  const { base, orgRoot, projARoot, projBRoot } = setupOrg();
  try {
    const snapA = snapshotProject(projARoot);
    const reqCountBefore = Object.keys(loadTree(orgRoot).locker?.requests || {}).length;

    // 1. Revoked operator on proj-a -> DENIED, no mutations, lock released
    const denied = runHandIn(orgRoot, [
      'shared-task', '--project', 'proj-a', '--blocked',
      '--comment', 'blocked by spec', '--request-tool', 'my-tool',
      '-u', 'op', '-p', OP_PW,
    ]);
    assert.notEqual(denied.status, 0, 'revoked operator must be denied');
    assert.match(denied.stderr, /access denied/i);
    assert.deepEqual(snapshotProject(projARoot), snapA, 'proj-a state must remain unchanged');
    assert.equal(
      Object.keys(loadTree(orgRoot).locker?.requests || {}).length,
      reqCountBefore,
      'locker tool requests must remain unchanged on denial',
    );
    assertLockReleased(orgRoot);

    // 2. Assigned sibling proj-b -> SUCCEEDS, proj-a still unchanged, lock released
    const okB = runHandIn(orgRoot, [
      'shared-task', '--project', 'proj-b', '--blocked',
      '--comment', 'waiting on spec', '--request-tool', 'my-tool',
      '-u', 'op', '-p', OP_PW,
    ]);
    assert.equal(okB.status, 0, okB.stderr);
    const outB = JSON.parse(okB.stdout);
    assert.equal(outB.task.status, 'blocked');
    assert.equal(outB.comment.project_id, 'proj-b');
    assert.equal(outB.requests.length, 1);
    assert.equal(outB.requests[0].project_id, 'proj-b');
    assert.equal(loadRegistry(join(projBRoot, 'state', 'registry.json')).tasks['shared-task'].status, 'blocked');
    assert.deepEqual(snapshotProject(projARoot), snapA, 'proj-a must remain untouched');
    assertLockReleased(orgRoot);

    // 3. Single-assignment inference (op is assigned ONLY to proj-b) -> SUCCEEDS without --project
    const inferred = runHandIn(orgRoot, [
      'infer-task', '--decision', '--comment', 'needs choice',
      '-u', 'op', '-p', OP_PW,
    ]);
    assert.equal(inferred.status, 0, inferred.stderr);
    const outInf = JSON.parse(inferred.stdout);
    assert.equal(outInf.task.status, 'decision');
    assert.equal(outInf.comment.project_id, 'proj-b');
    assert.equal(loadRegistry(join(projBRoot, 'state', 'registry.json')).tasks['infer-task'].status, 'decision');
    assertLockReleased(orgRoot);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('owner and scoped admin explicit --project work; bare --completed is refused; unknown project never falls back to org ROOT', () => {
  const { base, orgRoot, projARoot } = setupOrg();
  try {
    const snapOrg = snapshotProject(orgRoot);

    // Scoped admin explicit --project proj-a succeeds
    const adminRes = runHandIn(orgRoot, [
      'admin-task', '--project', 'proj-a', '--blocked',
      '--comment', 'admin note', '-u', 'boss', '-p', ADMIN_PW,
    ]);
    assert.equal(adminRes.status, 0, adminRes.stderr);
    assert.equal(loadRegistry(join(projARoot, 'state', 'registry.json')).tasks['admin-task'].status, 'blocked');
    assertLockReleased(orgRoot);

    // Owner explicit --project proj-a succeeds
    const ownerRes = runHandIn(orgRoot, [
      'owner-task', '--project', 'proj-a', '--failed',
      '--comment', 'owner note', '-u', 'nate', '-p', OWNER_PW,
    ]);
    assert.equal(ownerRes.status, 0, ownerRes.stderr);
    assert.equal(loadRegistry(join(projARoot, 'state', 'registry.json')).tasks['owner-task'].status, 'failed');
    assertLockReleased(orgRoot);

    // Bare --completed is refused even for owner with explicit --project
    const snapABeforeComp = snapshotProject(projARoot);
    const compRes = runHandIn(orgRoot, [
      'shared-task', '--project', 'proj-a', '--completed',
      '-u', 'nate', '-p', OWNER_PW,
    ]);
    assert.notEqual(compRes.status, 0, 'bare --completed must be refused');
    assert.deepEqual(snapshotProject(projARoot), snapABeforeComp, 'proj-a must remain unchanged on refused --completed');
    assertLockReleased(orgRoot);

    // Unknown project (including owner) CANNOT fall back to org ROOT
    const unknownRes = runHandIn(orgRoot, [
      'shared-task', '--project', 'nonexistent-proj', '--blocked',
      '--comment', 'should fail', '-u', 'nate', '-p', OWNER_PW,
    ]);
    assert.notEqual(unknownRes.status, 0, 'unknown project must fail');
    assert.match(unknownRes.stderr, /unknown project/i);
    assert.deepEqual(snapshotProject(orgRoot), snapOrg, 'org ROOT must never be mutated as a fallback');
    assertLockReleased(orgRoot);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('ambiguous selection, duplicate/valueless --project, and mismatched registry are denied before mutation and release lock', () => {
  const { base, orgRoot, projARoot, projBRoot, mismatchRoot } = setupOrg();
  try {
    const snapA = snapshotProject(projARoot);
    const snapB = snapshotProject(projBRoot);
    const snapM = snapshotProject(mismatchRoot);
    const reqCountBefore = Object.keys(loadTree(orgRoot).locker?.requests || {}).length;

    // 1. Ambiguous selection: operator assigned to BOTH proj-a and proj-b omits --project
    const ambig = runHandIn(orgRoot, [
      'shared-task', '--blocked', '--comment', 'ambig',
      '-u', 'multi', '-p', MULTI_PW,
    ]);
    assert.notEqual(ambig.status, 0, 'ambiguous multi-project assignment must be denied');
    assert.match(ambig.stderr, /--project required/i);
    assert.deepEqual(snapshotProject(projARoot), snapA);
    assert.deepEqual(snapshotProject(projBRoot), snapB);
    assertLockReleased(orgRoot);

    // 2. Duplicate --project rejected
    const dup = runHandIn(orgRoot, [
      'shared-task', '--project', 'proj-a', '--project', 'proj-b', '--blocked',
      '-u', 'multi', '-p', MULTI_PW,
    ]);
    assert.notEqual(dup.status, 0, 'duplicate --project must be rejected');
    assert.match(dup.stderr, /duplicate --project/i);
    assert.deepEqual(snapshotProject(projARoot), snapA);
    assert.deepEqual(snapshotProject(projBRoot), snapB);
    assertLockReleased(orgRoot);

    // 3. Valueless --project rejected
    const valueless = runHandIn(orgRoot, [
      'shared-task', '--project', '--blocked',
      '-u', 'multi', '-p', MULTI_PW,
    ]);
    assert.notEqual(valueless.status, 0, 'valueless --project must be rejected');
    assert.match(valueless.stderr, /--project requires a value/i);
    assert.deepEqual(snapshotProject(projARoot), snapA);
    assert.deepEqual(snapshotProject(projBRoot), snapB);
    assertLockReleased(orgRoot);

    // 4. Mismatched registry (tree project_id != on-disk registry project_id) denied before mutation
    const mismatch = runHandIn(orgRoot, [
      'shared-task', '--project', 'proj-mismatch', '--blocked',
      '--comment', 'mismatch', '--request-tool', 'my-tool',
      '-u', 'nate', '-p', OWNER_PW,
    ]);
    assert.notEqual(mismatch.status, 0, 'mismatched registry must be denied');
    assert.match(mismatch.stderr, /registry project_id mismatch/i);
    assert.deepEqual(snapshotProject(mismatchRoot), snapM, 'mismatch folder must remain unchanged');
    assert.equal(
      Object.keys(loadTree(orgRoot).locker?.requests || {}).length,
      reqCountBefore,
      'locker tool requests must remain unchanged on mismatch',
    );
    assertLockReleased(orgRoot);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
