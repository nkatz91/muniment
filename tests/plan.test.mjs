import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanProject, draftManifest, planDraft, planDraftAuto } from '../src/giant-plan.mjs';
import { createServer } from 'node:http';
import {
  createTree, saveTree, loadTree, addUser, authenticate, registerTreeProject,
} from '../src/giant-tree.mjs';
import { createScopeManifest, signManifest, ensureProjectKeys, loadProjectSigningKey } from '../src/giant-scope.mjs';
import { createRegistry, saveRegistry } from '../src/giant-identity.mjs';
import { submitScopeChange } from '../src/giant-scopecr.mjs';

const APW = 'admin-' + 'pw-123';

function fixtureDir() {
  const dir = mkdtempSync(join(tmpdir(), 'giant-plan-src-'));
  mkdirSync(join(dir, 'src', 'api'), { recursive: true });
  mkdirSync(join(dir, 'src', 'ui'), { recursive: true });
  mkdirSync(join(dir, 'db', 'migrations'), { recursive: true });
  mkdirSync(join(dir, 'tests'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'x', scripts: { test: 'node --test', serve: 'node api.mjs' } }));
  writeFileSync(join(dir, 'src', 'api', 'server.mjs'), 'x\n'.repeat(900));
  writeFileSync(join(dir, 'src', 'ui', 'app.mjs'), 'x\n'.repeat(300));
  writeFileSync(join(dir, 'db', 'migrations', '001.sql'), 'x\n'.repeat(50));
  writeFileSync(join(dir, 'tests', 'api.test.mjs'), 'x\n'.repeat(120));
  writeFileSync(join(dir, '.env.example'), 'KEY=\n');
  return dir;
}

test('scan detects stack, components, signals honestly', () => {
  const dir = fixtureDir();
  try {
    const s = scanProject(dir);
    assert.deepEqual(s.stacks, ['node']);
    assert.equal(s.signals.tests, true);
    assert.equal(s.signals.secret_shaped_files_present, true);
    assert.ok(s.total_loc > 1000);
    const kinds = s.components.map((c) => c.kind);
    assert.ok(kinds.includes('db') || kinds.includes('tests'));
    // src/ maps to lib and owns most LOC
    const lib = s.components.find((c) => c.kind === 'lib');
    assert.ok(lib.loc >= 1200);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('draft emits valid deliverables, estimates, and questions - human signoff marked', () => {
  const dir = fixtureDir();
  try {
    const { draft } = planDraft(dir, { project_id: 'demo' });
    assert.equal(draft.requires_human_signoff, true);
    assert.ok(draft.deliverables.length >= 2);
    for (const d of draft.deliverables) {
      assert.ok(d.requires);
      assert.ok(Array.isArray(d.requires.tools));
      assert.ok(d.requires.tools.includes('shell'));
    }
    // db component -> credentials capability inferred + provisioning question
    const db = draft.deliverables.find((d) => d.id === 'dl-db');
    assert.ok(db.requires.tools.includes('credentials'));
    assert.ok(draft.open_questions.length >= 2);
    // secret-shaped files generate a question
    assert.ok(draft.open_questions.some((x) => /secret-shaped/.test(x.text)));
    // estimates are bands with caveats, not fabricated hours
    assert.equal(draft.estimates.overall.caveat.includes('bands'), true);
    // suggested policy is conservative
    assert.equal(draft.suggested.run_policy.mode, 'barrier');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('plan submit lands a scope-change request with the draft as supporting doc', () => {
  const dir = fixtureDir();
  const org = mkdtempSync(join(tmpdir(), 'giant-plan-org-'));
  try {
    mkdirSync(join(org, 'state'), { recursive: true });
    const tree = createTree({ adminId: 'nate', adminPassword: APW });
    addUser(tree, { user_id: 'boss', kind: 'human', password: 'b-pw', clearance: 'admin' });
    tree.users.boss.admin_scope = ['proj-a'];
    registerTreeProject(tree, org, { project_id: 'proj-a', canonical_root: org });
    saveTree(tree, org);
    ensureProjectKeys(org, 'proj-a');
    saveRegistry(createRegistry({ projectId: 'proj-a', name: 'A', root: org }), join(org, 'state', 'registry.json'));
    const m = createScopeManifest({ project_id: 'proj-a' });
    const key = loadProjectSigningKey(org);
    writeFileSync(join(org, 'state', 'scope.json'), JSON.stringify(signManifest(m, key.privatePem, key.key_id)));
    const bTok = authenticate(loadTree(org), org, { user_id: 'boss', password: 'b-pw' });
    const { draft } = planDraft(dir, {});
    const req = submitScopeChange(loadTree(org), org, bTok, {
      project_id: 'proj-a', summary: 'intake plan', deliverables: draft.deliverables,
      docs: [{ name: 'plan-draft.json', text: JSON.stringify(draft) }],
    });
    assert.equal(req.status, 'pending');
    assert.equal(req.docs[0].sha256.length, 64);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(org, { recursive: true, force: true });
  }
});

function fakeBackend(handler) {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => body += c);
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(handler(JSON.parse(body))));
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () =>
    r({ server, url: `http://127.0.0.1:${server.address().port}/v1` })));
}

test('LLM backend: valid draft is used; garbage and dead endpoints fall back', async () => {
  const dir = fixtureDir();
  let server;
  try {
    // endpoint returns a well-formed draft
    const good = await fakeBackend((body) => ({
      choices: [{ message: { content: '```json\n{"deliverables":[{"id":"dl-api","name":"API layer","requires":{"decisions":[],"tools":["network-write"],"human_input":false,"depends_on":[],"questions":[]},"effort":"M"}]}\n```' } }],
    }));
    server = good.server;
    const r1 = await planDraftAuto(dir, { backend: good.url, model: 'fake-7b' });
    assert.equal(r1.backend_used, 'llm:fake-7b');
    assert.equal(r1.draft.deliverables[0].id, 'dl-api');
    assert.equal(r1.draft.requires_human_signoff, true);
    assert.ok(r1.draft.basis.code_files > 0);
    // endpoint returns garbage -> deterministic fallback, flagged
    const bad = await fakeBackend(() => ({ choices: [{ message: { content: 'I cannot help with that.' } }] }));
    const r2 = await planDraftAuto(dir, { backend: bad.url, model: 'fake-7b' });
    assert.equal(r2.backend_used, 'deterministic');
    assert.equal(r2.draft.backend_fallback, true);
    assert.ok(r2.draft.deliverables.length > 0);
    bad.server.close();
    // dead endpoint -> fallback, never a crash
    const r3 = await planDraftAuto(dir, { backend: 'http://127.0.0.1:1/v1', model: 'x', timeoutMs: 500 });
    assert.equal(r3.backend_used, 'deterministic');
    assert.equal(r3.draft.backend_fallback, true);
    // no backend configured -> pure deterministic, no flag
    const r4 = await planDraftAuto(dir, {});
    assert.equal(r4.backend_used, 'deterministic');
    assert.equal(r4.draft.backend_fallback, undefined);
  } finally {
    if (server) server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
