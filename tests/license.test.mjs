import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import {
  issueGrant, verifyGrantSignature, grantStatus, assertGrant,
  loadLicense,
} from '../src/giant-license.mjs';
import { exportBundle, importBundle, pinSignerKey } from '../src/giant-bundle.mjs';
import { generateDeliveryKeypair, isSealed } from '../src/giant-seal.mjs';
import { ensureProjectKeys } from '../src/giant-scope.mjs';
import { createRegistry, saveRegistry } from '../src/giant-identity.mjs';
import { verifyAudit } from '../src/giant-audit.mjs';

function keys() {
  return generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

function projDir() {
  const dir = mkdtempSync(join(tmpdir(), 'giant-lic-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  mkdirSync(join(dir, 'state', 'keys'), { recursive: true });
  mkdirSync(join(dir, 'docs'), { recursive: true });
  const reg = createRegistry({ projectId: 'lic-proj', name: 'Lic Proj', root: dir });
  saveRegistry(reg, join(dir, 'state', 'registry.json'));
  const { privatePem } = ensureProjectKeys(dir, 'lic-proj');
  return { dir, reg, privatePem };
}

test('grant: issue, sign, verify; serial is unique per issue', () => {
  const { publicKey, privateKey } = keys();
  const g1 = issueGrant({ privatePem: privateKey, key_id: 'k1' },
    { project_id: 'p', licensee: { id: 'client-a' } });
  const g2 = issueGrant({ privatePem: privateKey, key_id: 'k1' },
    { project_id: 'p', licensee: { id: 'client-a' } });
  assert.ok(verifyGrantSignature(g1, publicKey));
  assert.notEqual(g1.grant_id, g2.grant_id);
  assert.notEqual(g1.serial, g2.serial);
  assert.deepEqual(g1.rights, ['use', 'work']);
  assert.equal(g1.max_holders, 1);
  // wrong key fails
  const { publicKey: other } = keys();
  assert.equal(verifyGrantSignature(g1, other), false);
});

test('grant: expired and wrong-right are refused', () => {
  const { publicKey, privateKey } = keys();
  const dead = issueGrant({ privatePem: privateKey, key_id: 'k1' },
    { project_id: 'p', licensee: { id: 'c' }, ttl_ms: -1000 });
  assert.equal(grantStatus(dead).live, false);
  assert.throws(() => assertGrant(dead, publicKey, { right: 'use' }), /not live/);
  const g = issueGrant({ privatePem: privateKey, key_id: 'k1' },
    { project_id: 'p', licensee: { id: 'c' } });
  assert.throws(() => assertGrant(g, publicKey, { right: 'redistribute' }), /does not include/);
});

test('bundle: licensed export embeds grant; import records acceptance', () => {
  const { dir, privatePem } = projDir();
  const target = mkdtempSync(join(tmpdir(), 'giant-lic-t-'));
  try {
    const { key_id, publicPem } = ensureProjectKeys(dir, 'lic-proj');
    const grant = issueGrant({ privatePem, key_id },
      { project_id: 'lic-proj', licensee: { id: 'client-x', key_id: 'cx' } });
    const { bundle } = exportBundle(dir, { license: grant });
    const bp = join(dir, 'out.igb.json');
    writeFileSync(bp, JSON.stringify(bundle));

    const tkeys = join(target, 'state', 'trusted-keys.json');
    pinSignerKey(tkeys, { key_id, public_pem: publicPem, project_id: 'lic-proj' });
    const gate = importBundle(bp, target, { confirmed: false });
    assert.equal(gate.requires_confirmation, true);
    assert.equal(gate.license.serial, grant.serial);

    const res = importBundle(bp, target, { confirmed: true });
    assert.equal(res.recovery.license.serial, grant.serial);
    assert.equal(res.recovery.license.accepted, true);
    const lic = loadLicense(target);
    assert.equal(lic.grant.serial, grant.serial);
    assert.ok(verifyAudit(join(target, 'state', 'audit.jsonl')).ok);
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(target, { recursive: true, force: true }); }
});

test('sealed bundle opens only for the licensee delivery key', () => {
  const { dir, privatePem } = projDir();
  const target = mkdtempSync(join(tmpdir(), 'giant-lic-s-'));
  try {
    writeFileSync(join(dir, 'payload.txt'), 'proprietary deliverable');
    const { key_id, publicPem } = ensureProjectKeys(dir, 'lic-proj');
    const delivery = generateDeliveryKeypair();
    const wrongKey = generateDeliveryKeypair();
    const grant = issueGrant({ privatePem, key_id },
      { project_id: 'lic-proj', licensee: { id: 'client-x', delivery_pubkey: delivery.publicPem } });
    const { bundle } = exportBundle(dir, { includeContent: true, license: grant });
    assert.ok(isSealed(bundle.sections.contents));
    // ciphertext: the plaintext never appears anywhere in the bundle text
    assert.ok(!JSON.stringify(bundle).includes('proprietary deliverable'));
    const bp = join(dir, 'sealed.igb.json');
    writeFileSync(bp, JSON.stringify(bundle));
    pinSignerKey(join(target, 'state', 'trusted-keys.json'),
      { key_id, public_pem: publicPem, project_id: 'lic-proj' });
    // no key -> refused; wrong key -> refused; right key -> restores
    assert.throws(() => importBundle(bp, target, { confirmed: true }), /sealed to the licensee/);
    assert.throws(() => importBundle(bp, target,
      { confirmed: true, deliveryPrivatePem: wrongKey.privatePem }), /decryption failed|ECDH/);
    const res = importBundle(bp, target,
      { confirmed: true, deliveryPrivatePem: delivery.privatePem });
    assert.equal(res.recovery.files_restored >= 1, true);
    assert.equal(readFileSync(join(target, 'payload.txt'), 'utf8'), 'proprietary deliverable');
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(target, { recursive: true, force: true }); }
});

test('licensed copy without redistribute cannot re-export', () => {
  const { dir, privatePem } = projDir();
  const target = mkdtempSync(join(tmpdir(), 'giant-lic-t2-'));
  try {
    const { key_id, publicPem } = ensureProjectKeys(dir, 'lic-proj');
    const grant = issueGrant({ privatePem, key_id },
      { project_id: 'lic-proj', licensee: { id: 'client-x' } });
    const { bundle } = exportBundle(dir, { license: grant });
    const bp = join(dir, 'out2.igb.json');
    writeFileSync(bp, JSON.stringify(bundle));
    pinSignerKey(join(target, 'state', 'trusted-keys.json'),
      { key_id, public_pem: publicPem, project_id: 'lic-proj' });
    importBundle(bp, target, { confirmed: true });
    // the licensed copy holds state/license.json -> export must refuse
    assert.throws(() => exportBundle(target), /right 'redistribute'/);
    // owner copy (no license.json) still exports fine
    assert.doesNotThrow(() => exportBundle(dir));
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(target, { recursive: true, force: true }); }
});
