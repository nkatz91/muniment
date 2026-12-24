import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, realpathSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRegistry, saveRegistry } from '../src/qtr-identity.mjs';
import { saveIntent, checkpoint } from '../src/qtr-continuity.mjs';
import { createTree, saveTree, loadTree, registerTreeProject, authenticate, addUser, totpNow } from '../src/qtr-tree.mjs';
import { startServer } from '../src/qtr-serve.mjs';
import { mcpBroker } from '../src/qtr-mcp-broker.mjs';
import { localRoot, workspaceKey, pairingCode } from '../src/qtr-mcp-pair.mjs';
import { continuityPanel } from '../src/qtr-dash-continuity.mjs';

const CLI = join(dirname(dirname(fileURLToPath(import.meta.url))), 'qtr.mjs');

function fixture(t) {
  const temp = (name) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), name)));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  };
  const root = temp('qtr-mcpdash-'), base = temp('qtr-mcpwork-');
  const tree = createTree({ adminId: 'nate', adminPassword: 'test-nate' });
  addUser(tree, { user_id: 'plain', password: 'test-plain', clearance: 'operator' });
  saveTree(tree, root);
  saveRegistry(createRegistry({ projectId: 'hub', name: 'hub', root }), join(root, 'state', 'registry.json'));
  const folders = {};
  for (const id of ['alpha', 'beta']) {
    const dir = join(base, id);
    mkdirSync(dir);
    saveRegistry(createRegistry({ projectId: id, name: id, root: dir }), join(dir, 'state', 'registry.json'));
    saveIntent(dir, id, { objective: `${id.toUpperCase()}-ONLY` });
    registerTreeProject(tree, root, { project_id: id, canonical_root: dir });
    folders[id] = dir;
  }
  const empty = join(base, 'empty');
  mkdirSync(empty);
  registerTreeProject(tree, root, { project_id: 'empty', canonical_root: empty });
  return {
    root, empty, a: folders.alpha, b: folders.beta,
    owner: authenticate(tree, root, { user_id: 'nate', password: 'test-nate' }),
    operator: authenticate(tree, root, { user_id: 'plain', password: 'test-plain' }),
  };
}

// An editor on the other end of stdio: it answers roots/list with `roots`.
async function editor(t, port, capabilities = { roots: { listChanged: true } }) {
  const child = spawn(process.execPath, [CLI, 'mcp', '--dashboard', String(port)], {
    env: { ...process.env, DO_NOT_TRACK: '1' }, stdio: ['pipe', 'pipe', 'inherit'],
  });
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const next = async () => JSON.parse((await lines.next()).value);
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities, clientInfo: { name: 't', version: '1' } } });
  await next();
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/list' });
  const listed = (await next()).result.tools.map((tool) => tool.name);
  let id = 2;
  const call = async (name, roots, args = {}, href = (folder) => pathToFileURL(folder).href) => {
    send({ id: ++id, method: 'tools/call', params: { name, arguments: args } });
    const asked = await next();
    assert.equal(asked.method, 'roots/list');
    send({ id: asked.id, result: { roots: roots.map((folder) => ({ uri: href(folder) })) } });
    const reply = await next();
    assert.equal(reply.id, id);
    return reply.result;
  };
  return { listed, call, child, send, next };
}

async function dashboard(t, root, owner) {
  const server = await startServer(root, { port: 0 });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port, base = `http://127.0.0.1:${port}`;
  const manage = (token, action, pid, code) => fetch(`${base}/api/admin/mcp`, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json', 'x-qtr-session': token },
    body: JSON.stringify({ action, project_id: pid, code }),
  }).then((r) => r.json());
  const get = (path) => fetch(base + path, { headers: { 'x-qtr-session': owner } }).then((r) => r.json());
  return { port, base, manage, get };
}
const codeIn = (reply) => reply.content[0].text.match(/[a-f0-9]{24}/)[0];
const href = (folder) => pathToFileURL(folder).href;

