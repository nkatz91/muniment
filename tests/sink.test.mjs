// sink.test.mjs - the licensing service: signature-verified anchors,
// plan-limited grant registry, holder seats enforced by max_holders.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sign, createHash, generateKeyPairSync, createPublicKey, createPrivateKey } from 'node:crypto';
import { canonicalize } from '../src/giant-scope.mjs';
import { issueGrant, registerHolder } from '../src/giant-license.mjs';
import { generateDeliveryKeypair } from '../src/giant-seal.mjs';

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const SINK = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'ig-sink.mjs');

const ed25519 = () => generateKeyPairSync('ed25519');
const pem = (k, type) => k.export({ type, format: 'pem' });

function signedAttestation({ project_id, key_id, seq, head_hash }, privatePem) {
  const att = {
    schema: 'ig-anchor/1.0', project_id, key_id, seq, head_hash,
    attested_at: new Date().toISOString(),
  };
  att.signature = sign(null, Buffer.from(canonicalize(att)), privatePem).toString('hex');
  return att;
}

// Start a sink on a random port with a temp state dir + seeded account.
async function startSink({ accounts, plans } = {}) {
  const state = mkdtempSync(join(tmpdir(), 'ig-sink-'));
  const seed = join(state, 'seed.json');
  writeFileSync(seed, JSON.stringify({ plans: plans || {}, accounts: accounts || {} }), 'utf8');
  const port = 24000 + Math.floor(Math.random() * 20000);
  const proc = spawn(process.execPath, [SINK, '--port', String(port), '--state', state, '--seed', seed],
    { stdio: 'pipe' });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`${base}/health`); if (r.ok) break; }
    catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  return { base, state, proc, stop: () => proc.kill() };
}

