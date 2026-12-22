import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createTree, saveTree, loadTree, addUser, authenticate,
  registerTreeProject, assignProject, checkout, checkin,
} from '../src/giant-tree.mjs';
import { exportBundle, importBundle, writeBundle, pinSignerKey } from '../src/giant-bundle.mjs';
import { createRegistry, saveRegistry, addTask } from '../src/giant-identity.mjs';
import { declareTool } from '../src/giant-locker.mjs';
import { emitEvent } from '../src/giant-events.mjs';
import { writeFileSync } from 'node:fs';

const APW = 'admin-' + 'pw-123';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'giant-anon-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  mkdirSync(join(dir, 'docs'), { recursive: true });
  const tree = createTree({ adminId: 'nate', adminPassword: APW });
  addUser(tree, { user_id: 'alice-human', kind: 'human', password: 'a-pw', clearance: 'operator' });
  addUser(tree, { user_id: 'model-devin', kind: 'model', password: 'm-pw', clearance: 'operator' });
  registerTreeProject(tree, dir, {
    project_id: 'proj-a', canonical_root: dir, required_clearance: 'operator',
    locker_tools: [
      declareTool({ tool_id: 'shell', capability: 'shell', required: true }),
      declareTool({ tool_id: 'fancy-pay', capability: 'payment', required: false }),
    ],
  });
  saveTree(tree, dir);
  const reg = createRegistry({ projectId: 'proj-a', name: 'Proj A', root: dir });
  addTask(reg, { taskId: 'task-1', name: 'ship' });
  saveRegistry(reg, join(dir, 'state', 'registry.json'));
  const oTok = authenticate(loadTree(dir), dir, { user_id: 'nate', password: APW });
  assignProject(loadTree(dir), dir, oTok, { user_id: 'alice-human', project_id: 'proj-a' });
  // human does auditable work (denied + granted checkout)
  const aTok = authenticate(loadTree(dir), dir, { user_id: 'alice-human', password: 'a-pw' });
  const coA = checkout(loadTree(dir), dir, aTok, 'proj-a');
  checkin(loadTree(dir), dir, coA.checkout_token); // single-holder: release before the agent checks out
  const mTok = authenticate(loadTree(dir), dir, { user_id: 'model-devin', password: 'm-pw' });
  assignProject(loadTree(dir), dir, oTok, { user_id: 'model-devin', project_id: 'proj-a' });
  checkout(loadTree(dir), dir, mTok, 'proj-a');
  emitEvent(join(dir, 'state', 'events.jsonl'), { source: 'devin', kind: 'assigned', task_id: 'task-1' });
  return dir;
}

test('export anonymizes human actors, keeps agents, re-chains audit', () => {
  const dir = setup();
  try {
    const { bundle, text } = exportBundle(dir, {});
    const audit = bundle.sections.audit;
    assert.ok(audit.length > 0);
    // no human user ids anywhere in the bundle text
    assert.ok(!text.includes('alice-human'));
    assert.ok(!text.includes('nate'));
    // model agent ships verbatim
    assert.ok(text.includes('model-devin'));
    // masked entries carry orig_hash and re-chain consistently
    for (let i = 0; i < audit.length; i++) {
      const e = audit[i];
      assert.ok(e.orig_hash, `entry ${i} missing orig_hash`);
      assert.ok(!e.sig && !e.signer, 'masked entry must not carry original sig');
      if (i === 0) assert.equal(e.prev_hash, '0'.repeat(64));
      else assert.equal(e.prev_hash, audit[i - 1].hash);
      if (e.actor === 'alice-human') assert.fail('unmasked human actor');
    }
    // acl: users -> count, tools -> required caps only
    assert.equal(bundle.sections.acl.assigned_count, 2);
    assert.equal(bundle.sections.acl.assigned_users, undefined);
    assert.deepEqual(bundle.sections.acl.locker_tools.required_capabilities, ['shell']);
    assert.equal(bundle.sections.acl.locker_tools.optional_count, 1);
    // masked chain verifies as a self-consistent chain on import
    const dest = mkdtempSync(join(tmpdir(), 'giant-anon-dest-'));
    try {
      const bundlePath = join(dir, 'out.igb.json');
      writeFileSync(bundlePath, text);
      pinSignerKey(join(dest, 'state', 'trusted-keys.json'), {
        key_id: bundle.signer.key_id, public_pem: bundle.signer.public_pem,
        project_id: 'proj-a',
      });
      const res = importBundle(bundlePath, dest, { confirmed: true });
      assert.equal(res.staged, true);
      assert.equal(res.audit_chain_ok, true);
    } finally { rmSync(dest, { recursive: true, force: true }); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
