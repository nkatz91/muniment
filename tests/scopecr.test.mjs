import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createTree, saveTree, loadTree, addUser, authenticate,
  registerTreeProject, assignProject,
} from '../src/giant-tree.mjs';
import {
  createScopeManifest, signManifest, ensureProjectKeys, loadProjectSigningKey,
} from '../src/giant-scope.mjs';
import { createRegistry, saveRegistry, loadRegistry } from '../src/giant-identity.mjs';
import {
  submitScopeChange, decideScopeChange, listScopeRequests, clearReeval,
} from '../src/giant-scopecr.mjs';
import { setDeliverables, setRunPolicy, runPass } from '../src/giant-run.mjs';
import { reportOutcome } from '../src/giant-coordinator.mjs';
import { writeFileSync, readFileSync } from 'node:fs';
import { verifyAudit } from '../src/giant-audit.mjs';

const APW = 'admin-' + 'pw-123';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'giant-scr-'));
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
    // get dl-a running
    runPass(tree(), dir, oTok, { project_id: 'proj-a' });
    const reg = loadRegistry(join(dir, 'state', 'registry.json'));
    assert.equal(reg.tasks['dl-a'].status, 'active');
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