test('dashboard interrupt carries the same drift advisory without exposing older text', { timeout: 20000 }, async (t) => {
  const { root, a, owner } = fixture(t);
  saveIntent(a, 'alpha', { objective: 'Inventory', constraints: 'No billing' });
  checkpoint(a, 'alpha', { summary: 'Enabled billing portal PRIVATE-PAST', next: 'Add headings' });
  const action = 'Sort inventory by date';
  checkpoint(a, 'alpha', { summary: 'Added headings', next: action });
  const { port, manage } = await dashboard(t, root, owner);
  const { call } = await editor(t, port);
  const code = codeIn(await call('quittary_discover', [a]));
  assert.ok((await manage(owner, 'approve', 'alpha', code)).ok);
  const evaluation = JSON.parse((await call('quittary_evaluate_project', [a])).content[0].text);
  const advice = JSON.parse((await call('quittary_interrupt', [a], { revision: evaluation.revision, action })).content[0].text);
  assert.deepEqual(advice.reasons, ['suspected-objective-drift']);
  assert.deepEqual([advice.status, advice.scope, advice.advisory, advice.authorized], ['pause', 'project-context', true, false]);
  assert.deepEqual(advice.drift, [{ rule: 'no-billing-paid-services', checkpoint: 1 }]);
  assert.doesNotMatch(JSON.stringify([evaluation, advice]), /PRIVATE-PAST/);
});

test('each call follows the editor root and the owner approval', { timeout: 20000 }, async (t) => {
  const { root, a, b, owner, operator } = fixture(t);
  const { port, base, manage } = await dashboard(t, root, owner);
  const { call, listed, child } = await editor(t, port);
  assert.deepEqual(listed, ['quittary_resume', 'quittary_decisions', 'quittary_evaluate_project', 'quittary_interrupt', 'quittary_discover']);

  const first = await call('quittary_discover', [a]);
  assert.equal(first.isError, true);
  const code = codeIn(first);
  assert.deepEqual(await manage(owner, 'pending', 'alpha'), { ok: true, codes: [code] });
  assert.deepEqual(await manage(owner, 'pending', 'beta'), { ok: true, codes: [] });
  assert.ok((await manage(operator, 'pending', 'alpha')).error);
  assert.ok((await manage(operator, 'approve', 'alpha', code)).error);
  assert.ok((await manage(owner, 'approve', 'beta', code)).error);
  assert.ok((await manage(owner, 'approve', 'alpha', code)).ok);
  assert.deepEqual(await manage(owner, 'pending', 'alpha'), { ok: true, codes: [] });
  assert.deepEqual(JSON.parse((await call('quittary_discover', [a])).content[0].text),
    { status: 'registered', saved_context: true, pending_restore: false, scanned: false });
  assert.match((await call('quittary_resume', [a])).content[0].text, /ALPHA-ONLY/);
  if (process.platform === 'win32') {
    const lower = (folder) => href(folder).replace(/^file:\/\/\/([A-Z]):/, (_, d) => `file:///${d.toLowerCase()}%3A`);
    assert.match((await call('quittary_resume', [a], {}, lower)).content[0].text, /ALPHA-ONLY/);
  }
  for (const [roots, map] of [[[b]], [[]], [[a, b]], [['https://invalid.example'], (url) => url]]) {
    const v = await call('quittary_resume', roots, {}, map);
    assert.equal(v.isError, true);
    assert.doesNotMatch(JSON.stringify(v), /ALPHA-ONLY|BETA-ONLY|alpha|beta/);
  }
  const evaluation = JSON.parse((await call('quittary_evaluate_project', [a])).content[0].text);
  const advice = await call('quittary_interrupt', [a], { revision: evaluation.revision, action: 'other' });
  assert.equal(JSON.parse(advice.content[0].text).authorized, false);
  assert.ok((await manage(owner, 'revoke', 'alpha')).ok);
  assert.equal((await call('quittary_resume', [a])).isError, true);

  // Browser and MCP routes do not accept each other's callers.
  const post = (path, headers, body = '{}') => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
  assert.equal((await post('/api/admin/mcp', { 'x-qtr-session': owner })).status, 403);
  assert.equal((await post('/api/mcp/read', { origin: base, 'x-qtr-mcp': '1' })).status, 403);
  assert.equal((await post('/api/mcp/read', {})).status, 403);
  // A malformed read is refused without asking the owner to approve anything.
  assert.deepEqual(await (await post('/api/mcp/read', { 'x-qtr-mcp': '1' })).json(),
    { isError: true, content: [{ type: 'text', text: 'Read unavailable. Check the workspace and owner approval.' }] });
  child.stdin.end();
  await once(child, 'exit');
});

