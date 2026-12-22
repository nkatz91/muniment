import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRegistry, saveRegistry, addTask } from '../src/giant-identity.mjs';
import { emitEvent } from '../src/giant-events.mjs';
import { startServer, buildStatus } from '../src/giant-serve.mjs';

function project() {
  const dir = mkdtempSync(join(tmpdir(), 'giant-serve-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  const reg = createRegistry({ projectId: 'iron-giant', name: 'IG', root: dir });
  addTask(reg, { taskId: 'task-one', name: 'Task one' });
  saveRegistry(reg, join(dir, 'state', 'registry.json'));
  emitEvent(join(dir, 'state', 'events.jsonl'),
    { source: 'devin', kind: 'completed', task_id: 'task-one' });
  return dir;
}

test('buildStatus aggregates registry, events, threads, audit', () => {
  const dir = project();
  try {
    const s = buildStatus(dir);
    assert.equal(s.tasks.length, 1);
    assert.equal(s.tasks[0].status, 'pending');
    assert.ok(s.lines.length >= 1);
    assert.equal(s.audit_ok, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('server serves dashboard + api on localhost only', async () => {
  const dir = project();
  let server;
  try {
    server = await startServer(dir, { port: 0 });
    const port = server.address().port;
    const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    assert.match(html, /IRON GIANT/);
    // no tree -> setup mode, not a crash and not data
    const s = await (await fetch(`http://127.0.0.1:${port}/api/status`)).json();
    assert.equal(s.needs_setup, true);
    const nf = await fetch(`http://127.0.0.1:${port}/nope`);
    assert.equal(nf.status, 404);
  } finally {
    if (server) await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('admin endpoints: auth, add-user, assign, checkout round trip', async () => {
  const dir = project();
  let server;
  try {
    const { createTree, saveTree, registerTreeProject } = await import('../src/giant-tree.mjs');
    const t = createTree({ adminId: 'nate', adminPassword: 'pw-1' });
    saveTree(t, dir);
    registerTreeProject(t, dir, {
      project_id: 'iron-giant', canonical_root: dir,
      required_clearance: 'viewer', locker_tools: [],
    });
    server = await startServer(dir, { port: 0 });
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (p, b, tok) => fetch(`${base}${p}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-ig-session': tok || '' },
      body: JSON.stringify(b),
    }).then((r) => r.json());
    const bad = await post('/api/auth', { user_id: 'nate', password: 'nope' });
    assert.ok(bad.error);
    const { token } = await post('/api/auth', { user_id: 'nate', password: 'pw-1' });
    assert.ok(token);
    const added = await post('/api/admin/add-user',
      { user_id: 'w1', kind: 'model', password: 'wpw', clearance: 'operator' }, token);
    assert.equal(added.added, 'w1');
    const co = await post('/api/checkout', { project_id: 'iron-giant' }, token);
    assert.ok(co.checkout_token);
    const noTok = await post('/api/checkout', { project_id: 'iron-giant' });
    assert.ok(noTok.error);
    // read surface is session-gated: no token -> 401
    const unauth = await fetch(`${base}/api/status`);
    assert.equal(unauth.status, 401);
    const s = await (await fetch(`${base}/api/status`,
      { headers: { 'x-ig-session': token } })).json();
    assert.equal(s.tree.projects[0].state, 'checked-out');
    assert.equal(s.tree.users.length, 2);
    assert.equal(s.viewer_clearance, 'owner');
    // queues surface: owner sees roster + the (empty) governed queues
    assert.ok(s.queues);
    assert.equal(s.queues.roster.users_active, 1);
    assert.equal(s.queues.roster.by_kind.model, 1);
    assert.ok(Array.isArray(s.queues.moderation_pending));
    assert.ok(Array.isArray(s.queues.tool_requests));
    assert.ok(Array.isArray(s.queues.scope_pending));
    assert.ok(Array.isArray(s.queues.material_grants));
    // roster is admin information: a plain operator's queues hide it
    const { token: wtok } = await post('/api/auth', { user_id: 'w1', password: 'wpw' });
    const sv = await (await fetch(`${base}/api/status`,
      { headers: { 'x-ig-session': wtok } })).json();
    assert.equal(sv.viewer_clearance, 'operator');
    assert.equal(sv.queues.roster, null);
  } finally {
    if (server) await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dashboard html contains no external asset references', () => {
  const dir = project();
  let server;
  return startServer(dir, { port: 0 }).then(async (s) => {
    server = s;
    const html = await (await fetch(`http://127.0.0.1:${s.address().port}/`)).text();
    assert.ok(!/src="http|href="http|cdn\.|googleapis|unpkg|jsdelivr/.test(html));
  }).finally(async () => {
    if (server) await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  });
});
