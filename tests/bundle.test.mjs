import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRegistry, saveRegistry, addTask, loadRegistry } from '../src/giant-identity.mjs';
import { emitEvent } from '../src/giant-events.mjs';
import { createLauncher, registerProject, saveLauncher, launchThread } from '../src/giant-launcher.mjs';
import { createScopeManifest, ensureProjectKeys, signManifest } from '../src/giant-scope.mjs';
import { appendAudit } from '../src/giant-audit.mjs';
import { exportBundle, importBundle, writeBundle, scanForSecrets, pinSignerKey } from '../src/giant-bundle.mjs';
import { statusView } from '../src/giant-coordinator.mjs';

function fullProject() {
  const dir = mkdtempSync(join(tmpdir(), 'giant-bun-src-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  const reg = createRegistry({ projectId: 'iron-giant', name: 'Iron Giant', root: dir });
  addTask(reg, { taskId: 'task-one', name: 'Task one' });
  saveRegistry(reg, join(dir, 'state', 'registry.json'));
  emitEvent(join(dir, 'state', 'events.jsonl'), { source: 'devin', kind: 'completed', task_id: 'task-one' });
  const keys = ensureProjectKeys(dir, 'iron-giant');
  const m = createScopeManifest({ project_id: 'iron-giant', allowed_dirs: [dir] });
  writeFileSync(join(dir, 'state', 'scope.json'),
    JSON.stringify(signManifest(m, keys.privatePem, keys.key_id), null, 2), 'utf8');
  const l = createLauncher();
  registerProject(l, {
    project_id: 'iron-giant', canonical_root: dir,
    approved_agents: ['devin-local'],
    recognition: { identity_prompt: 'p', forbidden_markers: [] },
  });
  saveLauncher(l, dir);
  appendAudit(join(dir, 'state', 'audit.jsonl'), { actor: 'devin', action: 'setup' });
  return dir;
}

test('export produces signed checksummed bundle; no private material', () => {
  const dir = fullProject();
  try {
    const { text, findings } = exportBundle(dir);
    assert.equal(findings.length, 0);
    const body = JSON.parse(text);
    assert.equal(body.format, 'irongiant-bundle/1.0');
    assert.equal(body.project_id, 'iron-giant');
    assert.ok(body.signature);
    assert.ok(!/BEGIN [A-Z ]*PRIVATE KEY/.test(text));
    assert.ok(!JSON.stringify(body.sections).includes('ed25519.pem'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('import clamps trust until human confirms signer fingerprint', () => {
  const src = fullProject();
  const dst = mkdtempSync(join(tmpdir(), 'giant-bun-dst-'));
  try {
    const bundlePath = join(src, 'out.igb.json');
    writeBundle(src, bundlePath);
    const staged = importBundle(bundlePath, dst);
    assert.equal(staged.staged, false);
    assert.equal(staged.requires_pinning, true);
    // pin the signer key out-of-band, then confirm
    const body = JSON.parse(readFileSync(bundlePath, 'utf8'));
    pinSignerKey(join(dst, 'state', 'trusted-keys.json'), {
      key_id: body.signer.key_id, public_pem: body.signer.public_pem,
      project_id: 'iron-giant',
    });
    const pinned = importBundle(bundlePath, dst);
    assert.equal(pinned.requires_confirmation, true);
    const res = importBundle(bundlePath, dst, { confirmed: true });
    assert.equal(res.staged, true);
    assert.equal(res.audit_chain_ok, true);
    const reg = loadRegistry(join(dst, 'state', 'registry.json'));
    assert.equal(reg.project.project_id, 'iron-giant');
    // fresh-agent recovery proof: a bare import identifies project + next action
    const view = statusView(dst);
    assert.ok(view.lines.length >= 1);
    assert.match(view.next, /Next action:/);
  } finally {
    rmSync(src, { recursive: true, force: true });
    rmSync(dst, { recursive: true, force: true });
  }
});

test('tampered bundle is rejected before any write', () => {
  const src = fullProject();
  const dst = mkdtempSync(join(tmpdir(), 'giant-bun-dst2-'));
  try {
    const bundlePath = join(src, 'out.igb.json');
    writeBundle(src, bundlePath);
    const body = JSON.parse(readFileSync(bundlePath, 'utf8'));
    body.sections.registry.project.name = 'Pwned';
    writeFileSync(bundlePath, JSON.stringify(body, null, 2), 'utf8');
    assert.throws(() => importBundle(bundlePath, dst, { confirmed: true }),
      /checksum mismatch/);
  } finally {
    rmSync(src, { recursive: true, force: true });
    rmSync(dst, { recursive: true, force: true });
  }
});

test('secret-shaped content refuses export and import', () => {
  // Fixtures are built dynamically so this file itself passes the
  // scanner it tests (no literal secret-shaped strings on disk).
  const pk = '-----BEGIN ' + 'PRIVATE KEY-----';
  const ak = 'api' + '_key=' + 'sk-9f2Kx7' + 'vQ1mNp4Rt8Yw';
  const pw = 'pass' + 'word: S3cr' + '3t!9xZ';
  const idv = 'pass' + 'word: body.pass' + 'word';
  const idv2 = '{user_id:u,pass' + 'word:lp.val' + 'ue}';
  assert.ok(scanForSecrets(pk).length > 0);
  assert.ok(scanForSecrets(ak).length > 0);
  // identifier-shaped values are not secrets (code, not credentials)
  assert.equal(scanForSecrets(idv).length, 0);
  assert.equal(scanForSecrets(idv2).length, 0);
  assert.ok(scanForSecrets(pw).length > 0);
  // encoded payloads: 64+ hex and long base64
  assert.ok(scanForSecrets('x' + 'a'.repeat(70)).length > 0);
  assert.ok(scanForSecrets('QUJD' + 'R'.repeat(80) + '==').length > 0);
  assert.equal(scanForSecrets('ordinary text about keys').length, 0);
});

function pinnedImport(bundlePath, dst) {
  const body = JSON.parse(readFileSync(bundlePath, 'utf8'));
  pinSignerKey(join(dst, 'state', 'trusted-keys.json'), {
    key_id: body.signer.key_id, public_pem: body.signer.public_pem, project_id: 'iron-giant',
  });
  return importBundle(bundlePath, dst, { confirmed: true });
}

test('content bundle: files embedded, restored, verified on drop-in', () => {
  const src = fullProject();
  const dst = mkdtempSync(join(tmpdir(), 'giant-bun-c-'));
  try {
    writeFileSync(join(src, 'main.mjs'), 'export const x = 1;\n');
    mkdirSync(join(src, 'src'), { recursive: true });
    writeFileSync(join(src, 'src', 'a.mjs'), 'export const y = 2;\n');
    writeBundle(src, join(src, 'out.igb.json'), { includeContent: true });
    const res = pinnedImport(join(src, 'out.igb.json'), dst);
    assert.equal(res.staged, true);
    assert.equal(res.recovery.files_restored, 2);
    assert.equal(res.recovery.file_integrity_ok, true);
    assert.equal(readFileSync(join(dst, 'main.mjs'), 'utf8'), 'export const x = 1;\n');
    assert.equal(readFileSync(join(dst, 'src', 'a.mjs'), 'utf8'), 'export const y = 2;\n');
    assert.match(res.recovery.next_action, /task-one/);
    assert.ok('tools_ready' in res.recovery);
  } finally {
    rmSync(src, { recursive: true, force: true });
    rmSync(dst, { recursive: true, force: true });
  }
});

test('scoped export: worker bundle cannot carry disallowed files', () => {
  const src = fullProject();
  const dst = mkdtempSync(join(tmpdir(), 'giant-bun-s-'));
  try {
    writeFileSync(join(src, 'open.mjs'), 'export const a = 1;\n');
    writeFileSync(join(src, 'crown-jewels.mjs'), 'const proprietary = 42;\n');
    writeBundle(src, join(src, 'scoped.igb.json'), {
      includeContent: true, allowedPaths: ['open.mjs'],
    });
    const res = pinnedImport(join(src, 'scoped.igb.json'), dst);
    assert.equal(res.recovery.files_restored, 1);
    assert.ok(readFileSync(join(dst, 'open.mjs'), 'utf8'));
    assert.ok(!existsSyncForTest(join(dst, 'crown-jewels.mjs')));
    // the restricted file is still missing vs manifest - reported, not hidden
    assert.ok(res.recovery.files_missing.includes('crown-jewels.mjs'));
  } finally {
    rmSync(src, { recursive: true, force: true });
    rmSync(dst, { recursive: true, force: true });
  }
});

test('embedded file tampering is detected before write', () => {
  const src = fullProject();
  const dst = mkdtempSync(join(tmpdir(), 'giant-bun-t-'));
  try {
    writeFileSync(join(src, 'a.mjs'), 'ok();\n');
    writeBundle(src, join(src, 'o.igb.json'), { includeContent: true });
    const p = join(src, 'o.igb.json');
    const body = JSON.parse(readFileSync(p, 'utf8'));
    body.sections.contents['a.mjs'].b64 = Buffer.from('evil();').toString('base64');
    writeFileSync(p, JSON.stringify(body, null, 2), 'utf8');
    assert.throws(() => pinnedImport(p, dst), /checksum mismatch|hash mismatch/);
  } finally {
    rmSync(src, { recursive: true, force: true });
    rmSync(dst, { recursive: true, force: true });
  }
});

function existsSyncForTest(p) {
  try { readFileSync(p); return true; } catch { return false; }
}

test('pinning enforces key_id = fingerprint(public_pem)', () => {
  const d = mkdtempSync(join(tmpdir(), 'giant-pin-'));
  try {
    const p = join(d, 'trusted-keys.json');
    const src = fullProject();
    const { bundle } = exportBundle(src);
    pinSignerKey(p, { key_id: bundle.signer.key_id, public_pem: bundle.signer.public_pem, project_id: 'iron-giant' });
    // A pem that is not the named fingerprint is refused before the
    // conflict check - key_id squatting cannot poison the store.
    assert.throws(
      () => pinSignerKey(p, { key_id: bundle.signer.key_id, public_pem: '-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n', project_id: 'iron-giant' }),
      /fingerprint/,
    );
    rmSync(src, { recursive: true, force: true });
  } finally { rmSync(d, { recursive: true, force: true }); }
});
