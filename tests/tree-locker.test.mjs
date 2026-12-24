import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createTree, saveTree, loadTree, addUser, authenticate,
  registerTreeProject, assignProject, grantCap, grantMaster,
} from '../src/qtr-tree.mjs';
import {
  declareLockerTool, decideLockerTool, checkoutTool,
  requestTool, decideToolRequest, listLocker,
} from '../src/qtr-locker-gov.mjs';
import { verifyAudit } from '../src/qtr-audit.mjs';

const APW = 'admin-' + 'pw-123';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-locker-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  const tree = createTree({ adminId: 'nate', adminPassword: APW });
  addUser(tree, { user_id: 'worker', kind: 'human', password: 'w-pw', clearance: 'operator' });
  addUser(tree, { user_id: 'lead', kind: 'human', password: 'l-pw', clearance: 'operator' });
  registerTreeProject(tree, dir, {
    project_id: 'proj-a', canonical_root: dir, required_clearance: 'viewer',
  });
  saveTree(tree, dir);
  // Sessions persist on disk (8h TTL) - mint all tokens up front so any
  // later loadTree() already contains them.
  return {
    dir,
    tree: () => loadTree(dir),
    oTok: authenticate(loadTree(dir), dir, { user_id: 'nate', password: APW }),
    wTok: authenticate(loadTree(dir), dir, { user_id: 'worker', password: 'w-pw' }),
    lTok: authenticate(loadTree(dir), dir, { user_id: 'lead', password: 'l-pw' }),
  };
}

