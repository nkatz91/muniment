import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { Script } from 'node:vm';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRegistry, saveRegistry, addTask } from '../src/qtr-identity.mjs';
import { emitEvent } from '../src/qtr-events.mjs';
import { startServer, buildStatus } from '../src/qtr-serve.mjs';
import { createTree, saveTree, loadTree, addUser, registerTreeProject, assignProject, unassignProject, authenticate } from '../src/qtr-tree.mjs';
import { setBudget, recordSpend } from '../src/qtr-spend.mjs';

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
    assert.equal(mine.queues.subscription.plan, 'local');
    assert.equal(mine.queues.subscription.active, false);
    assert.equal(mine.queues.roster.users_cap, null);
    assert.equal(mine.queues.roster.projects_cap, null);
    writeFileSync(join(dir, 'state', 'org-grant.json'), JSON.stringify({ max_users: 1, max_projects: 0 }));
    const limited = await get('/api/status', owner);
    assert.equal(limited.queues.roster.over_cap, true);
    assert.equal(limited.queues.roster.over_project_cap, true);
    assert.doesNotMatch(JSON.stringify(limited.operator.alerts), /seat cap|project limit/i);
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

test('intake over the dashboard: owner only, read-only, and refused when sources change', async () => {
  const dir = project();
  const loose = mkdtempSync(join(tmpdir(), 'qtr-serve-intake-'));
  const enrolled = mkdtempSync(join(tmpdir(), 'qtr-serve-intake-'));
  let server;
  // Never reach a model configured on this machine.
  const prev = process.env.QUITTARY_PLAN_MODEL;
  delete process.env.QUITTARY_PLAN_MODEL;
  try {
    const { createTree, saveTree, loadTree, addUser, registerTreeProject } = await import('../src/qtr-tree.mjs');
    const tree = createTree({ adminId: 'owner-fake', adminPassword: 'pw-owner' });
    addUser(tree, { user_id: 'admin-fake', password: 'pw-admin', clearance: 'admin' });
    saveTree(tree, dir);
    writeFileSync(join(enrolled, 'README.md'), 'Goal: count labels.\n');
    writeFileSync(join(loose, 'README.md'), 'Goal: print labels.\n');
    registerTreeProject(loadTree(dir), dir, { project_id: 'labels', canonical_root: enrolled });
    server = await startServer(dir, { port: 0 });
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = async (p, b, tok) => {
      const res = await fetch(`${base}${p}`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-qtr-session': tok || '' }, body: JSON.stringify(b),
      });
      return { ...(await res.json()), cache: res.headers.get('cache-control') };
    };
    const login = async (user_id, password) => (await post('/api/auth', { user_id, password })).token;
    const owner = await login('owner-fake', 'pw-owner');
    const admin = await login('admin-fake', 'pw-admin');
    assert.match((await (await fetch(base + '/api/admin/intake', { headers: { 'x-qtr-session': owner } })).json()).error, /POST required/);
    const intake = (b, tok = owner) => post('/api/admin/intake', b, tok);
    const snapshot = () => [readFileSync(join(dir, 'state', 'tree.json'), 'utf8'),
      readFileSync(join(dir, 'state', 'audit.jsonl'), 'utf8'),
      readdirSync(enrolled, { recursive: true }).join(), readdirSync(loose, { recursive: true }).join()].join('|');
    const before = snapshot();

    for (const tok of ['', admin]) assert.ok((await intake({ action: 'preview', project_id: 'labels' }, tok)).error);
    assert.match((await intake({ action: 'preview', project_id: 'labels', path: loose })).error, /either/);
    assert.match((await intake({ action: 'preview' })).error, /either/);
    assert.match((await intake({ action: 'preview', project_id: 'labels', backend: 'http://127.0.0.1:1' })).error, /unexpected/);
    assert.match((await intake({ action: 'preview', path: '\\\\server\\share' })).error, /full path/);
    assert.match((await intake({ action: 'preview', path: 'relative/folder' })).error, /full path/);
    assert.match((await intake({ action: 'preview', project_id: 'nope' })).error, /unknown project/);
    assert.match((await intake({ action: 'preview', path: loose, extra: 'x'.repeat(200000) })).error, /too large/);

    const byId = await intake({ action: 'preview', project_id: 'labels' });
    assert.match(byId.message, /count labels/);
    assert.equal(byId.cache, 'no-store');
    assert.equal(byId.local_model, null);
    assert.equal((await intake({ action: 'preview', path: enrolled })).fingerprint, byId.fingerprint);
    const byPath = await intake({ action: 'preview', path: loose });
    assert.match(byPath.message, /print labels/);
    const answer = (fingerprint) => JSON.stringify({
      fingerprint, objective: 'Print labels', status: 'Planned', constraints: [], questions: [], sources: ['README.md'], deliverables: [],
    });
    const review = (extra) => intake({ action: 'review', path: loose, fingerprint: byPath.fingerprint, reply: answer(byPath.fingerprint), ...extra });
    assert.equal((await review()).draft.requires_human_signoff, true);
    assert.match((await review({ fingerprint: 'stale' })).error, /changed/);
    assert.match((await intake({ action: 'ask', path: loose, fingerprint: byPath.fingerprint })).error, /no local model/);
    assert.equal(snapshot(), before, 'intake writes nothing and enrolls nothing');
    writeFileSync(join(loose, 'README.md'), 'Goal: something else.\n');
    assert.match((await review()).error, /changed/);
  } finally {
    if (server) await new Promise((r) => server.close(r));
    for (const d of [dir, loose, enrolled]) rmSync(d, { recursive: true, force: true });
    if (prev !== undefined) process.env.QUITTARY_PLAN_MODEL = prev;
  }
});

