import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createTree, saveTree, loadTree, addUser, authenticate,
  registerTreeProject, assignProject, setLifecycle, grantCap, unassignProject,
} from '../src/qtr-tree.mjs';
import {
  createScopeManifest, signManifest, ensureProjectKeys, loadProjectSigningKey,
} from '../src/qtr-scope.mjs';
import { createRegistry, saveRegistry } from '../src/qtr-identity.mjs';
import {
  reportOutcome, startExecution, deliverTask, verifyDelivery, acceptTask,
} from '../src/qtr-coordinator.mjs';
import { setRunPolicy, setDeliverables, runPass, runWatch } from '../src/qtr-run.mjs';
import { writeFileSync, readFileSync } from 'node:fs';

const APW = 'admin-' + 'pw-123';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-run-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  const tree = createTree({ adminId: 'nate', adminPassword: APW });
  addUser(tree, { user_id: 'boss', kind: 'human', password: 'b-pw', clearance: 'admin' });
  tree.users.boss.admin_scope = ['proj-a'];
  addUser(tree, { user_id: 'peon', kind: 'human', password: 'p-pw', clearance: 'viewer' });
  addUser(tree, { user_id: 'devin', kind: 'model', password: 'd-pw', clearance: 'operator' });
  registerTreeProject(tree, dir, { project_id: 'proj-a', canonical_root: dir });
  saveTree(tree, dir);
  const oTokInit = authenticate(loadTree(dir), dir, { user_id: 'nate', password: APW });
  assignProject(loadTree(dir), dir, oTokInit, { user_id: 'devin', project_id: 'proj-a' });
  // signed scope + registry on the canonical root
  ensureProjectKeys(dir, 'proj-a');
  const reg = createRegistry({ projectId: 'proj-a', name: 'Proj A', root: dir });
  saveRegistry(reg, join(dir, 'state', 'registry.json'));
  const m = createScopeManifest({ project_id: 'proj-a', approver: 'nate' });
  const key = loadKeys(dir);
  writeFileSync(join(dir, 'state', 'scope.json'), JSON.stringify(signManifest(m, key.privatePem, key.key_id), null, 2));
  return {
    dir,
    tree: () => loadTree(dir),
    oTok: oTokInit,
    bTok: authenticate(loadTree(dir), dir, { user_id: 'boss', password: 'b-pw' }),
    pTok: authenticate(loadTree(dir), dir, { user_id: 'peon', password: 'p-pw' }),
    dTok: authenticate(loadTree(dir), dir, { user_id: 'devin', password: 'd-pw' }),
  };
}

function loadKeys(dir) { return loadProjectSigningKey(dir); }

const DELIVERABLES = [
  {
    id: 'dl-a', name: 'First deliverable',
    requires: { human_input: false, decisions: ['storage-choice'], tools: ['shell'], depends_on: [] },
  },
  {
    id: 'dl-b', name: 'Second deliverable',
    requires: { human_input: false, decisions: [], depends_on: [{ id: 'dl-a', strength: 'hard' }] },
  },
  {
    id: 'dl-c', name: 'Human deliverable',
    requires: { human_input: true, depends_on: [{ id: 'dl-a', strength: 'soft' }] },
  },
];

