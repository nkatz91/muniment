import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { Script } from 'node:vm';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRegistry, saveRegistry, addTask } from '../src/qtr-identity.mjs';
import { emitEvent } from '../src/qtr-events.mjs';
import { startServer, buildStatus } from '../src/qtr-serve.mjs';

function project() {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-serve-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  const reg = createRegistry({ projectId: 'quittary', name: 'qtr', root: dir });
  addTask(reg, { taskId: 'task-one', name: 'Task one' });
  saveRegistry(reg, join(dir, 'state', 'registry.json'));
  emitEvent(join(dir, 'state', 'events.jsonl'),
    { source: 'devin', kind: 'completed', task_id: 'task-one' });
  return dir;
}

// A recorded legacy Solo activation, for the plan view.
function subscribe(dir) {
  writeFileSync(join(dir, 'state', 'purchases.json'), JSON.stringify({
    schema: 'qtr-purchases/1.0',
    activations: [{
      serial: 'qtl_0000aaaa-1111bbbb-2222cccc', txn_id: 'txn_test',
      entitlements: { solo: true, seats: 1, projects: 3, subscription_status: 'active' },
      activated_at: new Date().toISOString(),
    }],
  }, null, 2));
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
    assert.match(html, /quittary/);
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
    const { createTree, saveTree, registerTreeProject } = await import('../src/qtr-tree.mjs');
    const t = createTree({ adminId: 'nate', adminPassword: 'pw-1' });
    saveTree(t, dir);
    registerTreeProject(t, dir, {
      project_id: 'quittary', canonical_root: dir,
      required_clearance: 'viewer', locker_tools: [],
    });
    server = await startServer(dir, { port: 0 });
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (p, b, tok) => fetch(`${base}${p}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-qtr-session': tok || '' },
      body: JSON.stringify(b),
    }).then((r) => r.json());
    const bad = await post('/api/auth', { user_id: 'nate', password: 'nope' });
    assert.ok(bad.error);
    const { token } = await post('/api/auth', { user_id: 'nate', password: 'pw-1' });
    assert.ok(token);
    const added = await post('/api/admin/add-user',
      { user_id: 'w1', kind: 'model', password: 'wpw', clearance: 'operator' }, token);
    assert.equal(added.added, 'w1');
    const co = await post('/api/checkout', { project_id: 'quittary' }, token);
    assert.ok(co.checkout_token);
    const noTok = await post('/api/checkout', { project_id: 'quittary' });
    assert.ok(noTok.error);
    // read surface is session-gated: no token -> 401
    const unauth = await fetch(`${base}/api/status`);
    assert.equal(unauth.status, 401);
    const s = await (await fetch(`${base}/api/status`,
      { headers: { 'x-qtr-session': token } })).json();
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
      { headers: { 'x-qtr-session': wtok } })).json();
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

test('dashboard inline scripts are valid JavaScript', async () => {
  const dir = project();
  const server = await startServer(dir, { port: 0 });
  try {
    const html = await (await fetch(`http://127.0.0.1:${server.address().port}/`)).text();
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.equal(scripts.length, 1);
    new Script(scripts[0][1]);
    assert.ok(!/src="http|href="http|url\(["']?http|@import/.test(html));
  } finally {
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dashboard continue flow for a second project: memory, traveler, import, delivery', async () => {
  const dir = project();
  const other = mkdtempSync(join(tmpdir(), 'qtr-serve-b-'));
  const restored = mkdtempSync(join(tmpdir(), 'qtr-serve-dst-'));
  const source = 'export const b = 2;\r\n';
  writeFileSync(join(dir, 'org-only.txt'), 'ORG-FILE\n');
  writeFileSync(join(other, 'main.mjs'), source);
  writeFileSync(join(other, 'notes.txt'), Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n'));
  let server;
  try {
    const { createTree, saveTree, loadTree, addUser, registerTreeProject, authenticate, assignProject, setProjectBrief } =
      await import('../src/qtr-tree.mjs');
    const tree = createTree({ adminId: 'owner-fake', adminPassword: 'pw-owner' });
    addUser(tree, { user_id: 'viewer-fake', password: 'pw-view', clearance: 'viewer' });
    registerTreeProject(tree, dir, { project_id: 'quittary', canonical_root: dir });
    registerTreeProject(tree, dir, { project_id: 'client-b', canonical_root: other });
    registerTreeProject(tree, dir, { project_id: 'secret-atlas', canonical_root: restored });
    saveTree(tree, dir);
    const admin = authenticate(loadTree(dir), dir, { user_id: 'owner-fake', password: 'pw-owner' });
    assignProject(loadTree(dir), dir, admin, { user_id: 'viewer-fake', project_id: 'client-b' });
    setProjectBrief(loadTree(dir), dir, admin, { project_id: 'client-b', deliverables: [{ id: 'ship-it', name: 'Ship it' }] });

    server = await startServer(dir, { port: 0 });
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (p, b, tok) => fetch(`${base}${p}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-qtr-session': tok || '' },
      body: JSON.stringify(b),
    }).then((r) => r.json());
    const get = (p, tok) => fetch(`${base}${p}`, { headers: { 'x-qtr-session': tok || '' } });
    const { token } = await post('/api/auth', { user_id: 'owner-fake', password: 'pw-owner' });
    const { token: viewer } = await post('/api/auth', { user_id: 'viewer-fake', password: 'pw-view' });

    const save = (kind, fields, tok = token) => post('/api/admin/continuity', { project_id: 'client-b', kind, fields }, tok);
    assert.equal((await save('intent', { objective: 'MEMO-OBJECTIVE', constraints: 'MEMO-RULE' })).ok, true);
    assert.equal((await save('checkpoint', { summary: 'MEMO-PROGRESS', next: 'MEMO-NEXT' })).ok, true);
    assert.ok((await save('checkpoint', { summary: 'x', next: 'y' }, viewer)).error);
    assert.ok((await save('checkpoint', { summary: 'x', next: 'y' }, '')).error);
    assert.ok((await post('/api/admin/travel', { project_id: 'client-b' }, viewer)).error);
    assert.ok((await post('/api/admin/travel', { project_id: 'client-b' })).error);
    assert.equal((await get('/api/project?id=client-b')).status, 401);
    const seen = await (await get('/api/project?id=client-b', token)).json();
    assert.equal(seen.continuation.next, 'MEMO-NEXT');
    assert.match(seen.continuation.brief, /MEMO-RULE[^]*ship-it/);
    const limited = await (await get('/api/project?id=client-b', viewer)).text();
    assert.doesNotMatch(limited, /MEMO-|continuation/);

    const status = async (tok) => (await get('/api/status', tok)).text();
    const mine = JSON.parse(await status(token));
    const resume = mine.tree.projects.find((p) => p.project_id === 'client-b').resume;
    assert.equal(resume.next, 'MEMO-NEXT');
    assert.ok(Date.parse(resume.at));
    assert.equal(mine.viewer_id, 'owner-fake');
    assert.equal(mine.can_enroll, true);
    assert.deepEqual(mine.operator.alerts.filter((a) => a.text.includes('over deliverable cap')), []);
    assert.doesNotMatch(JSON.stringify(mine), /MEMO-OBJECTIVE|MEMO-RULE/);
    const theirs = await status(viewer);
    assert.doesNotMatch(theirs, /MEMO-|secret-atlas|"resume"/);
    assert.equal(JSON.parse(theirs).can_enroll, false);

    const again = await post('/api/admin/enroll', { project_id: 'client-b', canonical_root: dir }, token);
    assert.match(again.error, /already enrolled/);
    assert.equal(loadTree(dir).projects['client-b'].canonical_root, other);
    assert.ok(loadTree(dir).projects['client-b'].assigned_users.includes('viewer-fake'));
    assert.match((await post('/api/admin/enroll', { project_id: 'ghost', canonical_root: join(dir, 'nope') }, token)).error, /does not exist/);
    assert.ok(!loadTree(dir).projects.ghost);
    assert.ok((await post('/api/auth', { user_id: 'owner-fake', password: 'wrong' })).error);
    const enroll = (project_id, canonical_root) => post('/api/admin/enroll', { project_id, canonical_root }, token);
    const spelled = process.platform === 'win32' ? dir.toUpperCase() : dir;
    assert.match((await enroll('second-name', spelled)).error, /already enrolled as 'quittary'/);
    const registered = mkdtempSync(join(tmpdir(), 'qtr-serve-reg-'));
    try {
      mkdirSync(join(registered, 'state'));
      saveRegistry(createRegistry({ projectId: 'real-id', name: 'r', root: registered }), join(registered, 'state', 'registry.json'));
      assert.match((await enroll('wrong-id', registered)).error, /registered as 'real-id'/);
      assert.ok(!loadTree(dir).projects['wrong-id'] && !loadTree(dir).projects['second-name']);
    } finally { rmSync(registered, { recursive: true, force: true }); }
    assert.equal(JSON.parse(theirs).queues.subscription, null);
    assert.equal(mine.queues.subscription.plan, 'local');

    assert.ok((await post('/api/deliverable', { project_id: 'client-b', deliverable_id: 'ship-it', done: true }, token)).done);
    assert.match(readFileSync(join(other, 'state', 'CONTINUE.md'), 'utf8'), /\[x\] ship-it/);

    const trip = await post('/api/admin/travel', { project_id: 'client-b' }, token);
    assert.ok(trip.bundle_text, trip.error);
    const bundle = JSON.parse(trip.bundle_text);
    assert.equal(bundle.project_id, 'client-b');
    assert.deepEqual(Object.keys(bundle.sections.contents).sort(), ['AGENTS.md', 'main.mjs', 'notes.txt']);
    assert.ok(!existsSync(join(dir, 'state', 'exports')));

    const target = join(restored, 'fresh');
    const staged = await post('/api/admin/import', { bundle_text: trip.bundle_text, confirmed: false, target_dir: target }, token);
    assert.equal(staged.requires_pinning, true);
    assert.equal(staged.signer_key_id, trip.key_id);
    const done = await post('/api/admin/import', {
      bundle_text: trip.bundle_text, confirmed: true, target_dir: target,
      pin_key_id: trip.key_id, pin_pubkey: trip.signer_pub, project_id: 'client-b',
    }, token);
    assert.equal(done.staged, true, done.error);
    assert.equal(done.recovery.next_action, 'MEMO-NEXT');
    assert.match(done.brief, /MEMO-OBJECTIVE/);
    assert.equal(readFileSync(join(target, 'main.mjs'), 'utf8'), source);

    assert.match((await post('/api/admin/ship', { licensee: 'acme', include_content: true }, token)).error, /project_id/);
    assert.ok((await post('/api/admin/ship', { project_id: 'nope', licensee: 'acme' }, token)).error);
    const ship = await post('/api/admin/ship', { project_id: 'client-b', licensee: 'acme', include_content: true }, token);
    assert.ok(ship.files, ship.error);
    assert.deepEqual([ship.marked, ship.marked_files, ship.unmarked_files], [true, 1, 1]);
    const delivered = readFileSync(join(dir, 'state', 'exports', ship.files[0]), 'utf8');
    const shipment = JSON.parse(delivered);
    assert.equal(shipment.project_id, 'client-b');
    assert.equal(shipment.sections.continuity, undefined);
    assert.deepEqual(Object.keys(shipment.sections.contents).sort(), ['main.mjs', 'notes.txt']);
    for (const entry of Object.values(shipment.sections.contents)) {
      assert.doesNotMatch(Buffer.from(entry.b64, 'base64').toString(), /MEMO-|ORG-FILE/);
    }
    assert.doesNotMatch(delivered, /MEMO-/);
  } finally {
    if (server) await new Promise((r) => server.close(r));
    for (const d of [dir, other, restored]) rmSync(d, { recursive: true, force: true });
  }
});

test('local checkout needs no purchase; protected projects want a fresh code; plan actions are owner-only', async () => {
  const dir = project();
  let server;
  try {
    const { createTree, saveTree, loadTree, addUser, registerTreeProject, enroll2fa, authenticate, assignProject } = await import('../src/qtr-tree.mjs');
    const tree = createTree({ adminId: 'owner-fake', adminPassword: 'pw-owner' });
    addUser(tree, { user_id: 'guard-fake', password: 'pw-guard', clearance: 'operator' });
    addUser(tree, { user_id: 'viewer-fake', password: 'pw-view', clearance: 'viewer' });
    saveTree(tree, dir);
    registerTreeProject(loadTree(dir), dir, { project_id: 'quittary', canonical_root: dir, require_2fa: true });
    const admin = authenticate(loadTree(dir), dir, { user_id: 'owner-fake', password: 'pw-owner' });
    assignProject(loadTree(dir), dir, admin, { user_id: 'guard-fake', project_id: 'quittary' });
    const enrolled = loadTree(dir);
    const { recovery } = enroll2fa(enrolled, 'guard-fake');
    saveTree(enrolled, dir);

    server = await startServer(dir, { port: 0 });
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (p, b, tok) => fetch(`${base}${p}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-qtr-session': tok || '' },
      body: JSON.stringify(b),
    }).then((r) => r.json());
    const get = async (p, tok) => (await fetch(`${base}${p}`, { headers: { 'x-qtr-session': tok } })).json();
    const { token } = await post('/api/auth', { user_id: 'guard-fake', password: 'pw-guard', second_factor: recovery[0] });
    assert.ok(token);
    assert.equal((await get('/api/project?id=quittary', token)).project.require_2fa, true);
    assert.match((await post('/api/checkout', { project_id: 'quittary' }, token)).error, /second factor/);
    assert.match((await post('/api/checkout', { project_id: 'quittary', second_factor: recovery[0] }, token)).error, /second factor/);
    assert.ok((await post('/api/checkout', { project_id: 'quittary', second_factor: recovery[1] }, token)).checkout_token);

    const { token: viewer } = await post('/api/auth', { user_id: 'viewer-fake', password: 'pw-view' });
    const { token: owner } = await post('/api/auth', { user_id: 'owner-fake', password: 'pw-owner' });
    for (const tok of [viewer, token, '']) {
      assert.ok((await post('/api/admin/reverify', {}, tok)).error);
      assert.ok((await post('/api/admin/activate', { serial: 'qtl_0000aaaa-1111bbbb-2222cccc' }, tok)).error);
    }
    assert.match((await post('/api/admin/activate', { serial: 'nope', registry: 'http://127.0.0.1:1' }, owner)).error, /serial must look like/);

    subscribe(dir);
    const mine = await get('/api/status', owner);
    assert.equal(mine.queues.subscription.serial, 'qtl_…cccc');
    assert.equal(mine.tree.projects[0].require_2fa, true);
    assert.doesNotMatch(JSON.stringify(mine), /0000aaaa/);
    assert.equal((await get('/api/status', viewer)).queues.subscription, null);
  } finally {
    if (server) await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('example, names, enrollment objective and the operator instruction', async () => {
  const dir = project();
  const extra = mkdtempSync(join(tmpdir(), 'qtr-serve-new-'));
  const restored = mkdtempSync(join(tmpdir(), 'qtr-serve-ex-'));
  let server;
  try {
    const { createTree, saveTree, loadTree, addUser, registerTreeProject, authenticate, assignProject, roster } =
      await import('../src/qtr-tree.mjs');
    const tree = createTree({ adminId: 'owner-fake', adminPassword: 'pw-owner' });
    addUser(tree, { user_id: 'op-on', password: 'pw-on', clearance: 'operator' });
    addUser(tree, { user_id: 'op-off', password: 'pw-off', clearance: 'operator' });
    addUser(tree, { user_id: 'view-on', password: 'pw-view', clearance: 'viewer' });
    saveTree(tree, dir);
    server = await startServer(dir, { port: 0 });
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (p, b, tok) => fetch(`${base}${p}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-qtr-session': tok || '' },
      body: JSON.stringify(b),
    }).then((r) => r.json());
    const get = async (p, tok) => (await fetch(`${base}${p}`, { headers: { 'x-qtr-session': tok } })).json();
    const login = async (user_id, password) => (await post('/api/auth', { user_id, password })).token;
    const owner = await login('owner-fake', 'pw-owner');
    const operator = await login('op-on', 'pw-on');
    const outsider = await login('op-off', 'pw-off');
    const viewer = await login('view-on', 'pw-view');

    for (const tok of [operator, viewer, '']) assert.ok((await post('/api/admin/example', {}, tok)).error);
    assert.ok(!existsSync(join(dir, 'state', 'examples')));
    const { project_id } = await post('/api/admin/example', {}, owner);
    assert.match(project_id, /^print-queue-/);
    assert.equal((await post('/api/admin/example', {}, owner)).project_id, project_id);
    assert.equal(Object.keys(loadTree(dir).projects).length, 1);
    assert.equal(roster(loadTree(dir), dir).projects_active, 0);
    const root = loadTree(dir).projects[project_id].canonical_root;
    assert.ok(root.startsWith(join(dir, 'state', 'examples')));
    assert.equal(spawnSync(process.execPath, ['--test', 'prints.test.mjs'], { cwd: root }).status, 0);
    const view = await get(`/api/project?id=${project_id}`, owner);
    assert.equal(view.project.name, 'Print queue');
    assert.equal(view.project.example, true);
    assert.equal(view.continuation.history.length, 2);
    assert.equal(view.continuation.history[1].supersedes, 1);
    assert.match(view.continuation.next, /retry test/);
    assert.ok(Date.parse(view.verify.checked_at));
    const trip = await post('/api/admin/travel', { project_id }, owner);
    const target = join(restored, 'copy');
    const done = await post('/api/admin/import', {
      bundle_text: trip.bundle_text, confirmed: true, target_dir: target,
      pin_key_id: trip.key_id, pin_pubkey: trip.signer_pub, project_id,
    }, owner);
    assert.equal(done.staged, true, done.error);
    assert.match(done.brief, /Print queue[^]*printer and ticket ID/);
    assert.equal((await post('/api/admin/example', { action: 'hide' }, owner)).ok, true);
    assert.equal(loadTree(dir).projects[project_id].lifecycle, 'archived');
    assert.ok(existsSync(join(root, 'prints.mjs')));
    assert.equal((await post('/api/admin/example', {}, owner)).project_id, project_id);
    assert.equal(loadTree(dir).projects[project_id].lifecycle, 'active');

    const added = await post('/api/admin/enroll', {
      project_id: 'fresh-one', canonical_root: extra, name: 'Fresh <One>', objective: 'Ship the first version',
    }, owner);
    assert.equal(added.project_id, 'fresh-one', added.error);
    assert.equal((await get('/api/project?id=fresh-one', owner)).continuation.objective, 'Ship the first version');
    const { saveIntent } = await import('../src/qtr-continuity.mjs');
    saveIntent(restored, 'came-back', { objective: 'Original objective' });
    const kept = await post('/api/admin/enroll', { project_id: 'came-back', canonical_root: restored, objective: 'Replace it' }, owner);
    assert.equal(kept.project_id, 'came-back', kept.error);
    assert.equal((await get('/api/project?id=came-back', owner)).continuation.objective, 'Original objective');
    assert.ok((await post('/api/admin/project-name', { project_id: 'fresh-one', name: 'x' }, operator)).error);
    assert.ok((await post('/api/admin/project-name', { project_id: 'fresh-one', name: 'x'.repeat(101) }, owner)).error);
    assert.equal((await post('/api/admin/project-name', { project_id, name: '  Label queue ' }, owner)).ok, true);
    assert.equal(loadTree(dir).projects[project_id].name, 'Label queue');
    assert.equal(JSON.parse(readFileSync(join(root, 'state', 'registry.json'), 'utf8')).project.name, 'Label queue');

    const admin = authenticate(loadTree(dir), dir, { user_id: 'owner-fake', password: 'pw-owner' });
    for (const user_id of ['op-on', 'view-on']) assignProject(loadTree(dir), dir, admin, { user_id, project_id });
    const share = (text, tok = owner) => post('/api/admin/operator-brief', { project_id, text }, tok);
    assert.ok((await share('x', operator)).error);
    assert.ok((await share('y'.repeat(2001))).error);
    assert.ok((await share('AKIA' + 'ABCDEFGHIJKLMNOP')).error);
    assert.equal((await share('SHARED-INSTRUCTION print the blue batch')).ok, true);
    const seen = await get(`/api/project?id=${project_id}`, operator);
    assert.match(seen.project.operator_brief.text, /SHARED-INSTRUCTION/);
    assert.equal(seen.continuation, undefined);
    assert.equal(seen.project.last_checkpoint, null);
    assert.doesNotMatch(JSON.stringify(seen), /Use printer and ticket ID|history/);
    assert.equal((await get(`/api/project?id=${project_id}`, viewer)).project.operator_brief, undefined);
    assert.match((await get(`/api/project?id=${project_id}`, outsider)).error, /not assigned/);
    for (const tok of [operator, viewer, owner]) {
      assert.doesNotMatch(JSON.stringify(await get('/api/status', tok)), /SHARED-INSTRUCTION/);
    }
    const again = await post('/api/admin/travel', { project_id }, owner);
    const shipped = await post('/api/admin/export', { project_id, include_content: true }, owner);
    assert.ok(!again.bundle_text.includes('SHARED-INSTRUCTION'));
    assert.ok(!readFileSync(join(dir, 'state', 'exports', shipped.bundle), 'utf8').includes('SHARED-INSTRUCTION'));
    assert.equal((await share('   ')).ok, true);
    assert.equal((await get(`/api/project?id=${project_id}`, operator)).project.operator_brief, null);
  } finally {
    if (server) await new Promise((r) => server.close(r));
    for (const d of [dir, extra, restored]) rmSync(d, { recursive: true, force: true });
  }
});