test('home shows decisions, reviews and ready human steps to those allowed to read memory', async () => {
  const dir = project();
  const work = mkdtempSync(join(tmpdir(), 'qtr-serve-board-'));
  let server;
  try {
    const { createTree, saveTree, loadTree, addUser, registerTreeProject, authenticate, assignProject } = await import('../src/qtr-tree.mjs');
    const { loadRegistry, transitionTask } = await import('../src/qtr-identity.mjs');
    const { createScopeManifest, ensureProjectKeys, signManifest } = await import('../src/qtr-scope.mjs');
    const tree = createTree({ adminId: 'owner-fake', adminPassword: 'pw-owner' });
    addUser(tree, { user_id: 'viewer-fake', password: 'pw-view', clearance: 'viewer' });
    saveTree(tree, dir);
    const registry = createRegistry({ projectId: 'route', name: 'Route', root: work });
    addTask(registry, { taskId: 'pick-format', name: 'Pick a format', note: 'SECRET-NOTE' });
    const registryPath = join(work, 'state', 'registry.json');
    saveRegistry(registry, registryPath);
    const keys = ensureProjectKeys(work, 'route');
    const human = (id, name, depends_on = []) => ({ id, name, requires: { human_input: true, depends_on } });
    writeFileSync(join(work, 'state', 'scope.json'), JSON.stringify(signManifest(createScopeManifest({
      project_id: 'route',
      deliverables: [
        human('sign-off', 'Owner sign-off'),
        { id: 'build', name: 'Build', requires: { human_input: false } },
        human('ship', 'Ship it', [{ id: 'build', strength: 'hard' }]),
      ],
    }), keys.privatePem, keys.key_id)));
    registerTreeProject(loadTree(dir), dir, { project_id: 'route', canonical_root: work });
    const admin = authenticate(loadTree(dir), dir, { user_id: 'owner-fake', password: 'pw-owner' });
    assignProject(loadTree(dir), dir, admin, { user_id: 'viewer-fake', project_id: 'route' });

    server = await startServer(dir, { port: 0 });
    const base = `http://127.0.0.1:${server.address().port}`;
    const login = async (user_id, password) => (await (await fetch(`${base}/api/auth`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user_id, password }),
    })).json()).token;
    const owner = await login('owner-fake', 'pw-owner');
    const viewer = await login('viewer-fake', 'pw-view');
    const status = async (tok) => (await fetch(`${base}/api/status`, { headers: { 'x-qtr-session': tok } })).text();
    const resume = async () => JSON.parse(await status(owner)).tree.projects.find((p) => p.project_id === 'route').resume;
    const move = (to) => {
      const current = loadRegistry(registryPath);
      transitionTask(current, 'pick-format', to);
      saveRegistry(current, registryPath);
    };

    assert.deepEqual((await resume()).attention, ['Human input: Owner sign-off']);
    assert.ok(Number.isFinite(Date.parse((await resume()).task_at)));
    move('active');
    move('decision');
    const decision = await status(owner);
    assert.doesNotMatch(decision, /SECRET-NOTE|PRIVATE KEY/);
    assert.deepEqual((await resume()).attention, ['Decision needed: Pick a format', 'Human input: Owner sign-off']);
    move('active');
    move('review');
    assert.deepEqual((await resume()).attention, ['Review needed: Pick a format', 'Human input: Owner sign-off']);
    move('completed');
    assert.deepEqual((await resume()).attention, ['Human input: Owner sign-off']);

    const theirs = await status(viewer);
    assert.match(theirs, /"route"/);
    assert.doesNotMatch(theirs, /attention|task_at|Owner sign-off|Pick a format/);

    writeFileSync(join(work, 'state', 'scope.json'), '{broken');
    assert.deepEqual((await resume()).attention, []);
  } finally {
    if (server) await new Promise((r) => server.close(r));
    for (const d of [dir, work]) rmSync(d, { recursive: true, force: true });
  }
});

