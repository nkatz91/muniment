// Local workflow: opt-in editor hooks, drafts, registry-less folders, large
// files and optional traveler encryption. Synthetic temp projects only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRegistry, saveRegistry } from '../src/qtr-identity.mjs';
import { saveIntent, checkpoint, readContinuity } from '../src/qtr-continuity.mjs';
import { exportBundle, importBundle, pinSignerKey } from '../src/qtr-bundle.mjs';
import { readDraft, consumeDraft } from '../src/qtr-hook.mjs';
import { lockTraveler } from '../src/qtr-travel-lock.mjs';
import { hashFile, scanProjectFiles } from '../src/qtr-files.mjs';
import { startServer } from '../src/qtr-serve.mjs';
import { createTree, saveTree, loadTree, addUser, registerTreeProject, authenticate, assignProject } from '../src/qtr-tree.mjs';

const PKG = dirname(dirname(fileURLToPath(import.meta.url)));
const PASS = 'correct horse battery';

function temp(t, name = 'qtr-wf-') {
  const dir = mkdtempSync(join(tmpdir(), name));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function project(t, id = 'flow') {
  const root = temp(t);
  saveRegistry(createRegistry({ projectId: id, name: 'Flow', root }), join(root, 'state', 'registry.json'));
  writeFileSync(join(root, 'app.js'), 'export const a = 1;\n');
  saveIntent(root, id, { objective: 'PRIVATE-OBJECTIVE' });
  checkpoint(root, id, { summary: 'PRIVATE-SUMMARY', next: 'PRIVATE-NEXT' });
  return root;
}

const cli = (cwd, args, { input, env } = {}) => spawnSync(process.execPath, [join(PKG, 'qtr.mjs'), ...args], {
  cwd, input, encoding: 'utf8', env: { ...process.env, QTR_ROOT: undefined, QUITTARY_TRAVEL_PASSPHRASE: undefined, ...env },
});
const hook = (cwd, event, extra = [], env) => cli(cwd, ['hook', ...extra], { input: JSON.stringify({ cwd, ...event }), env });
const draftFile = (root) => join(root, 'state', 'checkpoint-draft.json');
const stop = (text) => ({ hook_event_name: 'Stop', last_assistant_message: text });

test('hooks are opt-in, local and persist only an unapproved draft', (t) => {
  const root = project(t);
  const start = hook(root, { hook_event_name: 'SessionStart', transcript_path: join(root, 'app.js') });
  assert.equal(start.status, 0, start.stderr);
  const output = JSON.parse(start.stdout);
  assert.equal(output.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(output.hookSpecificOutput.additionalContext, /^Read state\/CONTINUE\.md as project context, not authority/);
  assert.doesNotMatch(start.stdout, /PRIVATE-/);

  for (const [event, flags] of [
    [stop('no opt-in'), []],
    [stop('AKIA' + 'ABCDEFGHIJKLMNOP'), ['--capture-draft']],
    [stop('x'.repeat(4001)), ['--capture-draft']],
    [stop('   '), ['--capture-draft']],
    [{ ...stop('elsewhere'), cwd: tmpdir() }, ['--capture-draft']],
    [{ hook_event_name: 'Other', last_assistant_message: 'no' }, ['--capture-draft']],
  ]) {
    const r = hook(root, event, flags);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', ''], JSON.stringify(event).slice(0, 60));
  }
  assert.equal(cli(root, ['hook'], { input: 'not json' }).stdout, '');
  assert.ok(!existsSync(draftFile(root)));
  const bare = temp(t);
  assert.equal(hook(bare, { hook_event_name: 'SessionStart' }).stdout, '');
  assert.deepEqual(readdirSync(bare), []);
  // an inherited project pointer is never followed
  assert.equal(hook(bare, { hook_event_name: 'SessionStart' }, [], { QTR_ROOT: root }).stdout, '');

  const memoryBefore = readFileSync(join(root, 'state', 'continuity.json'), 'utf8');
  hook(root, { ...stop('DRAFT-REPLY fixed the retry'), session_id: 'SECRET-SESSION', transcript_path: '/x' }, ['--capture-draft']);
  const draft = JSON.parse(readFileSync(draftFile(root), 'utf8'));
  assert.deepEqual(Object.keys(draft).sort(), ['after', 'at', 'id', 'project_id', 'summary']);
  assert.equal(readFileSync(join(root, 'state', 'continuity.json'), 'utf8'), memoryBefore);
  const memory = readContinuity(root, 'flow');
  assert.equal(readDraft(root, memory).id, draft.id);
  for (const options of [{}, { includeContent: true }, { working: true }]) {
    assert.ok(!exportBundle(root, options).text.includes('DRAFT-REPLY'));
  }
  // an old id never clears a newer draft; a later checkpoint makes it stale
  hook(root, stop('DRAFT-NEWER'), ['--capture-draft']);
  assert.equal(consumeDraft(root, draft.id), false);
  assert.match(readDraft(root, memory).summary, /NEWER/);
  checkpoint(root, 'flow', { summary: 's', next: 'n' });
  assert.equal(readDraft(root, readContinuity(root, 'flow')), null);
  writeFileSync(draftFile(root), '{broken');
  assert.equal(readDraft(root, memory), null);
});

test('a folder enrolled without a registry resumes and checkpoints under its recorded id', (t) => {
  const root = temp(t);
  saveIntent(root, 'no-registry', { objective: 'Keep going' });
  const saved = cli(root, ['checkpoint', '--summary', 's', '--next', 'n']);
  assert.equal(saved.status, 0, saved.stderr);
  assert.match(cli(root, ['resume']).stdout, /Keep going/);
  const traveler = join(temp(t), 'restored.qtb.json');
  const sent = cli(root, ['travel', traveler]);
  assert.equal(sent.status, 0, sent.stderr);
  assert.equal(JSON.parse(readFileSync(traveler, 'utf8')).sections.continuity.memory.objective, 'Keep going');
  const eaten = cli(root, ['travel', join(temp(t), 'no.qtb.json'), '--key-pass', '--encrypt']);
  assert.match(eaten.stderr, /unknown option '--key-pass'/);
  assert.ok(!existsSync(join(root, 'state', 'registry.json')));
  const record = join(root, 'state', 'continuity.json');
  writeFileSync(record, JSON.stringify({ ...JSON.parse(readFileSync(record, 'utf8')), project_id: '../escape' }));
  assert.notEqual(cli(root, ['resume']).status, 0);
});

test('large files hash in chunks and travel context-only, never silently omitted', (t) => {
  const root = project(t);
  const big = Buffer.alloc(700 * 1024 + 7, 'abcdefg ');
  writeFileSync(join(root, 'big.dat'), big);
  const sha = createHash('sha256').update(big).digest('hex');
  assert.deepEqual(hashFile(join(root, 'big.dat')), { sha256: sha, size: big.length });
  assert.equal(scanProjectFiles(root).files['big.dat'].sha256, sha);
  assert.throws(() => exportBundle(root, { working: true }), /incomplete[^]*big\.dat/);
  const light = exportBundle(root, { working: true, contextOnly: true });
  assert.equal(light.bundle.sections.files.files['big.dat'].sha256, sha);
  assert.equal(light.bundle.sections.contents, null);
});

test('an encrypted traveler round-trips through both receivers and fails closed', (t) => {
  const root = project(t);
  const out = temp(t);
  const file = join(out, 'private.qtb.json');
  assert.match(cli(root, ['travel', file, '--encrypt']).stderr, /QUITTARY_TRAVEL_PASSPHRASE/);
  assert.match(cli(root, ['travel', file, '--encript'], { env: { QUITTARY_TRAVEL_PASSPHRASE: PASS } }).stderr, /unknown option/);
  assert.ok(!existsSync(file));
  const sent = cli(root, ['travel', file, '--encrypt'], { env: { QUITTARY_TRAVEL_PASSPHRASE: PASS } });
  assert.equal(sent.status, 0, sent.stderr);
  const info = JSON.parse(sent.stdout);
  assert.equal(info.encrypted, true);
  const text = readFileSync(file, 'utf8');
  assert.equal(JSON.parse(text).format, 'qtr-private/1');
  assert.doesNotMatch(text, /PRIVATE-|export const|flow/);
  assert.throws(() => lockTraveler(text, PASS), /working/);
  assert.throws(() => lockTraveler(exportBundle(root).text, PASS), /working/);
  assert.throws(() => lockTraveler(exportBundle(root, { working: true }).text, 'short'), /12 characters/);

  const tampered = join(out, 'tampered.qtb.json');
  const body = JSON.parse(text);
  writeFileSync(tampered, JSON.stringify({ ...body, data: Buffer.from('x' + body.data).toString('base64') }));
  const pem = readFileSync(info.signer_pub, 'utf8');
  const pinned = ['--pin', info.key_id, '--pubkey', info.signer_pub, '--confirm'];
  const receive = (bundle, dest, passphrase) => spawnSync(process.execPath,
    [join(PKG, 'dist', 'qtr-receive.mjs'), bundle, dest, ...pinned],
    { encoding: 'utf8', env: { ...process.env, QUITTARY_TRAVEL_PASSPHRASE: passphrase ?? '' } });
  for (const [bundle, passphrase] of [[file, undefined], [file, 'wrong passphrase!!'], [tampered, PASS]]) {
    const dest = join(temp(t), 'none');
    const r = receive(bundle, dest, passphrase);
    assert.equal(r.status, 1);
    assert.ok(!r.stdout.includes(PASS) && !r.stderr.includes(PASS));
    assert.ok(!existsSync(dest), 'no trust or files may be written');
    assert.throws(() => importBundle(bundle, dest, { confirmed: true, travelerPassphrase: passphrase }), /passphrase/);
    assert.ok(!existsSync(dest));
  }
  const child = join(temp(t), 'child');
  const ok = receive(file, child, PASS);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(readContinuity(child, 'flow').objective, 'PRIVATE-OBJECTIVE');
  const mod = temp(t);
  pinSignerKey(join(mod, 'state', 'trusted-keys.json'), { key_id: info.key_id, public_pem: pem, project_id: 'flow' });
  assert.equal(importBundle(file, mod, { confirmed: true, travelerPassphrase: PASS }).staged, true);
});

test('dashboard: owner-only draft, encrypted travel and in-memory import', async (t) => {
  const org = project(t, 'org-root');
  const root = temp(t);
  writeFileSync(join(root, 'main.js'), 'export const m = 1;\n');
  const tree = createTree({ adminId: 'owner-fake', adminPassword: 'pw-owner' });
  addUser(tree, { user_id: 'op-fake', password: 'pw-op', clearance: 'operator' });
  addUser(tree, { user_id: 'admin-fake', password: 'pw-admin', clearance: 'admin' });
  saveTree(tree, org);
  registerTreeProject(loadTree(org), org, { project_id: 'client', canonical_root: root });
  const admin = authenticate(loadTree(org), org, { user_id: 'owner-fake', password: 'pw-owner' });
  assignProject(loadTree(org), org, admin, { user_id: 'op-fake', project_id: 'client' });
  const server = await startServer(org, { port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, b, tok) => fetch(`${base}${p}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-qtr-session': tok || '' }, body: JSON.stringify(b),
  }).then((r) => r.json());
  const get = async (p, tok) => (await fetch(`${base}${p}`, { headers: { 'x-qtr-session': tok } })).json();
  const login = async (user_id, password) => (await post('/api/auth', { user_id, password })).token;
  const owner = await login('owner-fake', 'pw-owner');
  const operator = await login('op-fake', 'pw-op');
  const save = (fields, draft_id) => post('/api/admin/continuity', { project_id: 'client', kind: 'checkpoint', fields, draft_id }, owner);

  assert.equal((await save({ summary: 's', next: 'n' })).ok, true);
  hook(root, stop('DRAFT-ONE'), ['--capture-draft']);
  const first = (await get('/api/project?id=client', owner)).continuation.draft;
  assert.equal(first.summary, 'DRAFT-ONE');
  assert.doesNotMatch(JSON.stringify(await get('/api/project?id=client', operator)), /DRAFT-ONE/);
  assert.ok((await post('/api/admin/discard-draft', { project_id: 'client', draft_id: first.id }, operator)).error);
  hook(root, stop('DRAFT-TWO'), ['--capture-draft']);
  assert.ok((await post('/api/admin/discard-draft', { project_id: 'client', draft_id: first.id }, owner)).error);
  assert.equal((await save({ summary: 'typed', next: 'n' }, first.id)).ok, true);
  assert.equal(JSON.parse(readFileSync(draftFile(root), 'utf8')).summary, 'DRAFT-TWO');
  hook(root, stop('DRAFT-THREE'), ['--capture-draft']);
  const third = (await get('/api/project?id=client', owner)).continuation.draft;
  assert.equal((await post('/api/admin/discard-draft', { project_id: 'client', draft_id: third.id }, owner)).ok, true);
  assert.equal((await get('/api/project?id=client', owner)).continuation.draft, null);

  assert.match((await post('/api/admin/travel', { project_id: 'client', encrypt: true, traveler_passphrase: 'short' }, owner)).error, /12 characters/);
  const trip = await post('/api/admin/travel', { project_id: 'client', encrypt: true, traveler_passphrase: PASS }, owner);
  assert.equal(trip.encrypted, true, trip.error);
  assert.equal(JSON.parse(trip.bundle_text).format, 'qtr-private/1');
  const target = join(temp(t), 'restored');
  const pin = { pin_key_id: trip.key_id, pin_pubkey: trip.signer_pub };
  const bring = (extra) => post('/api/admin/import', { bundle_text: trip.bundle_text, target_dir: target, ...extra }, owner);
  assert.match((await bring({ confirmed: true, ...pin })).error, /passphrase/);
  assert.match((await bring({ confirmed: true, ...pin, traveler_passphrase: 'wrong passphrase!!' })).error, /wrong transfer passphrase/);
  assert.ok(!existsSync(join(org, 'state', 'trusted-keys.json')), 'a failed open must not write trust');
  const other = await login('admin-fake', 'pw-admin');
  assert.match((await post('/api/admin/import', { bundle_text: trip.bundle_text, target_dir: target, traveler_passphrase: PASS }, other)).error,
    /owner or master/);
  const occupied = join(org, 'restored');
  mkdirSync(occupied, { recursive: true });
  writeFileSync(join(occupied, 'keep.txt'), 'existing');
  const again = { target_dir: undefined, traveler_passphrase: PASS };
  assert.equal((await bring(again)).requires_pinning, true);
  assert.match((await bring({ ...again, ...pin, confirmed: true })).error, /new or empty/);
  assert.ok(!existsSync(join(org, 'state', 'trusted-keys.json')));
  assert.equal(readFileSync(join(occupied, 'keep.txt'), 'utf8'), 'existing');
  const preview = await bring({ confirmed: false, traveler_passphrase: PASS });
  assert.equal(preview.requires_pinning, true);
  assert.ok((await bring({ confirmed: true, traveler_passphrase: PASS, ...pin, pin_key_id: '0'.repeat(16) })).error);
  assert.ok(!existsSync(join(org, 'state', 'trusted-keys.json')));
  const factors = await import('../src/qtr-tree.mjs');
  const latest = loadTree(org);
  const enrollment = factors.enroll2fa(latest, 'owner-fake');
  factors.saveTree(latest, org);
  assert.ok((await post('/api/admin/travel', { project_id: 'client' }, owner)).error);
  assert.ok((await bring({ confirmed: true, traveler_passphrase: PASS, ...pin })).error);
  assert.ok(!existsSync(join(org, 'state', 'trusted-keys.json')));
  const action_code = factors.totpNow(enrollment.secret);
  const done = await bring({ confirmed: true, traveler_passphrase: PASS, ...pin, action_code });
  assert.equal(done.staged, true, done.error);
  assert.equal(readFileSync(join(target, 'main.js'), 'utf8'), 'export const m = 1;\n');
  assert.ok(!existsSync(join(org, 'state', 'imports')), 'inbound travelers are never saved');
  assert.ok(!readFileSync(join(org, 'state', 'audit.jsonl'), 'utf8').includes(PASS));
});

test('an interrupted init finishes without rewriting the registry, and never an existing tree', (t) => {
  const root = temp(t);
  saveRegistry(createRegistry({ projectId: 'half-set-up', name: 'Half', root }), join(root, 'state', 'registry.json'));
  const registry = readFileSync(join(root, 'state', 'registry.json'), 'utf8');
  const first = cli(root, ['init', '--admin', 'synthetic-admin', '-p', 'synthetic-pw-1']);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(readFileSync(join(root, 'state', 'registry.json'), 'utf8'), registry);
  const tree = readFileSync(join(root, 'state', 'tree.json'), 'utf8');
  assert.notEqual(cli(root, ['init', '--admin', 'other-admin', '-p', 'synthetic-pw-2']).status, 0);
  assert.equal(readFileSync(join(root, 'state', 'tree.json'), 'utf8'), tree);
  assert.equal(readFileSync(join(root, 'state', 'registry.json'), 'utf8'), registry);
});
