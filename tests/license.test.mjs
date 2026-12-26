import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import {
  issueGrant, verifyGrantSignature, grantStatus, assertGrant,
  loadLicense, subscriptionStatus, activatePurchase, reverifySubscription, recordPurchase, purchasedCapacity, loadPurchase,
} from '../src/qtr-license.mjs';
import { appendAudit } from '../src/qtr-audit.mjs';
import { createServer } from 'node:http';
import { exportBundle, importBundle, pinSignerKey } from '../src/qtr-bundle.mjs';
import { generateDeliveryKeypair, isSealed } from '../src/qtr-seal.mjs';
import { ensureProjectKeys } from '../src/qtr-scope.mjs';
import { createRegistry, saveRegistry } from '../src/qtr-identity.mjs';
import { verifyAudit } from '../src/qtr-audit.mjs';

function keys() {
  return generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

function projDir() {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-lic-'));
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
  const target = mkdtempSync(join(tmpdir(), 'qtr-lic-t-'));
  try {
    const { key_id, publicPem } = ensureProjectKeys(dir, 'lic-proj');
    const grant = issueGrant({ privatePem, key_id },
      { project_id: 'lic-proj', licensee: { id: 'client-x', key_id: 'cx' } });
    const { bundle } = exportBundle(dir, { license: grant });
    const bp = join(dir, 'out.qtb.json');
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
  const target = mkdtempSync(join(tmpdir(), 'qtr-lic-s-'));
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
    const bp = join(dir, 'sealed.qtb.json');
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
  const target = mkdtempSync(join(tmpdir(), 'qtr-lic-t2-'));
  try {
    const { key_id, publicPem } = ensureProjectKeys(dir, 'lic-proj');
    const grant = issueGrant({ privatePem, key_id },
      { project_id: 'lic-proj', licensee: { id: 'client-x' } });
    const { bundle } = exportBundle(dir, { license: grant });
    const bp = join(dir, 'out2.qtb.json');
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

const SERIAL = 'qtl_0123abcd-4567cdef-89ab0123';

test('plan status: local offline, verified annual, offline re-check keeps it, expiry and cancel', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-plan-'));
  mkdirSync(join(dir, 'state'));
  let reply;
  const issuer = createServer((req, res) => res.end(JSON.stringify(reply)));
  await new Promise((r) => issuer.listen(0, '127.0.0.1', r));
  const registry = `http://127.0.0.1:${issuer.address().port}`;
  const offline = { registry: 'http://127.0.0.1:1' };
  const later = (days) => new Date(Date.now() + days * 86400000).toISOString();
  const issued = (extra) => ({
    status: 'issued', serial: SERIAL, txn_id: 'txn_t', subscription_status: 'active', verify_by: later(370),
    entitlements: { plan: 'pro', interval: 'year', seats: 1, projects: 0, pro: true, solo: false }, ...extra,
  });
  try {
    assert.deepEqual([subscriptionStatus(dir).plan, subscriptionStatus(dir).active], ['local', false]);
    await assert.rejects(activatePurchase(dir, 'qtl_nope', offline), /serial must look like/);
    const unverified = await activatePurchase(dir, SERIAL, offline);
    assert.equal(unverified.purchase.verified, false);
    assert.equal(subscriptionStatus(dir).active, false);

    reply = issued({ serial: 'qtl_ffffffff-ffffffff-ffffffff' });
    await assert.rejects(activatePurchase(dir, SERIAL, { registry }), /did not confirm/);
    reply = issued({ status: 'unknown' });
    await assert.rejects(activatePurchase(dir, SERIAL, { registry }), /did not confirm/);
    assert.equal(subscriptionStatus(dir).subscribed, false);

    reply = issued();
    await activatePurchase(dir, SERIAL.toUpperCase(), { registry });
    let s = subscriptionStatus(dir);
    assert.deepEqual([s.plan, s.interval, s.status, s.active, s.stale], ['pro', 'year', 'active', true, false]);
    await activatePurchase(dir, SERIAL, offline);
    assert.equal(subscriptionStatus(dir).active, true);

    reply = issued({ verify_by: later(-1) });
    await activatePurchase(dir, SERIAL, { registry });
    assert.deepEqual([subscriptionStatus(dir).stale, subscriptionStatus(dir).active], [true, false]);
    reply = issued({ verify_by: 'not-a-date' });
    await reverifySubscription(dir, { registry });
    assert.equal(subscriptionStatus(dir).active, false);
    reply = issued({ subscription_status: 'canceled' });
    s = await reverifySubscription(dir, { registry });
    assert.deepEqual([s.status, s.active], ['canceled', false]);
    reply = issued();
    assert.equal((await reverifySubscription(dir, { registry })).active, true);

    assert.equal(purchasedCapacity(dir).seats, 1);
    assert.equal(JSON.parse(readFileSync(join(dir, 'state', 'purchases.json'), 'utf8')).activations.length, 1);
    assert.ok(!readFileSync(join(dir, 'state', 'audit.jsonl'), 'utf8').includes(SERIAL));

    // another serial that cannot be checked does not displace the verified one
    await activatePurchase(dir, 'qtl_99999999-99999999-99999999', offline);
    assert.equal(loadPurchase(dir).serial, SERIAL);
    // Pro without a confirmed status is never active
    recordPurchase(dir, { serial: SERIAL, verified: true, entitlements: { pro: true, seats: 1 } });
    assert.equal(subscriptionStatus(dir).active, false);

    // bearer serials never travel, even from older unmasked audit entries
    saveRegistry(createRegistry({ projectId: 'plan-proj', name: 'P', root: dir }), join(dir, 'state', 'registry.json'));
    appendAudit(join(dir, 'state', 'audit.jsonl'), { actor: 'licensor', action: 'purchase-activated', target: SERIAL });
    for (const options of [{}, { working: true }]) assert.ok(!exportBundle(dir, options).text.includes(SERIAL));
    assert.ok(readFileSync(join(dir, 'state', 'audit.jsonl'), 'utf8').includes(SERIAL));
  } finally {
    await new Promise((r) => issuer.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('legacy purchased capacity is retained', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-legacy-'));
  mkdirSync(join(dir, 'state'));
  try {
    recordPurchase(dir, { serial: SERIAL, verified: true, entitlements: { solo: true, seats: 1, projects: 3 } });
    recordPurchase(dir, { serial: 'qtl_11111111-22222222-33333333', verified: true, entitlements: { seats: 0, projects: 10 } });
    assert.deepEqual([purchasedCapacity(dir).seats, purchasedCapacity(dir).projects], [1, 13]);
    const s = subscriptionStatus(dir);
    assert.deepEqual([s.plan, s.active, s.interval], ['solo', true, 'month']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('unverified history cannot set capacity; corroboration must match the same legacy purchase', t => {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-history-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'state'));
  const ledger = join(dir, 'state', 'purchases.json');
  const saved = join(dir, 'state', 'purchase.json');
  const old = { serial: SERIAL, activated_at: new Date().toISOString(), entitlements: { solo: true, seats: 1, projects: 3, subscription_status: 'active' } };
  const write = entries => writeFileSync(ledger, JSON.stringify({ activations: entries }));
  const check = (plan, active, seats, projects) => {
    const s = subscriptionStatus(dir), c = purchasedCapacity(dir);
    assert.deepEqual([s.plan, s.active, c.seats, c.projects], [plan, active, seats, projects]);
  };
  write([old]);
  check('local', false, 0, 0);
  writeFileSync(saved, JSON.stringify({ ...old, verified: false }));
  const original = [ledger, saved].map(f => readFileSync(f));
  check('local', false, 0, 0);
  assert.equal(subscriptionStatus(dir).status, 'unverified');
  assert.equal(recordPurchase(dir, { serial: SERIAL }).verified, false);
  assert.deepEqual([ledger, saved].map(f => readFileSync(f)), original);
  writeFileSync(saved, JSON.stringify({ ...old, verified: true, serial: 'qtl_11111111-22222222-33333333' }));
  check('local', false, 0, 0);
  writeFileSync(saved, JSON.stringify({ ...old, verified: true }));
  check('solo', true, 1, 3);
  write([{ ...old, verify_by: '2000-01-01T00:00:00Z' }]);
  check('local', false, 0, 0);
  write([{ ...old, entitlements: { ...old.entitlements, subscription_status: 'canceled' } }]);
  check('local', false, 0, 0);
  write([{ ...old, verified: false }]);
  check('local', false, 0, 0);
  write([{ ...old, verified: true, verify_by: '2000-01-01T00:00:00Z' }]);
  check('solo', false, 0, 0);
  write([{ ...old, verified: true, entitlements: { ...old.entitlements, subscription_status: 'canceled' } }]);
  check('solo', false, 0, 0);
  write([{ ...old, verified: true }, { ...old, serial: 'qtl_11111111-22222222-33333333' }]);
  check('solo', true, 1, 3);
});