test('a shared project does not share the owner dashboard with its scoped admin', async (t) => {
  const root = project();
  const tree = createTree({ adminId: 'alice', adminPassword: 'test-alice' });
  addUser(tree, { user_id: 'bob', password: 'test-bob', clearance: 'admin' });
  tree.users.bob.admin_scope = ['shared'];
  addUser(tree, { user_id: 'other', password: 'test-other' });
  tree.users.other.status = 'locked';
  saveTree(tree, root);
  for (const id of ['shared', 'private-other']) {
    const dir = join(root, id);
    mkdirSync(dir);
    registerTreeProject(tree, root, { project_id: id, canonical_root: dir });
  }
  const owner = authenticate(tree, root, { user_id: 'alice', password: 'test-alice' });
  const scoped = authenticate(tree, root, { user_id: 'bob', password: 'test-bob' });
  const server = await startServer(root, { port: 0 });
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); rmSync(root, { recursive: true, force: true }); });
  const get = (token, path = '/api/status') => fetch('http://127.0.0.1:' + server.address().port + path, { headers: { 'x-qtr-session': token } });
  const s = await (await get(scoped)).json();
  assert.deepEqual(s.tree.projects.map((p) => p.project_id), ['shared']);
  assert.deepEqual(s.tree.users.map((u) => u.user_id), ['bob']);
  assert.equal(s.queues.roster, null);
  assert.equal(s.operator.access, null);
  assert.equal(s.operator.locker, null);
  assert.deepEqual(s.tasks, []);
  assert.equal(JSON.stringify(s).includes('private-other'), false);
  assert.equal(s.operator.alerts.some((a) => a.text.includes('other')), false);
  assert.equal((await get(scoped, '/api/project?id=shared')).status, 200);
  assert.equal((await get(scoped, '/api/project?id=private-other')).status, 403);
  const adminPost = async (token, name) => (await fetch('http://127.0.0.1:' + server.address().port + '/api/admin/' + name, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-qtr-session': token }, body: '{}',
  })).json();
  for (const name of ['users', 'discover']) assert.deepEqual(await adminPost(scoped, name), { error: 'owner or master access required' });
  assert.equal((await adminPost(owner, 'users')).projects.length, 2);
  assert.equal((await (await get(owner)).json()).tree.projects.length, 2);
});

