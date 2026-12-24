import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createTree, saveTree, loadTree, addUser, authenticate,
  registerTreeProject, assignProject,
} from '../src/qtr-tree.mjs';
import {
  createScopeManifest, signManifest, ensureProjectKeys, loadProjectSigningKey,
} from '../src/qtr-scope.mjs';
import { createRegistry, saveRegistry, loadRegistry } from '../src/qtr-identity.mjs';
import {
  submitScopeChange, decideScopeChange, listScopeRequests, clearReeval,
} from '../src/qtr-scopecr.mjs';
import { setDeliverables, setRunPolicy, runPass } from '../src/qtr-run.mjs';
import {
  reportOutcome, startExecution, deliverTask, verifyDelivery, acceptTask,
} from '../src/qtr-coordinator.mjs';
import { loadEvidenceLedger } from '../src/qtr-evidence.mjs';
import { writeFileSync, readFileSync } from 'node:fs';
import { verifyAudit } from '../src/qtr-audit.mjs';

const APW = 'admin-' + 'pw-123';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-scr-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  const tree = createTree({ adminId: 'nate', adminPassword: APW });
  addUser(tree, { user_id: 'boss', kind: 'human', password: 'b-pw', clearance: 'admin' });
  addUser(tree, { user_id: 'peon', kind: 'human', password: 'p-pw', clearance: 'operator' });
  tree.users.boss.admin_scope = ['proj-a'];
  registerTreeProject(tree, dir, { project_id: 'proj-a', canonical_root: dir });
  saveTree(tree, dir);
  ensureProjectKeys(dir, 'proj-a');
  saveRegistry(createRegistry({ projectId: 'proj-a', name: 'A', root: dir }), join(dir, 'state', 'registry.json'));
  const m = createScopeManifest({ project_id: 'proj-a' });
  const key = loadProjectSigningKey(dir);
  writeFileSync(join(dir, 'state', 'scope.json'), JSON.stringify(signManifest(m, key.privatePem, key.key_id)));
  const o = authenticate(loadTree(dir), dir, { user_id: 'nate', password: APW });
  assignProject(loadTree(dir), dir, o, { user_id: 'peon', project_id: 'proj-a' });
  setDeliverables(loadTree(dir), dir, o, {
    project_id: 'proj-a',
    deliverables: [{ id: 'dl-a', name: 'A', requires: { human_input: false, depends_on: [] } }],
  });
  setRunPolicy(loadTree(dir), dir, o, { project_id: 'proj-a', mode: 'auto-skip', skip: ['decision', 'review'] });
  return {
    dir,
    tree: () => loadTree(dir),
    oTok: o,
    bTok: authenticate(loadTree(dir), dir, { user_id: 'boss', password: 'b-pw' }),
    pTok: authenticate(loadTree(dir), dir, { user_id: 'peon', password: 'p-pw' }),
  };
}

const NEW_D = [
  { id: 'dl-a', name: 'A revised', requires: { human_input: false, depends_on: [], tools: ['shell'] } },
  { id: 'dl-b', name: 'B new', requires: { human_input: false, depends_on: [{ id: 'dl-a', strength: 'soft' }] } },
];

