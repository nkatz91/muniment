// hardening.test.mjs - regression coverage for the internal security
// audit findings: signed audit chain + truncation anchor, restore-path
// containment, TOTP replay/2FA enforcement, canonicalize strictness,
// expanded secret patterns, most-restrictive tier resolution.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sign, createHash } from 'node:crypto';
import { createRegistry, saveRegistry } from '../src/giant-identity.mjs';
import {
  createScopeManifest, ensureProjectKeys, signManifest,
  canonicalize, loadProjectSigningKey,
} from '../src/giant-scope.mjs';
import { createLauncher, registerProject, saveLauncher } from '../src/giant-launcher.mjs';
import { appendAudit, verifyAudit } from '../src/giant-audit.mjs';
import { exportBundle, importBundle, pinSignerKey, scanForSecrets } from '../src/giant-bundle.mjs';
import { issueGrant } from '../src/giant-license.mjs';
import {
  createTree, saveTree, loadTree, addUser, authenticate,
  registerTreeProject, checkout, checkin,
} from '../src/giant-tree.mjs';
import { scanProjectFiles, tierForPath } from '../src/giant-files.mjs';

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const APW = 'admin-' + 'pw-123';

function fullProject() {
  const dir = mkdtempSync(join(tmpdir(), 'giant-hard-src-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  const reg = createRegistry({ projectId: 'iron-giant', name: 'Iron Giant', root: dir });
  saveRegistry(reg, join(dir, 'state', 'registry.json'));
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
  return { dir, keys };
}

// Re-sign a mutated bundle body so integrity checks pass and the restore
// path itself is what gets exercised.
function resign(body, privatePem) {
  for (const k of Object.keys(body.sections))
    body.checksums[k] = sha256(canonicalize(body.sections[k]));
  const payload = canonicalize({
    format: body.format, checksums: body.checksums, exported_at: body.exported_at,
    project_id: body.project_id, signer: body.signer,
  });
  body.signature = sign(null, Buffer.from(payload), privatePem).toString('hex');
  return body;
}

test('audit entries are signed when the project key exists; verify passes', () => {
  const { dir } = fullProject();
  try {
    const p = join(dir, 'state', 'audit.jsonl');
    appendAudit(p, { actor: 'nate', action: 'setup', signingKey: loadProjectSigningKey(dir) });
    const v = verifyAudit(p, { publicPem: loadProjectSigningKey(dir).publicPem });
    assert.ok(v.ok);
    assert.equal(v.signed, 1);
    assert.equal(v.unsigned, 0);
    assert.ok(existsSync(`${p}.head`));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('spliced extra field breaks the entry signature, not just the hash', () => {
  const { dir } = fullProject();
  try {
    const p = join(dir, 'state', 'audit.jsonl');
    appendAudit(p, { actor: 'nate', action: 'setup', signingKey: loadProjectSigningKey(dir) });
    const lines = readFileSync(p, 'utf8').split('\n').filter(Boolean);
    const e = JSON.parse(lines[0]);
    e.approved_by = 'mallory'; // field outside the chain hash
    writeFileSync(p, JSON.stringify(e) + '\n', 'utf8');
    // hash chain still verifies (field not covered by entryHash)...
    const v = verifyAudit(p, { publicPem: loadProjectSigningKey(dir).publicPem });
    // ...but the signature catches the splice
    assert.equal(v.ok, false);
    assert.ok(v.sig_failures > 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('tail truncation is detected via the head anchor', () => {
  const { dir } = fullProject();
  try {
    const p = join(dir, 'state', 'audit.jsonl');
    const sk = loadProjectSigningKey(dir);
    for (const a of ['one', 'two', 'three']) appendAudit(p, { actor: 'nate', action: a, signingKey: sk });
    const lines = readFileSync(p, 'utf8').split('\n').filter(Boolean);
    writeFileSync(p, lines.slice(0, 2).join('\n') + '\n', 'utf8'); // drop last entry
    const v = verifyAudit(p, { publicPem: sk.publicPem });
    assert.equal(v.truncated, true);
    assert.equal(v.ok, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('unsigned entries (keyless copy) are counted, not failed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'giant-hard-nokey-'));
  try {
    const p = join(dir, 'state', 'audit.jsonl');
    appendAudit(p, { actor: 'copy', action: 'license-accepted' });
    const v = verifyAudit(p);
    assert.ok(v.ok);
    assert.equal(v.unsigned, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('canonicalize rejects non-JSON-representable values', () => {
  assert.throws(() => canonicalize({ a: undefined }), /non-JSON/);
  assert.throws(() => canonicalize({ a: NaN }), /non-finite/);
  assert.throws(() => canonicalize({ a: () => {} }), /non-JSON/);
  assert.equal(canonicalize({ a: null }), '{"a":null}');
});

test('import refuses contents entries targeting state/.git/node_modules', () => {
  const { dir, keys } = fullProject();
  const target = mkdtempSync(join(tmpdir(), 'giant-hard-tgt-'));
  try {
    const { bundle } = exportBundle(dir, { includeContent: true });
    bundle.sections.contents = {
      'state\\trusted-keys.json': {
        sha256: sha256('evil'), b64: Buffer.from('evil').toString('base64'),
      },
      'src\\ok.txt': {
        sha256: sha256('fine'), b64: Buffer.from('fine').toString('base64'),
      },
    };
    resign(bundle, keys.privatePem);
    const bp = join(dir, 'evil.igb.json');
    writeFileSync(bp, JSON.stringify(bundle), 'utf8');
    pinSignerKey(join(target, 'state', 'trusted-keys.json'), {
      key_id: keys.key_id, public_pem: keys.publicPem, project_id: 'iron-giant',
    });
    assert.throws(
      () => importBundle(bp, target, { confirmed: true }),
      /forbidden target path|refused/,
    );
    // the pinned keystore written by pinSignerKey survives untouched, and
    // no payload file landed
    const pinned = JSON.parse(readFileSync(join(target, 'state', 'trusted-keys.json'), 'utf8'));
    assert.equal(pinned.keys[keys.key_id].public_pem, keys.publicPem);
    assert.ok(!existsSync(join(target, 'src', 'ok.txt')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(target, { recursive: true, force: true });
  }
});

test('import refuses a grant minted for a different project', () => {
  const { dir, keys } = fullProject();
  const target = mkdtempSync(join(tmpdir(), 'giant-hard-tgt-'));
  try {
    const foreign = issueGrant(keys, {
      project_id: 'other-project', licensee: { id: 'mallory' }, rights: ['use', 'work', 'redistribute'],
    });
    const { bundle } = exportBundle(dir, {});
    bundle.sections.grant = foreign;
    resign(bundle, keys.privatePem);
    const bp = join(dir, 'foreign-grant.igb.json');
    writeFileSync(bp, JSON.stringify(bundle), 'utf8');
    pinSignerKey(join(target, 'state', 'trusted-keys.json'), {
      key_id: keys.key_id, public_pem: keys.publicPem, project_id: 'iron-giant',
    });
    assert.throws(
      () => importBundle(bp, target, { confirmed: true }),
      /for project 'other-project'/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(target, { recursive: true, force: true });
  }
});

test('checkin refuses an expired checkout token', () => {
  const dir = mkdtempSync(join(tmpdir(), 'giant-hard-tree-'));
  try {
    mkdirSync(join(dir, 'state'), { recursive: true });
    const tree = createTree({ adminId: 'nate', adminPassword: APW });
    registerTreeProject(tree, dir, { project_id: 'p1', canonical_root: dir });
    saveTree(tree, dir);
    const tok = authenticate(loadTree(dir), dir, { user_id: 'nate', password: APW });
    const co = checkout(loadTree(dir), dir, tok, 'p1', { ttlMs: -1 });
    assert.throws(() => checkin(loadTree(dir), dir, co.checkout_token), /checkout expired/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('require_2fa refuses unenrolled users instead of skipping the check', () => {
  const dir = mkdtempSync(join(tmpdir(), 'giant-hard-tree-'));
  try {
    mkdirSync(join(dir, 'state'), { recursive: true });
    const tree = createTree({ adminId: 'nate', adminPassword: APW });
    addUser(tree, { user_id: 'w1', kind: 'model', password: 'w-pw', clearance: 'admin' });
    registerTreeProject(tree, dir, {
      project_id: 'p1', canonical_root: dir, require_2fa: true,
    });
    saveTree(tree, dir);
    const tok = authenticate(loadTree(dir), dir, { user_id: 'w1', password: 'w-pw' });
    assert.throws(
      () => checkout(loadTree(dir), dir, tok, 'p1'),
      /requires two-factor enrollment/,
    );
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('secret scanner catches common token shapes', async () => {
  // Canaries are assembled dynamically so this file itself passes the
  // export-time scan it tests.
  assert.ok(scanForSecrets('aws: ' + 'AKIA' + 'IOSFODNN7EXAMPLE').length > 0);
  assert.ok(scanForSecrets('ghp_' + 'a1b2c3d4e5f6a7b8c9d0e1f2').length > 0);
  assert.ok(scanForSecrets('token=' + 'eyJhbGciOiJIUzI1NiJ9' + '.eyJzdWIiOiIxMjM0In0.' + 'dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk').length > 0);
  assert.ok(scanForSecrets('client_secret = "c2d1e4' + '-b6a8-f9c3e5d7"').length > 0);
  assert.ok(scanForSecrets('xoxb' + '-1234567890-abcdefghij').length > 0);
  assert.equal(scanForSecrets('const monkey = "bananas";').length, 0);
  // Armor envelope handling: VALID envelopes (real ciphertext) pass,
  // malformed ones are flagged - a smuggled key wrapped in fake armor is
  // exactly the escape the marker-only exemption allowed.
  const { encryptKeyPem } = await import('../src/giant-keys.mjs');
  const pk = '-----BEGIN ' + 'PRIVATE KEY-----\nreal\n-----END ' + 'PRIVATE KEY-----\n';
  const armored = encryptKeyPem(pk, 'pw-12345678');
  assert.equal(scanForSecrets(armored).length, 0);
  const armor = '-----BEGIN ' + 'IG ENCRYPTED PRIVATE KEY-----\nAAAA\n-----END ' + 'IG ENCRYPTED PRIVATE KEY-----';
  assert.ok(scanForSecrets(armor).length > 0);
  assert.ok(scanForSecrets('-----BEGIN ' + 'PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIA==\n-----END PRIVATE KEY-----').length > 0);
});

test('tierForPath: most restrictive matching rule wins', () => {
  const policy = [
    { pattern: 'v*', tier: 'public' },
    { pattern: 'vault\\**', tier: 'restricted' },
  ];
  assert.equal(tierForPath('vault\\ip.txt', policy), 'restricted');
  assert.equal(tierForPath('vault\\ip.txt', [...policy].reverse()), 'restricted');
  assert.equal(tierForPath('visible.txt', policy), 'public');
});

test('scanProjectFiles never inventories secret-shaped paths', () => {
  const dir = mkdtempSync(join(tmpdir(), 'giant-hard-scan-'));
  try {
    writeFileSync(join(dir, 'app.mjs'), 'x');
    writeFileSync(join(dir, '.env'), 'SECRET=1');
    mkdirSync(join(dir, '.ssh'), { recursive: true });
    writeFileSync(join(dir, '.ssh', 'id_rsa'), 'x');
    writeFileSync(join(dir, 'server.pem'), 'x');
    const m = scanProjectFiles(dir);
    assert.ok(m.files['app.mjs']);
    assert.ok(!m.files['.env']);
    assert.ok(!m.files['server.pem']);
    assert.ok(!Object.keys(m.files).some((r) => r.startsWith('.ssh')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('key armor: encrypted PEM round-trips and requires the passphrase', async () => {
  const { encryptKeyPem, decryptKeyPem, isEncryptedKey } = await import('../src/giant-keys.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'giant-keys-'));
  try {
    const { privatePem } = ensureProjectKeys(dir, 'iron-giant');
    const armored = encryptKeyPem(privatePem, 'correct horse');
    assert.ok(isEncryptedKey(armored));
    assert.ok(!armored.includes('BEGIN PRIVATE KEY'));
    assert.equal(decryptKeyPem(armored, 'correct horse'), privatePem);
    assert.throws(() => decryptKeyPem(armored, 'wrong horse'));
    assert.throws(() => encryptKeyPem(privatePem, 'short'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('encrypted at rest: ensureProjectKeys writes armored, loadProjectSigningKey unlocks', () => {
  const dir = mkdtempSync(join(tmpdir(), 'giant-keys-enc-'));
  try {
    mkdirSync(join(dir, 'state'), { recursive: true });
    const reg = createRegistry({ projectId: 'iron-giant', name: 'Iron Giant', root: dir });
    saveRegistry(reg, join(dir, 'state', 'registry.json'));
    ensureProjectKeys(dir, 'iron-giant', { passphrase: 'vault-pw-1' });
    const pem = readFileSync(join(dir, 'state', 'keys', 'iron-giant.ed25519.pem'), 'utf8');
    assert.ok(!pem.includes('BEGIN PRIVATE KEY'));
    // wrong pass -> distinct error state (NOT null/absent): silent
    // unsigned degradation was a real finding - it must be visible.
    assert.ok(loadProjectSigningKey(dir, { passphrase: 'nope-wrong-pw' }).error);
    // right pass (via env, like the CLI) signs
    process.env.GIANT_KEY_PASSPHRASE = 'vault-pw-1';
    try {
      const k = loadProjectSigningKey(dir);
      assert.ok(k.privatePem.includes('BEGIN PRIVATE KEY'));
      const sig = sign(null, Buffer.from('x'), k.privatePem).toString('base64');
      assert.ok(sig.length > 0);
    } finally { delete process.env.GIANT_KEY_PASSPHRASE; }
    // no pass and no env -> locked signal, dev signing degrades to unsigned
    assert.equal(loadProjectSigningKey(dir).locked, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('dev/release separation: release key signs bundles, dev key signs audit', async () => {
  const { ensureReleaseKeys, loadLicensorKeys } = await import('../src/giant-scope.mjs');
  const { dir } = fullProject();
  try {
    const dev = ensureProjectKeys(dir, 'iron-giant');
    const rel = ensureReleaseKeys(dir, 'iron-giant', { passphrase: 'release-pw-9' });
    assert.notEqual(rel.key_id, dev.key_id);
    // licensor identity = release key; unlocks only with its passphrase
    assert.throws(() => loadLicensorKeys(dir, 'iron-giant'));
    const l = loadLicensorKeys(dir, 'iron-giant', { passphrase: 'release-pw-9' });
    assert.equal(l.key_id, rel.key_id);
    // bundle attests the dev key inside signer.dev_key
    const { bundle } = exportBundle(dir, { keyPass: 'release-pw-9' });
    assert.equal(bundle.signer.key_id, rel.key_id);
    assert.equal(bundle.signer.dev_key.key_id, dev.key_id);
    // receiver pins both
    const dest = mkdtempSync(join(tmpdir(), 'giant-keys-recv-'));
    try {
      mkdirSync(join(dest, 'state'), { recursive: true });
      pinSignerKey(join(dest, 'state', 'trusted-keys.json'),
        { key_id: rel.key_id, public_pem: bundle.signer.public_pem, project_id: 'iron-giant' });
      const bp = join(dest, 'bundle.igb.json');
      writeFileSync(bp, JSON.stringify(bundle), 'utf8');
      importBundle(bp, dest, { confirmed: true });
      const trusted = JSON.parse(readFileSync(join(dest, 'state', 'trusted-keys.json'), 'utf8'));
      assert.ok(trusted.keys[dev.key_id]);
      assert.equal(trusted.keys[dev.key_id].public_pem, dev.publicPem);
    } finally { rmSync(dest, { recursive: true, force: true }); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('dev_key substitution fails signature verification (signed signer block)', async () => {
  const { dir } = fullProject();
  try {
    const { bundle } = exportBundle(dir, {});
    // Swap dev_key for an attacker key and re-deliver - the signature must
    // fail because signer.dev_key rides inside the signed payload.
    const { generateKeyPairSync, createPublicKey } = await import('node:crypto');
    const evil = generateKeyPairSync('ed25519');
    const evilPem = evil.publicKey.export({ type: 'spki', format: 'pem' });
    bundle.signer.dev_key = { key_id: 'f'.repeat(16), public_pem: evilPem };
    const dest = mkdtempSync(join(tmpdir(), 'giant-dkswap-'));
    try {
      const bp = join(dest, 'b.json');
      writeFileSync(bp, JSON.stringify(bundle), 'utf8');
      assert.throws(
        () => importBundle(bp, dest, { confirmed: true }),
        /signature verification failed|untrusted|not pinned/,
      );
    } finally { rmSync(dest, { recursive: true, force: true }); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