const post = async (base, path, body) => {
  const res = await fetch(base + path, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

test('sink: anchors verify signatures and refuse rollback', async () => {
  const { publicKey, privateKey } = ed25519();
  const pubPem = pem(publicKey, 'spki');
  const privPem = pem(privateKey, 'pkcs8');
  const sink = await startSink({
    accounts: { 'proj-a': { plan: 'deliverable', public_pem: pubPem } },
  });
  try {
    const kid = sha256(pubPem).slice(0, 16);
    const a1 = signedAttestation({ project_id: 'proj-a', key_id: kid, seq: 5, head_hash: 'a'.repeat(64) }, privPem);
    assert.equal((await post(sink.base, '/anchor', a1)).body.ok, true);
    // unknown signer -> refuse
    const evil = signedAttestation({ project_id: 'proj-a', key_id: 'x'.repeat(16), seq: 6, head_hash: 'b'.repeat(64) }, pem(ed25519().privateKey, 'pkcs8'));
    assert.equal((await post(sink.base, '/anchor', evil)).status, 403);
    // rollback -> 409
    const back = signedAttestation({ project_id: 'proj-a', key_id: kid, seq: 3, head_hash: 'c'.repeat(64) }, privPem);
    assert.equal((await post(sink.base, '/anchor', back)).status, 409);
    // same seq, different hash -> diverged history
    const diverged = signedAttestation({ project_id: 'proj-a', key_id: kid, seq: 5, head_hash: 'd'.repeat(64) }, privPem);
    assert.equal((await post(sink.base, '/anchor', diverged)).status, 409);
    // replay same attestation -> idempotent ok
    const replay = await post(sink.base, '/anchor', a1);
    assert.equal(replay.body.ok, true);
    assert.equal(replay.body.replay, true);
    // unknown project -> refuse
    const unknown = signedAttestation({ project_id: 'ghost', key_id: kid, seq: 1, head_hash: 'e'.repeat(64) }, privPem);
    assert.equal((await post(sink.base, '/anchor', unknown)).status, 403);
  } finally { sink.stop(); rmSync(sink.state, { recursive: true, force: true }); }
});

test('sink: grant publish enforces plan limits; holders capped by max_holders', async () => {
  const { publicKey, privateKey } = ed25519();
  const licPub = pem(publicKey, 'spki');
  const licPriv = pem(privateKey, 'pkcs8');
  const licId = sha256(licPub).slice(0, 16);
  const sink = await startSink({
    plans: { tiny: { max_grants: 1, max_holders_per_grant: 2, max_seats_total: 3 } },
    accounts: { 'proj-a': { plan: 'tiny', public_pem: licPub } },
  });
  try {
    const d1 = generateDeliveryKeypair();
    const hk = ed25519();
    const holderPriv = pem(hk.privateKey, 'pkcs8');
    const holderPub = pem(hk.publicKey, 'spki');
    const grant = issueGrant({ privatePem: licPriv, key_id: licId }, {
      project_id: 'proj-a',
      licensee: { id: 'acme', delivery_pubkey: d1.publicPem, holder_pubkey: holderPub },
      max_holders: 2,
    });
    // publish + enforce plan
    assert.equal((await post(sink.base, '/grant', grant)).body.ok, true);
    // second distinct grant exceeds tiny.max_grants=1
    const g2 = issueGrant({ privatePem: licPriv, key_id: licId }, {
      project_id: 'proj-a', licensee: { id: 'other', delivery_pubkey: generateDeliveryKeypair().publicPem },
    });
    const r2 = await post(sink.base, '/grant', g2);
    assert.equal(r2.status, 403);
    assert.match(r2.body.reason, /active grants/);
    // register seat 1 (holder signs with its Ed25519 identity key)
    const hreg = (id, priv = holderPriv, pub = holderPub) => {
      const reg = {
        schema: 'ig-register/1.0',
        project_id: 'proj-a', serial: grant.serial, holder_id: id,
        holder_pubkey: pub, attested_at: new Date().toISOString(),
      };
      reg.signature = sign(null, Buffer.from(canonicalize(reg)), priv).toString('hex');
      return reg;
    };
    const s1 = await post(sink.base, '/register', hreg('acme@machine-a'));
    assert.equal(s1.body.ok, true);
    assert.equal(s1.body.seat, 1);
    // replay same copy -> idempotent, still seat 1
    const rep = await post(sink.base, '/register', hreg('acme@machine-a'));
    assert.equal(rep.body.seat, 1);
    // second machine, same holder credential -> seat 2
    assert.equal((await post(sink.base, '/register', hreg('acme@machine-b'))).body.seat, 2);
    // third -> cap refused, no receipt
    const s3 = await post(sink.base, '/register', hreg('acme@machine-c'));
    assert.equal(s3.status, 403);
    assert.match(s3.body.reason, /seat cap/);
    // wrong holder key -> refused (grant-bound identity)
    const bad = ed25519();
    const wrong = hreg('acme@machine-d', pem(bad.privateKey, 'pkcs8'), pem(bad.publicKey, 'spki'));
    assert.equal((await post(sink.base, '/register', wrong)).status, 403);
    // grant lookup shows 2 seats
    const g = await (await fetch(`${sink.base}/grant/${grant.serial}`)).json();
    assert.equal(g.holders.length, 2);
  } finally { sink.stop(); rmSync(sink.state, { recursive: true, force: true }); }
});

test('sink: registerHolder client writes receipt + audits', async () => {
  const { publicKey, privateKey } = ed25519();
  const licPub = pem(publicKey, 'spki');
  const licPriv = pem(privateKey, 'pkcs8');
  const licId = sha256(licPub).slice(0, 16);
  const sink = await startSink({
    accounts: { 'proj-a': { plan: 'deliverable', public_pem: licPub } },
  });
  const holder = mkdtempSync(join(tmpdir(), 'ig-holder-'));
  try {
    const hk = ed25519();
    const holderPriv = pem(hk.privateKey, 'pkcs8');
    const holderPub = pem(hk.publicKey, 'spki');
    const grant = issueGrant({ privatePem: licPriv, key_id: licId }, {
      project_id: 'proj-a',
      licensee: { id: 'acme', delivery_pubkey: generateDeliveryKeypair().publicPem, holder_pubkey: holderPub },
      max_holders: 1, registry_url: sink.base,
    });
    assert.equal((await post(sink.base, '/grant', grant)).body.ok, true);
    mkdirSync(join(holder, 'state'), { recursive: true });
    const r = await registerHolder(holder, grant, holderPriv);
    assert.equal(r.ok, true);
    assert.equal(r.seat, 1);
    assert.ok(existsSyncFile(join(holder, 'state', 'registry-receipt.json')));
    // second registration from a different copy -> refused (cap 1)
    const holder2 = mkdtempSync(join(tmpdir(), 'ig-holder2-'));
    try {
      mkdirSync(join(holder2, 'state'), { recursive: true });
      const r2 = await registerHolder(holder2, grant, holderPriv, { holder_id: 'acme@machine-b' });
      assert.equal(r2.ok, false);
      assert.match(r2.reason, /seat cap|409/);
    } finally { rmSync(holder2, { recursive: true, force: true }); }
  } finally { sink.stop(); rmSync(sink.state, { recursive: true, force: true }); rmSync(holder, { recursive: true, force: true }); }
});

const existsSyncFile = (p) => { try { readFileSync(p); return true; } catch { return false; } };