test('self tool needs locker-add; org tool needs locker-add-org and lands pending', () => {
  const { dir, tree, oTok, wTok, lTok } = setup();
  try {
    // no caps -> refused
    assert.throws(
      () => declareLockerTool(tree(), dir, wTok, { tool_id: 'my-shell', capability: 'shell' }),
      /locker-add capability required/,
    );
    // owner grants locker-add; worker declares a self tool
    grantCap(tree(), dir, oTok, { user_id: 'worker', cap: 'locker-add' });
    const t = declareLockerTool(tree(), dir, wTok,
      { tool_id: 'my-shell', capability: 'shell', note: 'personal shell' });
    assert.equal(t.owner, 'worker');
    assert.equal(t.status, 'active');
    // org declaration needs locker-add-org
    assert.throws(
      () => declareLockerTool(tree(), dir, wTok,
        { tool_id: 'org-net', capability: 'network-write', org: true }),
      /locker-add-org capability required/,
    );
    grantCap(tree(), dir, oTok, { user_id: 'worker', cap: 'locker-add-org' });
    const orgT = declareLockerTool(tree(), dir, wTok,
      { tool_id: 'org-net', capability: 'network-write', org: true });
    assert.equal(orgT.owner, 'org');
    assert.equal(orgT.status, 'pending-approval');
    // non-top cannot approve at all
    assert.throws(
      () => decideLockerTool(tree(), dir, lTok, { tool_id: 'org-net', approve: true }),
      /master\/owner clearance required/,
    );
    // owner activates; locker-use + project assignment still gate checkout
    decideLockerTool(tree(), dir, oTok, { tool_id: 'org-net', approve: true });
    assignProject(tree(), dir, oTok, { user_id: 'worker', project_id: 'proj-a' });
    assert.throws(
      () => checkoutTool(tree(), dir, wTok, { tool_id: 'org-net', project_id: 'proj-a' }),
      /locker-use capability/,
    );
    grantCap(tree(), dir, oTok, { user_id: 'worker', cap: 'locker-use' });
    const co = checkoutTool(tree(), dir, wTok, { tool_id: 'org-net', project_id: 'proj-a' });
    assert.equal(co.project_id, 'proj-a');
    // private tool: lead cannot take worker's self tool
    assert.throws(
      () => checkoutTool(tree(), dir, lTok, { tool_id: 'my-shell', project_id: 'proj-a' }),
      /private to 'worker'/,
    );
    assert.ok(verifyAudit(join(dir, 'state', 'audit.jsonl')).ok);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a model cannot sign off an organization tool as a human reviewer', () => {
  const { dir, tree, oTok } = setup();
  try {
    const t = tree();
    addUser(t, { user_id: 'agent', kind: 'model', password: APW, clearance: 'master' });
    saveTree(t, dir);
    const agent = authenticate(tree(), dir, { user_id: 'agent', password: APW });
    declareLockerTool(tree(), dir, oTok, { tool_id: 'org-browser', capability: 'browser', org: true });
    assert.throws(() => decideLockerTool(tree(), dir, agent, { tool_id: 'org-browser', approve: true }), /human master/);
    assert.equal(tree().locker.tools['org-browser'].status, 'pending-approval');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('master cannot approve their own org declaration - four-eyes', () => {
  const { dir, tree, oTok, wTok, lTok } = setup();
  try {
    grantMaster(tree(), dir, oTok, { user_id: 'lead', acknowledge_master: true });
    const leadTok = lTok;
    declareLockerTool(tree(), dir, leadTok,
      { tool_id: 'org-deploy', capability: 'deploy', org: true });
    assert.throws(
      () => decideLockerTool(tree(), dir, leadTok, { tool_id: 'org-deploy', approve: true }),
      /four-eyes/,
    );
    const decided = decideLockerTool(tree(), dir, oTok, { tool_id: 'org-deploy', approve: true });
    assert.equal(decided.status, 'active');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('requests route to project admins; requester cannot self-decide', () => {
  const { dir, tree, oTok, wTok, lTok } = setup();
  try {
    // org tool active (owner declares, cannot self-approve -> need a master)
    grantMaster(tree(), dir, oTok, { user_id: 'lead', acknowledge_master: true });
    declareLockerTool(tree(), dir, oTok, { tool_id: 'org-shell', capability: 'shell', org: true });
    decideLockerTool(tree(), dir, lTok, { tool_id: 'org-shell', approve: true });
    // worker on proj-a; 'boss' is project-scoped admin of proj-a only.
    // (lead stays master - used below only to prove scope does NOT leak.)
    const t = tree();
    addUser(t, { user_id: 'boss', kind: 'human', password: 'b-pw', clearance: 'admin' });
    t.users.boss.admin_scope = ['proj-a'];
    saveTree(t, dir);
    assignProject(tree(), dir, oTok, { user_id: 'worker', project_id: 'proj-a' });
    const bTok = authenticate(loadTree(dir), dir, { user_id: 'boss', password: 'b-pw' });
    // worker requests the existing tool
    const req = requestTool(tree(), dir, wTok,
      { tool_id: 'org-shell', project_id: 'proj-a', comment: 'need it for the migration' });
    assert.equal(req.kind, 'tool-requested');
    assert.equal(req.status, 'pending');
    // requester cannot self-decide
    assert.throws(
      () => decideToolRequest(tree(), dir, wTok, { request_id: req.request_id, fulfill: true }),
      /required|own request/,
    );
    // project admin sees it in their queue and fulfills
    const bossView = listLocker(tree(), dir, bTok);
    assert.equal(bossView.pending_my_review.length, 1);
    const done = decideToolRequest(tree(), dir, bTok,
      { request_id: req.request_id, fulfill: true });
    assert.equal(done.status, 'fulfilled');
    assert.equal(done.decided_by, 'boss');
    // boss's queue does not leak proj-b requests (admin scope is per-project)
    registerTreeProject(tree(), dir, { project_id: 'proj-b', canonical_root: dir });
    assignProject(tree(), dir, oTok, { user_id: 'worker', project_id: 'proj-b' });
    const req2 = requestTool(tree(), dir, wTok,
      { tool_id: 'org-shell', project_id: 'proj-b' });
    const view = listLocker(tree(), dir, bTok);
    assert.ok(!view.pending_my_review.some((r) => r.request_id === req2.request_id));
    assert.ok(verifyAudit(join(dir, 'state', 'audit.jsonl')).ok);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('new-tool request needs capability+note; fulfills via --with-tool once minted', () => {
  const { dir, tree, oTok, wTok, lTok } = setup();
  try {
    assignProject(tree(), dir, oTok, { user_id: 'worker', project_id: 'proj-a' });
    grantMaster(tree(), dir, oTok, { user_id: 'lead', acknowledge_master: true });
    const t = tree();
    t.users.lead.admin_scope = ['proj-a'];
    saveTree(t, dir);
    // missing note refused
    assert.throws(
      () => requestTool(tree(), dir, wTok,
        { tool_id: null, capability: 'audio', project_id: 'proj-a' }),
      /note describing the tool/,
    );
    const req = requestTool(tree(), dir, wTok,
      { capability: 'audio', project_id: 'proj-a', note: 'tts announcer', comment: 'for status calls' });
    assert.equal(req.kind, 'new-tool-requested');
    // cannot fulfill without a minted tool id
    assert.throws(
      () => decideToolRequest(tree(), dir, lTok, { request_id: req.request_id, fulfill: true }),
      /--with-tool/,
    );
    // mint it (lead has locker-add-org via master? no - master isTop passes
    // the cap check), owner activates, then fulfill with it
    declareLockerTool(tree(), dir, lTok,
      { tool_id: 'tts-announcer', capability: 'audio', org: true, note: 'tts announcer' });
    decideLockerTool(tree(), dir, oTok, { tool_id: 'tts-announcer', approve: true });
    const done = decideToolRequest(tree(), dir, lTok,
      { request_id: req.request_id, fulfill: true, with_tool: 'tts-announcer' });
    assert.equal(done.status, 'fulfilled');
    assert.equal(done.tool_id, 'tts-announcer');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
