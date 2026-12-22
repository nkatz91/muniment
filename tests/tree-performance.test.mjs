import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createTree, saveTree, loadTree, addUser, authenticate,
  registerTreeProject, assignProject, grantCap, checkout, checkin,
} from '../src/giant-tree.mjs';
import { userReport, teamReport, addManagerComment } from '../src/giant-performance.mjs';
import { addTask, createRegistry, saveRegistry } from '../src/giant-identity.mjs';
import { emitEvent } from '../src/giant-events.mjs';
import { verifyAudit } from '../src/giant-audit.mjs';

const APW = 'admin-' + 'pw-123';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'giant-perf-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  const tree = createTree({ adminId: 'nate', adminPassword: APW });
  addUser(tree, { user_id: 'worker', kind: 'human', password: 'w-pw', clearance: 'operator' });
  addUser(tree, { user_id: 'mgr', kind: 'human', password: 'm-pw', clearance: 'admin' });
  addUser(tree, { user_id: 'agent-x', kind: 'model', password: 'x-pw', clearance: 'operator' });
  tree.users.mgr.admin_scope = ['proj-a'];
  registerTreeProject(tree, dir, { project_id: 'proj-a', canonical_root: dir, required_clearance: 'operator' });
  saveTree(tree, dir);
  const o = authenticate(loadTree(dir), dir, { user_id: 'nate', password: APW });
  assignProject(loadTree(dir), dir, o, { user_id: 'worker', project_id: 'proj-a' });
  assignProject(loadTree(dir), dir, o, { user_id: 'agent-x', project_id: 'proj-a' });
  return {
    dir,
    tree: () => loadTree(dir),
    oTok: o,
    wTok: authenticate(loadTree(dir), dir, { user_id: 'worker', password: 'w-pw' }),
    mTok: authenticate(loadTree(dir), dir, { user_id: 'mgr', password: 'm-pw' }),
    xTok: authenticate(loadTree(dir), dir, { user_id: 'agent-x', password: 'x-pw' }),
  };
}

test('report: session time + checkout time attributed; tasks from events', () => {
  const { dir, tree, oTok, wTok, mTok } = setup();
  try {
    // do real work: checkout, some events, checkin
    const co = checkout(tree(), dir, wTok, 'proj-a');
    const reg = createRegistry({ projectId: 'proj-a', name: 'Proj A', root: dir });
    addTask(reg, { taskId: 'task-1', name: 'migrate' });
    saveRegistry(reg, join(dir, 'state', 'registry.json'));
    const ev = join(dir, 'state', 'events.jsonl');
    emitEvent(ev, { source: 'coordinator', kind: 'assigned', task_id: 'task-1' });
    emitEvent(ev, { source: 'human', kind: 'completed', task_id: 'task-1' });
    checkin(tree(), dir, co.checkout_token);
    const rep = userReport(tree(), dir, mTok, { user_id: 'worker' });
    assert.equal(rep.user_id, 'worker');
    assert.ok(rep.sessions.signed_in_time_ms > 0);
    assert.equal(rep.checkouts.checkouts, 1);
    assert.ok(rep.checkouts.checkout_time_ms >= 0);
    assert.equal(rep.per_project['proj-a'].completed, 1);
    assert.equal(rep.per_project['proj-a'].tasks, 1);
    assert.ok(verifyAudit(join(dir, 'state', 'audit.jsonl')).ok);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('gate: subjects cannot self-view; plain users refused; scoped reach', () => {
  const { dir, tree, oTok, wTok, mTok } = setup();
  try {
    // mgr is admin of proj-a -> entitled; worker is not
    assert.throws(() => userReport(tree(), dir, wTok, { user_id: 'agent-x' }), /performance-view/);
    // mgr cannot view own record even though entitled
    assert.throws(() => userReport(tree(), dir, mTok, { user_id: 'mgr' }), /own performance/);
    // mgr (admin of proj-a only) sees worker (assigned proj-a) but not outsiders
    const rep = userReport(tree(), dir, mTok, { user_id: 'worker' });
    assert.equal(rep.user_id, 'worker');
    // a viewer with a performance-view grant on proj-a also sees proj members
    grantCap(tree(), dir, oTok, { user_id: 'worker', cap: 'performance-view', scope: 'proj-a' });
    const rep2 = userReport(tree(), dir, wTok, { user_id: 'agent-x' });
    assert.equal(rep2.user_id, 'agent-x');
    // but still cannot self-view
    assert.throws(() => userReport(tree(), dir, wTok, { user_id: 'worker' }), /own performance/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('team roll-up + manager comments are manager-only', () => {
  const { dir, tree, mTok, wTok } = setup();
  try {
    const team = teamReport(tree(), dir, mTok, {});
    assert.ok(team.rows.some((r) => r.user_id === 'worker'));
    assert.ok(!team.rows.some((r) => r.user_id === 'mgr')); // self excluded
    // worker cannot comment or read team
    assert.throws(() => teamReport(tree(), dir, wTok, {}), /performance-view/);
    const c = addManagerComment(tree(), dir, mTok, { user_id: 'worker', text: 'strong handoffs this sprint' });
    assert.equal(c.comments, 1);
    const rep = userReport(tree(), dir, mTok, { user_id: 'worker' });
    assert.equal(rep.manager_comments[0].text, 'strong handoffs this sprint');
    assert.equal(rep.manager_comments[0].sensitive, 'employee-records');
    // worker cannot comment on their own record
    assert.throws(() => addManagerComment(tree(), dir, wTok, { user_id: 'worker', text: 'x' }), /performance-view|own record/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
