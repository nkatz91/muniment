import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTree, saveTree, loadTree, authenticate, totpNow, addUser } from '../src/qtr-tree.mjs';
import { startServer, soloReportingOwner } from '../src/qtr-serve.mjs';

test('dashboard setup is session-bound, solo approval is opt-in and fresh codes cannot be reused', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'qtr-factors-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const user_id = 'fixture-owner', password = 'mock-account-only';
  const tree = createTree({ adminId: user_id, adminPassword: password });
  saveTree(tree, root);
  const first = authenticate(tree, root, { user_id, password });
  const other = authenticate(tree, root, { user_id, password });
  const server = await startServer(root, { port: 0 });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (name, body, tok = first, site = origin) => fetch(origin + '/api/admin/' + name, {
    method: 'POST', headers: { origin: site, 'content-type': 'application/json', 'x-qtr-session': tok }, body: JSON.stringify(body),
  }).then((r) => r.json());
  const setup = { action: 'begin', password };
  assert.ok((await post('security', setup, first, 'https://example.org')).error);
  assert.ok((await post('security', { ...setup, password: 'incorrect' })).error);
  const pending = await post('security', setup);
  assert.ok(pending.secret && pending.qr.path);
  assert.ok((await post('security', {action:'verify',code:'not-a-code'})).error);
  assert.ok(!loadTree(root).users[user_id].two_factor);
  const code = (offset) => totpNow(pending.secret, Date.now(), offset);
  assert.ok((await post('security', { action: 'verify', code: code(-1) }, other)).error);
  const confirmed = await post('security', { action: 'verify', code: code(-1) });
  assert.equal(confirmed.recovery.length, 8);
  assert.ok((await post('security', setup)).error, 'no silent replacement of an existing factor');
  assert.equal(Object.keys(loadTree(root).sessions).length, 1);
  const declaration = { tool_id: 'test-browser', org: true, capability: 'browser' };
  const decide = { tool_id: declaration.tool_id, approve: true, confirm_self: true };
  assert.equal((await post('locker-declare', declaration)).status, 'pending-approval');
  assert.match((await post('locker-decide', decide)).error, /four-eyes/);
  const mode = { action: 'mode', mode: 'individual', confirm: true, code: code(0) };
  assert.ok((await post('security', mode)).ok);
  const reused = await fetch(origin + '/api/auth', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ user_id, password, second_factor: mode.code }),
  }).then((r) => r.json());
  assert.ok(reused.error && !reused.token, 'a code spent changing policy cannot also sign in');
  assert.ok((await post('locker-decide', { ...decide, action_code: mode.code })).error);
  assert.ok((await post('locker-decide', { ...decide, action_code: confirmed.recovery[0] })).error);
  assert.equal((await post('locker-decide', { ...decide, action_code: code(1) })).status, 'active');
  const next = loadTree(root);
  addUser(next, { user_id: 'second-reviewer', clearance: 'master', password });
  assert.equal(next.locker.approval_mode, 'independent');
  saveTree(next, root);
  await post('locker-declare', { ...declaration, tool_id: 'another-tool' });
  assert.match((await post('locker-decide', { ...decide, tool_id: 'another-tool' })).error, /four-eyes/);
});

test('dashboard events are reported only for the sole human owner', () => {
  const password = 'mock-account-only';
  const tree = createTree({ adminId: 'fixture-owner', adminPassword: password });
  const owner = tree.users['fixture-owner'];
  assert.equal(soloReportingOwner(tree, owner), true);
  addUser(tree, { user_id: 'helper', kind: 'model', password });
  assert.equal(soloReportingOwner(tree, owner), true);
  assert.equal(soloReportingOwner(tree, tree.users.helper), false);
  addUser(tree, { user_id: 'second-person', clearance: 'viewer', password });
  assert.equal(soloReportingOwner(tree, owner), false);
  assert.equal(soloReportingOwner(tree, tree.users['second-person']), false);
  tree.users['second-person'].status = 'removed';
  assert.equal(soloReportingOwner(tree, owner), false);
});