test('policy + deliverables are signed into scope; non-admin refused', () => {
  const { dir, tree, oTok, bTok, pTok } = setup();
  try {
    setDeliverables(tree(), dir, bTok, { project_id: 'proj-a', deliverables: DELIVERABLES });
    setRunPolicy(tree(), dir, bTok, { project_id: 'proj-a', mode: 'auto-skip', skip: ['decision', 'review'] });
    const signed = JSON.parse(readFileSync(join(dir, 'state', 'scope.json'), 'utf8'));
    assert.equal(signed.manifest.run_policy.mode, 'auto-skip');
    assert.equal(signed.manifest.deliverables.length, 3);
    // viewer cannot set policy
    assert.throws(
      () => setRunPolicy(tree(), dir, pTok, { project_id: 'proj-a', mode: 'auto' }),
      /run-policy capability/,
    );
    // never-list cannot be policy-skipped even by owner
    assert.throws(
      () => setRunPolicy(tree(), dir, oTok, { project_id: 'proj-a', mode: 'auto-skip', skip: ['checkout'] }),
      /hard barrier/,
    );
    // hard-dep violation refused at validation
    assert.throws(
      () => setDeliverables(tree(), dir, bTok, {
        project_id: 'proj-a',
        deliverables: [{ id: 'dx', name: 'dx', requires: { depends_on: [{ id: 'ghost', strength: 'hard' }] } }],
      }),
      /depends on unknown 'ghost'/,
    );
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('runner: assigns, parks human_input + hard deps, auto-resolves declared decisions', () => {
  const { dir, tree, bTok, dTok } = setup();
  try {
    setDeliverables(tree(), dir, bTok, { project_id: 'proj-a', deliverables: DELIVERABLES });
    setRunPolicy(tree(), dir, bTok, { project_id: 'proj-a', mode: 'auto-skip', skip: ['decision', 'review'] });
    // pass 1: dl-a assigned, dl-b parks on hard dep, dl-c parks on human_input
    let r = runPass(tree(), dir, bTok, { project_id: 'proj-a' });
    const first = Object.fromEntries(r.results.map((x) => [x.deliverable, x.outcome]));
    assert.equal(first['dl-a'], 'assigned');
    assert.equal(first['dl-b'], 'parked:hard-dependency(dl-a)');
    assert.equal(first['dl-c'], 'parked:human-input');
    // worker hits the declared decision WITH a recommendation
    reportOutcome(dir, 'dl-a', 'decision', {
      source: 'devin', name: 'storage-choice', recommendation: 'sqlite',
    });
    r = runPass(tree(), dir, bTok, { project_id: 'proj-a' });
    const second = Object.fromEntries(r.results.map((x) => [x.deliverable, x.outcome]));
    assert.equal(second['dl-a'], 'auto-resolved:decision');
    // worker executes via controlled runner, delivers real artifact, distinct authenticated verifier checks, authority accepts
    const artA = join(dir, 'dl-a-output.txt');
    startExecution(dir, 'dl-a', {
      treeRoot: dir,
      token: dTok,
      run: {
        executable: process.execPath,
        args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(artA)}, 'dl-a verified output\\n')`],
      },
    });
    deliverTask(dir, 'dl-a', { treeRoot: dir, token: dTok, artifact: artA });
    // Before verification & acceptance, dl-b stays parked on hard dependency
    r = runPass(tree(), dir, bTok, { project_id: 'proj-a' });
    const mid = Object.fromEntries(r.results.map((x) => [x.deliverable, x.outcome]));
    assert.equal(mid['dl-a'], 'parked:verification');
    assert.equal(mid['dl-b'], 'parked:hard-dependency(dl-a)');
    verifyDelivery(dir, 'dl-a', {
      treeRoot: dir,
      token: bTok,
      check: {
        executable: process.execPath,
        args: ['-e', "const fs=require('node:fs'); if(!fs.readFileSync(process.env.QTR_ARTIFACT_PATH,'utf8').includes('dl-a verified output')) process.exit(1);"],
      },
    });
    r = runPass(tree(), dir, bTok, { project_id: 'proj-a' });
    const preAccept = Object.fromEntries(r.results.map((x) => [x.deliverable, x.outcome]));
    assert.equal(preAccept['dl-a'], 'parked:acceptance');
    assert.equal(preAccept['dl-b'], 'parked:hard-dependency(dl-a)');
    acceptTask(dir, 'dl-a', { treeRoot: dir, token: bTok });
    r = runPass(tree(), dir, bTok, { project_id: 'proj-a' });
    const third = Object.fromEntries(r.results.map((x) => [x.deliverable, x.outcome]));
    assert.equal(third['dl-a'], 'accepted');
    assert.equal(third['dl-b'], 'assigned');
    // barrier mode never auto-resolves
    setRunPolicy(tree(), dir, bTok, { project_id: 'proj-a', mode: 'barrier' });
    reportOutcome(dir, 'dl-b', 'decision', { source: 'devin', name: 'anything', recommendation: 'yes' });
    r = runPass(tree(), dir, bTok, { project_id: 'proj-a' });
    const fourth = Object.fromEntries(r.results.map((x) => [x.deliverable, x.outcome]));
    assert.equal(fourth['dl-b'], 'parked:decision');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('undeclared decision + missing recommendation park indeterminate/undeclared', () => {
  const { dir, tree, bTok } = setup();
  try {
    setDeliverables(tree(), dir, bTok, { project_id: 'proj-a', deliverables: DELIVERABLES });
    setRunPolicy(tree(), dir, bTok, { project_id: 'proj-a', mode: 'auto-skip', skip: ['decision'] });
    runPass(tree(), dir, bTok, { project_id: 'proj-a' }); // dl-a assigned
    // undeclared decision name -> parks even though policy allows skip
    reportOutcome(dir, 'dl-a', 'decision', { source: 'devin', name: 'surprise-call', recommendation: 'go' });
    let r = runPass(tree(), dir, bTok, { project_id: 'proj-a' });
    assert.equal(r.results[0].outcome, 'parked:undeclared-decision');
    // back to active then a declared decision with NO recommendation ->
    // indeterminate (fail closed - no basis to approve)
    const reg = JSON.parse(readFileSync(join(dir, 'state', 'registry.json'), 'utf8'));
    reg.tasks['dl-a'].status = 'active';
    writeFileSync(join(dir, 'state', 'registry.json'), JSON.stringify(reg));
    reportOutcome(dir, 'dl-a', 'decision', { source: 'devin', name: 'storage-choice' });
    r = runPass(tree(), dir, bTok, { project_id: 'proj-a' });
    assert.equal(r.results[0].outcome, 'parked:indeterminate');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('auto modes refuse undeclared deliverables; deliveries park for verification/acceptance (no automatic acceptance)', () => {
  const { dir, tree, bTok, dTok } = setup();
  try {
    setDeliverables(tree(), dir, bTok, {
      project_id: 'proj-a',
      deliverables: [
        { id: 'dl-x', name: 'declared', requires: { human_input: false, depends_on: [] } },
        { id: 'dl-y', name: 'undeclared' }, // no requires
      ],
    });
    setRunPolicy(tree(), dir, bTok, { project_id: 'proj-a', mode: 'auto' });
    assert.throws(
      () => runPass(tree(), dir, bTok, { project_id: 'proj-a' }),
      /undeclared is human-gated/,
    );
    // Even under auto-skip, delivered work parks for independent verification and never auto-accepts
    setDeliverables(tree(), dir, bTok, {
      project_id: 'proj-a',
      deliverables: [{ id: 'dl-z', name: 'rev', requires: { human_input: false, depends_on: [] } }],
    });
    setRunPolicy(tree(), dir, bTok, { project_id: 'proj-a', mode: 'auto-skip', skip: ['review'] });
    runPass(tree(), dir, bTok, { project_id: 'proj-a' });
    const artZ = join(dir, 'dl-z-output.txt');
    startExecution(dir, 'dl-z', {
      treeRoot: dir,
      token: dTok,
      run: {
        executable: process.execPath,
        args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(artZ)}, 'dl-z output\\n')`],
      },
    });
    deliverTask(dir, 'dl-z', { treeRoot: dir, token: dTok, artifact: artZ });
    const r = runPass(tree(), dir, bTok, { project_id: 'proj-a' });
    assert.equal(r.results[0].outcome, 'parked:verification');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('watch mode: immediate pass, then a pass per event-stream change', async () => {
  const { dir, tree, bTok } = setup();
  try {
    setDeliverables(tree(), dir, bTok, { project_id: 'proj-a', deliverables: DELIVERABLES });
    setRunPolicy(tree(), dir, bTok, { project_id: 'proj-a', mode: 'auto-skip', skip: ['decision', 'review'] });
    const watching = runWatch(tree(), dir, bTok, {
      project_id: 'proj-a', intervalMs: 20, maxPasses: 5, maxIdle: 15,
    });
    await sleep(70); // let the immediate pass assign dl-a
    reportOutcome(dir, 'dl-a', 'decision', {
      source: 'devin', name: 'storage-choice', recommendation: 'sqlite',
    });
    const res = await watching;
    assert.ok(res.passes >= 2, `expected >=2 passes, got ${res.passes}`);
    const outcomes = res.history.flatMap((h) => (h.results || []).map((r) => r.outcome));
    assert.ok(outcomes.includes('assigned'));
    assert.ok(outcomes.includes('auto-resolved:decision'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('watch mode stops when the project leaves active', async () => {
  const { dir, tree, oTok, bTok } = setup();
  try {
    setDeliverables(tree(), dir, bTok, { project_id: 'proj-a', deliverables: DELIVERABLES });
    const watching = runWatch(tree(), dir, bTok, {
      project_id: 'proj-a', intervalMs: 20, maxPasses: 50, maxIdle: 50,
    });
    await sleep(40); // first (immediate) pass lands
    setLifecycle(tree(), dir, oTok, { project_id: 'proj-a', lifecycle: 'finished' });
    // touch the event stream so the watcher wakes for the fatal pass
    reportOutcome(dir, 'dl-a', 'decision', { source: 'devin', name: 'x', recommendation: 'y' });
    await assert.rejects(watching, /only active projects run/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a run-policy grant is not membership after unassignment', async () => {
  const { dir, tree, oTok, pTok } = setup();
  try {
    const project_id = 'proj-a';
    assignProject(tree(), dir, oTok, { user_id: 'peon', project_id });
    grantCap(tree(), dir, oTok, { user_id: 'peon', cap: 'run-policy', scope: project_id });
    setDeliverables(tree(), dir, pTok, { project_id, deliverables: DELIVERABLES });
    unassignProject(tree(), dir, oTok, { user_id: 'peon', project_id });
    const read = () => ['registry.json', 'scope.json'].map(name => readFileSync(join(dir, 'state', name), 'utf8'));
    const before = read();
    assert.throws(() => runPass(tree(), dir, pTok, { project_id }), /project assignment/);
    assert.throws(() => setRunPolicy(tree(), dir, pTok, { project_id, mode: 'auto' }), /project assignment/);
    assert.throws(() => setDeliverables(tree(), dir, pTok, { project_id, deliverables: DELIVERABLES }), /project assignment/);
    await assert.rejects(runWatch(tree(), dir, pTok, { project_id, maxPasses: 1 }), /project assignment/);
    assert.deepEqual(read(), before);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
