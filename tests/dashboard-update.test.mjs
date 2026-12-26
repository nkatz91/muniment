import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addUser, createTree, loadTree, registerTreeProject, saveTree } from '../src/qtr-tree.mjs';
import { createRegistry, saveRegistry } from '../src/qtr-identity.mjs';
import { scanProjectFiles } from '../src/qtr-files.mjs';
import { startServer } from '../src/qtr-serve.mjs';
import { checkVersion } from '../src/qtr-dash-workspace.mjs';
import { verifyNotice, fileProgress } from '../src/qtr-dash-project.mjs';

test('only actual counts show percentages; review is advisory and tool additions stay separate', () => {
  assert.doesNotMatch(fileProgress(), /value=|%/);
  assert.match(fileProgress(3, 10), /30%/);
  const render = runInNewContext('(' + verifyNotice.toString() + ')', { esc: String });
  const v = { ok: true, counts: { changed: 0, missing: 0, unexpected: 1 }, changed: [], missing: [], unexpected: [], tool_count: 1, tool_examples: ['.wrangler/cache'] };
  assert.doesNotMatch(render(v), /Review progress/);
  assert.match(render({ ...v, tool_count: 0, unexpected: ['new.txt'] }), /Review progress and scope/);
  assert.match(render({ ...v, ok: false, counts: { ...v.counts, changed: 1 }, changed: ['.wrangler/watched'] }), /Review project steps/);
});

test('update command is owner guided, pinned to a stable newer public version and cleared on failure', async () => {
  const els = { appversion: { textContent: '0.3.3' }, checkversion: {}, versionnote: { append() {} }, updateguide: {}, updatecmd: {}, updatedocs: { replaceChildren() {} }, installupdate: {} };
  let owner = true, version = '0.3.10';
  const check = runInNewContext('(' + checkVersion.toString() + ')', {
    $: id => els[id], location: { hostname: '127.0.0.1', port: '4175' }, isOwner: () => owner, AbortSignal,
    STATUS: { viewer_clearance: 'owner' },
    document: { createElement: () => ({}) }, fetch: async (url, opts) => {
      assert.equal(url, 'https://registry.npmjs.org/quittary/latest');
      assert.equal(opts.credentials, 'omit'); assert.equal(opts.referrerPolicy, 'no-referrer');
      return { ok: true, json: async () => ({ name: 'quittary', version }) };
    },
  });
  await check(); assert.equal(els.updateguide.hidden, false);
  assert.equal(els.installupdate.hidden, false); assert.equal(els.installupdate.textContent, 'Install update');
  assert.equal(els.updatecmd.textContent, 'npx --prefix . --ignore-scripts quittary@0.3.10 serve --existing --open --port 4175');
  owner = false; await check(); assert.equal(els.updateguide.hidden, true);
  owner = true; version = '0.3.3'; await check(); assert.match(els.versionnote.textContent, /Up to date/);
  version = '0.3.9; bad'; await check(); assert.match(els.versionnote.textContent, /Unable/); assert.equal(els.updatecmd.textContent, '');
  assert.equal(els.installupdate.hidden, true);
});

test('summary opens first; authenticated verification counts all files without accepting drift', async t => {
  const root = mkdtempSync(join(tmpdir(), 'qtr-progress-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'state'));
  saveRegistry(createRegistry({ projectId: 'sample', name: 'Sample', root }), join(root, 'state', 'registry.json'));
  const tree = createTree({ adminId: 'owner', adminPassword: 'test-only' });
  addUser(tree, {user_id:'reader', kind:'human', password:'test-only', clearance:'viewer'});
  const p = registerTreeProject(tree, root, { project_id: 'sample', canonical_root: root });
  const file = join(root, 'before.txt');
  writeFileSync(file, 'before');
  p.files_manifest = scanProjectFiles(root);
  saveTree(tree, root);
  writeFileSync(file, 'after');
  mkdirSync(join(root, '.wrangler'));
  writeFileSync(join(root, '.wrangler', 'build.txt'), 'generated');
  const server = await startServer(root, { port: 0 });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const url = base + '/api/project?id=sample&view=';
  assert.equal((await fetch(url + 'verify')).status, 401);
  const { token } = await (await fetch(base + '/api/auth', { method: 'POST', body: JSON.stringify({ user_id: 'owner', password: 'test-only' }) })).json();
  const opts = { headers: { 'x-qtr-session': token } };
  const update = (token,origin=base) => fetch(base+'/api/admin/install-update',{method:'POST',headers:{origin,'content-type':'application/json','x-qtr-session':token},body:JSON.stringify({version:'0.3.5',confirm:true})});
  assert.equal((await update('')).status,403);
  assert.equal((await update(token,'https://example.com')).status,403);
  const viewer = await (await fetch(base+'/api/auth', {method:'POST',body:JSON.stringify({user_id:'reader',password:'test-only'})})).json();
  assert.ok(viewer.token);
  assert.equal((await update(viewer.token)).status,403);
  assert.equal((await (await fetch(url + 'summary', opts)).json()).verify.pending, true);
  const lines = (await (await fetch(url + 'verify', opts)).text()).trim().split('\n').map(JSON.parse);
  assert.equal(lines[0].finding, true);
  assert.deepEqual(lines.at(-2), { done: 2, total: 2 });
  const { result } = lines.at(-1);
  assert.deepEqual(result.changed, ['before.txt']);
  assert.equal(result.tool_count, 1);
  assert.equal(result.ok, false);
  assert.deepEqual(loadTree(root).projects.sample.files_manifest, p.files_manifest);
});