test('clients without Roots are refused and stale workspace checks are dropped', { timeout: 20000 }, async (t) => {
  const { root, a, owner } = fixture(t);
  const { port } = await dashboard(t, root, owner);
  const plain = await editor(t, port, {});
  plain.send({ id: 3, method: 'tools/call', params: { name: 'quittary_resume' } });
  assert.equal((await plain.next()).result.isError, true);
  plain.send({ id: 4, method: 'tools/call', params: { name: 'quittary_resume',
    _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } } });
  assert.equal((await plain.next()).result.isError, true);

  const e = await editor(t, port);
  e.send({ id: 10, method: 'tools/call', params: { name: 'quittary_resume' } });
  const stale = await e.next();
  e.send({ method: 'notifications/roots/list_changed' });
  assert.equal((await e.next()).result.isError, true);
  e.send({ id: stale.id, result: { roots: [{ uri: href(a) }] } });
  e.send({ id: 11, method: 'tools/call', params: { name: 'quittary_resume' } });
  const cancel = await e.next();
  assert.equal(cancel.method, 'roots/list');
  e.send({ method: 'notifications/cancelled', params: { requestId: 11 } });
  e.send({ id: cancel.id, result: { roots: [] } });
  e.send({ id: 12, method: 'ping' });
  assert.equal((await e.next()).id, 12);
});

test('a change or cancellation during the dashboard read discards its answer', { timeout: 20000 }, async (t) => {
  const { a } = fixture(t);
  const held = createServer();
  await new Promise((resolve) => held.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    held.closeAllConnections();
    held.close();
  });
  const e = await editor(t, held.address().port);
  const start = async (id) => {
    e.send({ id, method: 'tools/call', params: { name: 'quittary_resume' } });
    const asked = await e.next();
    const arrived = once(held, 'request');
    e.send({ id: asked.id, result: { roots: [{ uri: href(a) }] } });
    const [, res] = await arrived;
    return () => res.end(JSON.stringify({ isError: false, content: [{ type: 'text', text: 'HELD-SENTINEL' }] }));
  };

  const answerChanged = await start(20);
  e.send({ method: 'notifications/roots/list_changed' });
  const refused = await e.next();
  assert.equal(refused.id, 20);
  assert.equal(refused.result.isError, true);
  assert.doesNotMatch(JSON.stringify(refused), /HELD-SENTINEL/);
  answerChanged();
  e.send({ id: 21, method: 'ping' });
  assert.equal((await e.next()).id, 21);

  const answerCancelled = await start(22);
  e.send({ method: 'notifications/cancelled', params: { requestId: 22 } });
  e.send({ id: 23, method: 'ping' });
  assert.equal((await e.next()).id, 23);
  answerCancelled();
  e.send({ id: 24, method: 'ping' });
  assert.equal((await e.next()).id, 24);
});

test('an enrolled folder with no saved record connects without creating one', { timeout: 20000 }, async (t) => {
  const { root, empty, owner } = fixture(t);
  const { port, manage } = await dashboard(t, root, owner);
  const { call } = await editor(t, port);
  const code = codeIn(await call('quittary_discover', [empty]));
  assert.ok((await manage(owner, 'approve', 'empty', code)).ok);
  assert.deepEqual(JSON.parse((await call('quittary_discover', [empty])).content[0].text),
    { status: 'registered', saved_context: false, pending_restore: false, scanned: false });
  const resume = await call('quittary_resume', [empty]);
  assert.equal(resume.isError, true);
  assert.match(resume.content[0].text, /No saved context yet/);
  assert.equal(existsSync(join(empty, 'state')), false);
});

test('only the owner sees the connection form', async (t) => {
  const { root, owner } = fixture(t);
  const { get } = await dashboard(t, root, owner);
  const { continuation } = await get('/api/project?id=alpha');
  globalThis.esc = (s) => String(s).replace(/</g, '&lt;');
  t.after(() => {
    delete globalThis.esc;
    delete globalThis.STATUS;
  });
  for (const [viewer_clearance, shown] of [['owner', true], ['master', false], ['admin', false]]) {
    globalThis.STATUS = { viewer_clearance };
    const html = continuityPanel(continuation);
    assert.equal(html.includes('<select id="mcp-code" required>'), shown);
    assert.equal(html.includes('id="mcp-connect"'), shown);
  }
});