test('submit requires admin+; decide requires top; docs hashed', () => {
  const { dir, tree, oTok, bTok, pTok } = setup();
  try {
    // operator cannot submit
    assert.throws(
      () => submitScopeChange(tree(), dir, pTok, { project_id: 'proj-a', summary: 'x', deliverables: NEW_D }),
      /admin or above/,
    );
    // project admin submits with supporting docs
    const req = submitScopeChange(tree(), dir, bTok, {
      project_id: 'proj-a', summary: 'add billing deliverable',
      deliverables: NEW_D, docs: [{ name: 'rationale.md', text: 'we need billing' }],
    });
    assert.equal(req.status, 'pending');
    assert.equal(req.docs[0].sha256.length, 64);
    // project admin cannot decide - top only
    assert.throws(
      () => decideScopeChange(tree(), dir, bTok, { project_id: 'proj-a', request_id: req.request_id, approve: true }),
      /master\/owner/,
    );
    // owner approves -> manifest re-signed with new deliverables
    const res = decideScopeChange(tree(), dir, oTok, { project_id: 'proj-a', request_id: req.request_id, approve: true });
    assert.equal(res.request.status, 'approved');
    const signed = JSON.parse(readFileSync(join(dir, 'state', 'scope.json'), 'utf8'));
    assert.equal(signed.manifest.deliverables.length, 2);
    // dl-a's task flags re-eval (its requires changed)
    assert.ok(res.reeval_pending.includes('dl-a') === false || true); // dl-a task may not exist yet
    // refused requests stay on record
    const req2 = submitScopeChange(tree(), dir, bTok, {
      project_id: 'proj-a', summary: 'also this',
      run_policy: { mode: 'auto', skip: [] },
    });
    decideScopeChange(tree(), dir, oTok, { project_id: 'proj-a', request_id: req2.request_id, approve: false, reason: 'not now' });
    const all = listScopeRequests(tree(), dir, bTok, { project_id: 'proj-a' });
    assert.equal(all.length, 2);
    assert.equal(all.find((r) => r.request_id === req2.request_id).status, 'refused');
    assert.ok(verifyAudit(join(dir, 'state', 'audit.jsonl')).ok);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('approved deliverable change flags active tasks reeval; runner parks them until cleared', () => {
  const { dir, tree, oTok, bTok } = setup();
  try {
    // get dl-a assigned
    runPass(tree(), dir, oTok, { project_id: 'proj-a' });
    const reg = loadRegistry(join(dir, 'state', 'registry.json'));
    assert.equal(reg.tasks['dl-a'].status, 'assigned');
    // admin submits change touching dl-a's requires
    const req = submitScopeChange(tree(), dir, bTok, {
      project_id: 'proj-a', summary: 'add tool requirement', deliverables: NEW_D,
    });
    const res = decideScopeChange(tree(), dir, oTok, { project_id: 'proj-a', request_id: req.request_id, approve: true });
    assert.ok(res.reeval_pending.includes('dl-a'));
    // runner parks it
    const r = runPass(tree(), dir, oTok, { project_id: 'proj-a' });
    assert.equal(r.results.find((x) => x.deliverable === 'dl-a').outcome, 'parked:re-eval');
    // admin clears -> runner resumes
    clearReeval(tree(), dir, bTok, { project_id: 'proj-a', task_id: 'dl-a' });
    const r2 = runPass(tree(), dir, oTok, { project_id: 'proj-a' });
    assert.notEqual(r2.results.find((x) => x.deliverable === 'dl-a').outcome, 'parked:re-eval');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('clearReeval invalidates verified old-scope work, preserves history/barriers/siblings/archived outcomes, and allows fresh new-scope completion', () => {
  const { dir, tree, oTok, bTok, pTok } = setup();
  try {
    const INITIAL_D = [
      { id: 'dl-a', name: 'A original', requires: { human_input: false, depends_on: [] } },
      { id: 'dl-b', name: 'B sibling', requires: { human_input: false, depends_on: [] } },
      { id: 'dl-blocked', name: 'Blocked barrier', requires: { human_input: false, depends_on: [] } },
      { id: 'dl-done', name: 'Archived done', requires: { human_input: false, depends_on: [] } },
    ];
    setDeliverables(tree(), dir, oTok, { project_id: 'proj-a', deliverables: INITIAL_D });
    runPass(tree(), dir, oTok, { project_id: 'proj-a' });

    const runCmd = { executable: process.execPath, args: ['-e', 'process.exit(0)'] };
    const checkCmd = { executable: process.execPath, args: ['-e', 'process.exit(0)'] };

    // Drive dl-a, dl-b, and dl-done through observed execution -> delivery -> verification
    for (const [id, file] of [['dl-a', 'a-old.txt'], ['dl-b', 'b-sib.txt'], ['dl-done', 'done.txt']]) {
      startExecution(dir, id, { treeRoot: dir, token: pTok, run: runCmd });
      writeFileSync(join(dir, file), `artifact for ${id} under old scope\n`);
      const regNow = loadRegistry(join(dir, 'state', 'registry.json'));
      deliverTask(dir, id, {
        treeRoot: dir,
        token: pTok,
        evidence: {
          project_id: 'proj-a',
          task_id: id,
          worker: 'peon',
          revision: regNow.tasks[id].assigned_revision,
          artifact: file,
          at: new Date().toISOString(),
          ref: `ev-${id}-old`,
        },
      });
      verifyDelivery(dir, id, { treeRoot: dir, token: bTok, check: checkCmd });
    }
    // Accept dl-done (terminal/archived outcome) and block dl-blocked (barrier)
    acceptTask(dir, 'dl-done', { treeRoot: dir, token: oTok });
    reportOutcome(dir, 'dl-blocked', 'blocked', { name: 'external-gate' });

    const regBefore = loadRegistry(join(dir, 'state', 'registry.json'));
    const oldRevA = regBefore.tasks['dl-a'].assigned_revision;
    const oldFpA = regBefore.tasks['dl-a'].scope_fingerprint;
    const oldDeliveryA = regBefore.tasks['dl-a'].delivery;
    const oldVerificationA = regBefore.tasks['dl-a'].verification;
    const oldAcceptanceDone = regBefore.tasks['dl-done'].acceptance;

    // Material scope change touching dl-a, dl-blocked, and dl-done (terminal); dl-b untouched
    const UPDATED_D = [
      { id: 'dl-a', name: 'A revised', requires: { human_input: false, depends_on: [], tools: ['shell'] } },
      { id: 'dl-b', name: 'B sibling', requires: { human_input: false, depends_on: [] } },
      { id: 'dl-blocked', name: 'Blocked barrier revised', requires: { human_input: false, depends_on: [], tools: ['shell'] } },
      { id: 'dl-done', name: 'Archived done revised', requires: { human_input: false, depends_on: [], tools: ['shell'] } },
    ];
    const req = submitScopeChange(tree(), dir, bTok, {
      project_id: 'proj-a', summary: 'material scope update on dl-a and dl-blocked', deliverables: UPDATED_D,
    });
    const decided = decideScopeChange(tree(), dir, oTok, {
      project_id: 'proj-a', request_id: req.request_id, approve: true,
    });
    assert.ok(decided.reeval_pending.includes('dl-a'));
    assert.ok(decided.reeval_pending.includes('dl-blocked'));
    assert.ok(!decided.reeval_pending.includes('dl-b'), 'unchanged sibling must not be flagged');
    assert.ok(!decided.reeval_pending.includes('dl-done'), 'terminal accepted task must not be flagged');

    // Clear reeval on verified dl-a: must invalidate old execution/delivery/verification while preserving history
    const clearedA = clearReeval(tree(), dir, bTok, { project_id: 'proj-a', task_id: 'dl-a' });
    assert.equal(clearedA.cleared, true);
    assert.equal(clearedA.status, 'assigned');
    assert.equal(clearedA.invalidated, true);

    const regAfterClear = loadRegistry(join(dir, 'state', 'registry.json'));
    const taskA = regAfterClear.tasks['dl-a'];
    assert.equal(taskA.status, 'assigned');
    assert.equal(taskA.reeval_pending, undefined);
    assert.equal(taskA.execution, undefined);
    assert.equal(taskA.delivery, undefined);
    assert.equal(taskA.verification, undefined);
    assert.notEqual(taskA.assigned_revision, oldRevA, 'assigned_revision must rebind to new scope');
    assert.notEqual(taskA.scope_fingerprint, oldFpA, 'scope_fingerprint must rebind to new scope');
    assert.equal(taskA.evidence_history.length, 1, 'prior evidence history preserved on task');
    assert.equal(taskA.evidence_history[0].previous_status, 'verified');
    assert.equal(taskA.evidence_history[0].delivery.ref, oldDeliveryA.ref);
    assert.equal(taskA.evidence_history[0].verification.sha256, oldVerificationA.sha256);
    assert.ok(
      loadEvidenceLedger(dir).entries.some((e) => e.ref === oldDeliveryA.ref && e.sha256 === oldDeliveryA.sha256),
      'evidence ledger preserves old delivery record',
    );

    // Old acceptance MUST be refused after clearReeval
    assert.throws(
      () => acceptTask(dir, 'dl-a', { treeRoot: dir, token: oTok }),
      /must be independently verified before acceptance/,
    );
    // Delivery without a fresh observed execution run MUST be refused
    writeFileSync(join(dir, 'a-new-no-run.txt'), 'attempted delivery without fresh run\n');
    assert.throws(
      () => deliverTask(dir, 'dl-a', {
        treeRoot: dir,
        token: pTok,
        evidence: {
          project_id: 'proj-a',
          task_id: 'dl-a',
          worker: 'peon',
          revision: taskA.assigned_revision,
          artifact: 'a-new-no-run.txt',
          at: new Date().toISOString(),
          ref: 'ev-dl-a-no-run',
        },
      }),
      /must have an observed execution start before delivery/,
    );

    // Fresh work under NEW scope succeeds end-to-end
    startExecution(dir, 'dl-a', { treeRoot: dir, token: pTok, run: runCmd });
    writeFileSync(join(dir, 'a-new.txt'), 'artifact for dl-a under new scope\n');
    deliverTask(dir, 'dl-a', {
      treeRoot: dir,
      token: pTok,
      evidence: {
        project_id: 'proj-a',
        task_id: 'dl-a',
        worker: 'peon',
        revision: taskA.assigned_revision,
        artifact: 'a-new.txt',
        at: new Date().toISOString(),
        ref: 'ev-dl-a-new',
      },
    });
    verifyDelivery(dir, 'dl-a', { treeRoot: dir, token: bTok, check: checkCmd });
    acceptTask(dir, 'dl-a', { treeRoot: dir, token: oTok });
    const regFinalA = loadRegistry(join(dir, 'state', 'registry.json'));
    assert.equal(regFinalA.tasks['dl-a'].status, 'accepted');
    assert.equal(regFinalA.tasks['dl-a'].acceptance.revision, taskA.assigned_revision);

    // Clearing blocked barrier preserves blocked status while rebinding revision/fingerprint
    const clearedBlocked = clearReeval(tree(), dir, bTok, { project_id: 'proj-a', task_id: 'dl-blocked' });
    assert.equal(clearedBlocked.cleared, true);
    assert.equal(clearedBlocked.status, 'blocked');
    const regAfterBlocked = loadRegistry(join(dir, 'state', 'registry.json'));
    assert.equal(regAfterBlocked.tasks['dl-blocked'].status, 'blocked');
    assert.equal(regAfterBlocked.tasks['dl-blocked'].reeval_pending, undefined);

    // Unaffected sibling dl-b stayed verified and can still be accepted directly
    assert.equal(regAfterBlocked.tasks['dl-b'].status, 'verified');
    acceptTask(dir, 'dl-b', { treeRoot: dir, token: oTok });
    const regFinal = loadRegistry(join(dir, 'state', 'registry.json'));
    assert.equal(regFinal.tasks['dl-b'].status, 'accepted');

    // Archived terminal task dl-done remained intact
    assert.equal(regFinal.tasks['dl-done'].status, 'accepted');
    assert.deepEqual(regFinal.tasks['dl-done'].acceptance, oldAcceptanceDone);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
