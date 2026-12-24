import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createTree, saveTree, loadTree, ownerRecovery, enroll2fa, addUser, authenticate } from '../src/qtr-tree.mjs';
import { startServer } from '../src/qtr-serve.mjs';

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'qtr-owner-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tree = createTree({ adminId: 'test-owner', adminPassword: 'old-example' });
  addUser(tree, { user_id: 'viewer', password: 'another-example' });
  saveTree(tree, root);
  return root;
}

test('recovery replaces older codes and rejects expiration, exhaustion and replay', (t) => {
  const root = workspace(t);
  let time = 0;
  const r = ownerRecovery(root, () => time);
  const stale = r.issue();
  const current = r.issue();
  assert.equal(r.redeem(stale, 'new-example'), false);
  time += 300000;
  assert.equal(r.redeem(current, 'new-example'), false);
  const limited = r.issue();
  for (let i = 0; i < 5; i++) assert.equal(r.redeem('wrong', 'new-example'), false);
  assert.equal(r.redeem(limited, 'new-example'), false);
  assert.equal(r.redeem(r.issue(), 'short'), false);
  const token = r.issue();
  assert.equal(r.redeem(token, 'new-example'), 'test-owner');
  assert.equal(r.redeem(token, 'other-example'), false);
  const tree = loadTree(root);
  assert.ok(authenticate(tree, root, { user_id: 'test-owner', password: 'new-example' }));
});

test('local reset needs an interactive grant and same origin; preserves MFA and other users', async (t) => {
  const root = workspace(t);
  const tree = loadTree(root);
  tree.sessions = { a: { user_id: 'test-owner' }, b: { user_id: 'viewer' } };
  enroll2fa(tree, 'test-owner');
  saveTree(tree, root);
  const recovery = ownerRecovery(root);
  const code = recovery.issue();
  for (const enabled of [false, true]) {
    const server = await startServer(root, { port: 0, recovery: enabled ? recovery : null });
    try {
      const base = 'http://127.0.0.1:' + server.address().port;
      const html = await (await fetch(base)).text();
      assert.equal(html.includes('id="forgot" hidden'), !enabled);
      assert.ok(!html.includes(code));
      const reset = (origin) => fetch(base + '/api/owner-recovery', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ code, password: 'new-example' }) });
      assert.equal((await reset('https://example.org')).status, 403);
      assert.equal((await reset(base)).status, enabled ? 200 : 403);
    } finally { await new Promise((resolve) => server.close(resolve)); }
  }
  const updated = loadTree(root);
  assert.deepEqual(updated.users['test-owner'].two_factor, tree.users['test-owner'].two_factor);
  assert.deepEqual(updated.users.viewer, tree.users.viewer);
  assert.deepEqual(Object.keys(updated.sessions), ['b']);
});
