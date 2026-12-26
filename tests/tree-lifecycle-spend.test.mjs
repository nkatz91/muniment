import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createTree, saveTree, loadTree, addUser, authenticate,
  registerTreeProject, assignProject, checkout,
  setLifecycle, listProjectsByLifecycle, grantCap,
} from '../src/qtr-tree.mjs';
import { setBudget, recordSpend, spendReport } from '../src/qtr-spend.mjs';
import { validateDeliverables } from '../src/qtr-scope.mjs';
import { verifyAudit } from '../src/qtr-audit.mjs';

const APW = 'admin-' + 'pw-123';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-life-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  const tree = createTree({ adminId: 'nate', adminPassword: APW });
  addUser(tree, { user_id: 'boss', kind: 'human', password: 'b-pw', clearance: 'admin' });
  addUser(tree, { user_id: 'worker', kind: 'human', password: 'w-pw', clearance: 'operator' });
  tree.users.boss.admin_scope = ['proj-a'];
  registerTreeProject(tree, dir, { project_id: 'proj-a', canonical_root: dir });
  registerTreeProject(tree, dir, { project_id: 'proj-future', canonical_root: dir, lifecycle: 'proposed' });
  saveTree(tree, dir);
  const o = authenticate(loadTree(dir), dir, { user_id: 'nate', password: APW });
  assignProject(loadTree(dir), dir, o, { user_id: 'worker', project_id: 'proj-a' });
  return {
    dir,
    tree: () => loadTree(dir),
    oTok: o,
    bTok: authenticate(loadTree(dir), dir, { user_id: 'boss', password: 'b-pw' }),
    wTok: authenticate(loadTree(dir), dir, { user_id: 'worker', password: 'w-pw' }),
  };
}

test('lifecycle collections + transitions; non-active projects refuse checkout', () => {
  const { dir, tree, oTok, bTok, wTok } = setup();
  try {
    // owner sees both proposed and active; scoped admin sees only in-scope proj-a
    let groups = listProjectsByLifecycle(tree(), dir, oTok);
    assert.equal(groups.proposed[0].project_id, 'proj-future');
    assert.equal(groups.active[0].project_id, 'proj-a');
    const bossGroups = listProjectsByLifecycle(tree(), dir, bTok);
    assert.equal(bossGroups.proposed.length, 0);
    assert.equal(bossGroups.active[0].project_id, 'proj-a');
    assignProject(tree(), dir, oTok, { user_id: 'worker', project_id: 'proj-future' });
    assert.throws(
      () => checkout(tree(), dir, wTok, 'proj-future'),
      /proposed - checkouts are closed/,
    );
    // project admin finishes their project; cannot archive (top only)
    setLifecycle(tree(), dir, bTok, { project_id: 'proj-a', lifecycle: 'finished' });
    assert.throws(
      () => setLifecycle(tree(), dir, bTok, { project_id: 'proj-a', lifecycle: 'archived' }),
      /master\/owner/,
    );
    setLifecycle(tree(), dir, oTok, { project_id: 'proj-a', lifecycle: 'archived' });
    groups = listProjectsByLifecycle(tree(), dir, oTok);
    assert.equal(groups.archived[0].project_id, 'proj-a');
    // boss is admin of proj-a -> still sees it archived; worker doesn't
    assert.equal(listProjectsByLifecycle(tree(), dir, wTok).archived.length, 0);
    // canceled projects also close
    setLifecycle(tree(), dir, bTok, { project_id: 'proj-a', lifecycle: 'canceled' });
    assert.throws(() => checkout(tree(), dir, wTok, 'proj-a'), /canceled/);
    assert.ok(verifyAudit(join(dir, 'state', 'audit.jsonl')).ok);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('deliverable questions validate; budgets track three currencies + over-cap', () => {
  const { dir, tree, bTok, wTok } = setup();
  try {
    // questions entries need {id, text}
    assert.throws(
      () => validateDeliverables([{ id: 'dl-a', name: 'x', requires: { questions: [{ id: 'bad q id' }] } }]),
      /questions entries need \{id, text\}/,
    );
    validateDeliverables([{
      id: 'dl-a', name: 'x',
      requires: { questions: [{ id: 'q-1', text: 'which storage engine?' }] },
    }]);
    // budget: total 100 USD + per-deliverable cap 40 + tool cap
    setBudget(tree(), dir, bTok, {
      project_id: 'proj-a', currency: 'USD', total: 100,
      per_deliverable: { 'dl-a': 40 }, tool_cap_units: 10,
    });
    recordSpend(tree(), dir, wTok, { project_id: 'proj-a', deliverable: 'dl-a', kind: 'currency', amount: 45 });
    recordSpend(tree(), dir, wTok, { project_id: 'proj-a', deliverable: 'dl-a', kind: 'tool', tool_id: 'shell', units: 3 });
    recordSpend(tree(), dir, wTok, { project_id: 'proj-a', kind: 'time', ms: 3600000 });
    const rep = spendReport(tree(), dir, wTok, { project_id: 'proj-a' });
    assert.equal(rep.totals.currency, 45);
    assert.equal(rep.totals.tool_units, 3);
    assert.equal(rep.totals.time_ms, 3600000);
    assert.equal(rep.per_deliverable['dl-a'].currency, 45);
    // dl-a exceeded its 40 cap; project under 100 total
    assert.deepEqual(rep.over_cap_deliverables, ['dl-a']);
    assert.equal(rep.over_budget, false);
    // push the project over: +60 currency -> 105 > 100
    recordSpend(tree(), dir, wTok, { project_id: 'proj-a', kind: 'currency', amount: 60 });
    const rep2 = spendReport(tree(), dir, wTok, { project_id: 'proj-a' });
    assert.equal(rep2.over_budget, true);
    // non-member cannot see the report
    const t = tree();
    addUser(t, { user_id: 'outsider', kind: 'human', password: 'x-pw', clearance: 'viewer' });
    saveTree(t, dir);
    const xTok = authenticate(loadTree(dir), dir, { user_id: 'outsider', password: 'x-pw' });
    assert.throws(() => spendReport(tree(), dir, xTok, { project_id: 'proj-a' }), /not a member/);
    // and cannot record spend
    assert.throws(
      () => recordSpend(tree(), dir, xTok, { project_id: 'proj-a', kind: 'currency', amount: 1 }),
      /only project members/,
    );
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