test('dashboard reports only successful personal actions, not previews or shared work', async (t) => {
  const root = project(), work = mkdtempSync(join(tmpdir(), 'qtr-personal-')), events = [];
  const tree = createTree({ adminId: 'alice', adminPassword: 'test-alice' });
  registerTreeProject(tree, root, { project_id: 'fixture', canonical_root: work });
  const token = authenticate(tree, root, { user_id: 'alice', password: 'test-alice' });
  const server = await startServer(root, { port: 0, onUsage: (...args) => events.push(args) });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    for (const dir of [root, work]) rmSync(dir, { recursive: true, force: true });
  });
  const post = async (name, body) => (await fetch('http://127.0.0.1:' + server.address().port + '/api/admin/' + name, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-qtr-session': token },
    body: JSON.stringify({ project_id: 'fixture', ...body }),
  })).json();
  assert.ok((await post('continuity', { kind: 'intent', fields: { objective: 'test' } })).ok);
  const save = () => post('continuity', { kind: 'checkpoint', fields: { summary: 'fixture', next: 'review' } });
  assert.ok((await save()).ok);
  const trip = await post('travel', {});
  assert.ok(trip.bundle_text, trip.error);
  const request = { bundle_text: trip.bundle_text, target_dir: join(root, 'restored') };
  const preview = await post('import', { ...request, confirmed: false });
  assert.equal(preview.requires_pinning, true);
  assert.deepEqual(events, [['checkpoint-saved'], ['traveler-created']]);
  const done = await post('import', { ...request, confirmed: true, pin_key_id: trip.key_id, pin_pubkey: trip.signer_pub });
  assert.ok(done.staged, done.error);
  const updated = loadTree(root);
  addUser(updated, { user_id: 'second', password: 'fixture-only' });
  saveTree(updated, root);
  assert.ok((await save()).ok);
  assert.deepEqual(events, [['checkpoint-saved'], ['traveler-created'], ['traveler-restored']]);
});

test('non-top user sees nonempty queue items only for assigned projects, not unassigned or revoked projects', async (t) => {
  const root = project();
  const dirA = mkdtempSync(join(tmpdir(), 'qtr-q-a-'));
  const dirR = mkdtempSync(join(tmpdir(), 'qtr-q-r-'));
  const dirU = mkdtempSync(join(tmpdir(), 'qtr-q-u-'));
  const tree = createTree({ adminId: 'alice', adminPassword: 'test-alice' });
  addUser(tree, { user_id: 'op1', password: 'op1-password', clearance: 'operator' });
  registerTreeProject(tree, root, { project_id: 'assigned-p', canonical_root: dirA });
  registerTreeProject(tree, root, { project_id: 'revoked-p', canonical_root: dirR });
  registerTreeProject(tree, root, { project_id: 'unassigned-p', canonical_root: dirU });
  const ownerTok = authenticate(tree, root, { user_id: 'alice', password: 'test-alice' });
  assignProject(tree, root, ownerTok, { user_id: 'op1', project_id: 'assigned-p' });
  assignProject(tree, root, ownerTok, { user_id: 'op1', project_id: 'revoked-p' });

  for (const pid of ['assigned-p', 'revoked-p', 'unassigned-p']) {
    setBudget(tree, root, ownerTok, { project_id: pid, currency: 'USD', total: 100 });
    recordSpend(tree, root, ownerTok, { project_id: pid, kind: 'currency', amount: 25 });
  }

  const opTok = authenticate(loadTree(root), root, { user_id: 'op1', password: 'op1-password' });
  const server = await startServer(root, { port: 0 });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    for (const dir of [root, dirA, dirR, dirU]) rmSync(dir, { recursive: true, force: true });
  });

  const getStatus = async () => (await fetch(`http://127.0.0.1:${server.address().port}/api/status`, {
    headers: { 'x-qtr-session': opTok },
  })).json();

  const before = await getStatus();
  const beforeSpendIds = (before.queues?.spend || []).map((x) => x.project_id).sort();
  assert.deepEqual(beforeSpendIds, ['assigned-p', 'revoked-p'], 'non-top user sees nonempty spend queue for assigned projects only');

  unassignProject(loadTree(root), root, ownerTok, { user_id: 'op1', project_id: 'revoked-p' });

  const after = await getStatus();
  const afterSpendIds = (after.queues?.spend || []).map((x) => x.project_id).sort();
  assert.deepEqual(afterSpendIds, ['assigned-p'], 'revoked project disappears from queue on next request while assigned project stays');
});