test('approval is bound to one channel, root, project, session and time', (t) => {
  const { root, a, b, owner, operator } = fixture(t);
  let time = Date.now();
  const broker = mcpBroker(root, () => time);
  const key = workspaceKey(randomBytes(32), a), code = pairingCode(key, a);
  const body = { key, code, name: 'quittary_resume' };
  const approve = (pid = 'alpha') => broker.manage(owner, { action: 'approve', project_id: pid, code });
  const request = () => assert.deepEqual(broker.read(body), { approvalRequired: true });
  const allowed = () => assert.match(broker.read(body).content[0].text, /ALPHA-ONLY/);
  // A refused read either throws or asks for approval; it never returns data.
  const denied = (read) => {
    let reply;
    try { reply = read(); } catch { return; }
    assert.deepEqual(reply, { approvalRequired: true });
  };
  assert.throws(approve, 'no request is waiting');
  request();
  assert.throws(() => broker.manage(operator, { action: 'approve', project_id: 'alpha', code }));
  assert.throws(() => approve('beta'));
  approve();
  allowed();
  assert.deepEqual(mcpBroker(root, () => time).read(body), { approvalRequired: true });
  const second = workspaceKey(randomBytes(32), a);
  denied(() => broker.read({ ...body, key: second, code: pairingCode(second, a) }));
  denied(() => broker.read({ ...body, key: second }));
  allowed();
  assert.throws(() => broker.read({ ...body, project_id: 'alpha' }));
  assert.throws(() => broker.read({ ...body, name: 'quittary_interrupt' }));
  const other = workspaceKey(randomBytes(32), b);
  denied(() => broker.read({ ...body, key: other, code: pairingCode(other, b) }));

  time += 600001;
  request();
  time += 120001;
  assert.throws(approve, 'a request older than two minutes is gone');
  request();
  approve();

  const archived = loadTree(root);
  archived.projects.alpha.lifecycle = 'archived';
  saveTree(archived, root);
  assert.throws(() => broker.read(body));
  assert.throws(approve);
  const restored = loadTree(root);
  restored.projects.alpha.lifecycle = 'active';
  saveTree(restored, root);
  allowed();

  broker.manage(owner, { action: 'signout' });
  request();
  approve();
  allowed();
  const signedOut = loadTree(root);
  signedOut.sessions = {};
  saveTree(signedOut, root);
  denied(() => broker.read(body));
});

test('only the newest 32 requests wait for the owner', (t) => {
  const { root, a, owner } = fixture(t);
  const broker = mcpBroker(root);
  const ask = () => {
    const key = workspaceKey(randomBytes(32), a), code = pairingCode(key, a);
    broker.read({ key, code, name: 'quittary_resume' });
    return code;
  };
  const codes = Array.from({ length: 33 }, ask);
  assert.deepEqual(broker.manage(owner, { action: 'pending', project_id: 'alpha' }).codes, codes.slice(1));
});

test('an enrolled owner confirms with a fresh authenticator code', (t) => {
  const { root, a, owner } = fixture(t);
  const secret = 'JBSWY3DPEHPK3PXP';
  const tree = loadTree(root);
  tree.users.nate.two_factor = { kind: 'totp', secret_b32: secret };
  saveTree(tree, root);
  const broker = mcpBroker(root);
  const ask = () => {
    const key = workspaceKey(randomBytes(32), a), code = pairingCode(key, a);
    const body = { key, code, name: 'quittary_resume' };
    assert.deepEqual(broker.read(body), { approvalRequired: true });
    return { body, approve: { action: 'approve', project_id: 'alpha', code } };
  };
  const one = ask();
  assert.throws(() => broker.manage(owner, one.approve));
  const second_factor = totpNow(secret);
  assert.ok(broker.manage(owner, { ...one.approve, second_factor }).ok);
  const two = ask();
  assert.throws(() => broker.manage(owner, { ...two.approve, second_factor }), 'a used code is refused');
  assert.match(broker.read(one.body).content[0].text, /ALPHA-ONLY/);
});

test('pairing accepts one local folder and ignores drive letter case', () => {
  for (const bad of ['relative', '//server/share', '', undefined]) assert.throws(() => localRoot(bad));
  if (process.platform !== 'win32') return;
  assert.equal(localRoot('c:\\work\\demo'), localRoot('C:\\work\\demo'));
  for (const bad of ['C:\\', 'C:demo', '\\demo', '\\\\?\\C:\\demo']) assert.throws(() => localRoot(bad));
});
