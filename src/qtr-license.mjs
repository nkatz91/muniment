// qtr-license.mjs - serialized license grants. A grant is a signed,
// recipient-bound license record: who issued it, to whom, what rights,
// how many holders, and when it dies. Grants travel inside bundles and
// are accepted at import time (the accept ceremony writes state/license.json
// + an audit entry binding the licensee).
//
// Enforcement model (honest): a grant governs the PRODUCT's cooperation -
// tree access, export, serving. It cannot physically stop a party holding
// plaintext; it makes every grant serialized, attributable, and auditable.

import { createHash, sign, verify, randomBytes, createPublicKey, createPrivateKey } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { hostname } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { canonicalize, loadProjectSigningKey } from './qtr-scope.mjs';
import { appendAudit } from './qtr-audit.mjs';

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const auditPath = (root) => join(root, 'state', 'audit.jsonl');

function fail(message) {
  throw new Error(`qtr-license: ${message}`);
}

// ---- grant issuance --------------------------------------------------------

export const GRANT_RIGHTS = ['use', 'work', 'export', 'redistribute'];

// issueGrant: produce a signed license grant.
//   licensee: {id, key_id?} - who this is licensed TO (key-bound when known)
//   rights:   subset of GRANT_RIGHTS; defaults to use+work only
//   max_holders: concurrent holders allowed (1 = exclusive/single-seat)
//   ttl_ms | expires_at: lifetime; null = perpetual
export function issueGrant({ privatePem, key_id }, {
  project_id, licensee, rights = ['use', 'work'], max_holders = 1,
  ttl_ms = null, expires_at = null, registry_url = null, pack_serial = null,
}) {
  if (!project_id) fail('project_id required');
  if (!licensee || !licensee.id) fail('licensee.id required');
  for (const r of rights)
    if (!GRANT_RIGHTS.includes(r)) fail(`unknown right '${r}'`);
  if (expires_at != null && Number.isNaN(Date.parse(expires_at)))
    fail(`unparseable expires_at '${expires_at}'`);
  const issued_at = new Date().toISOString();
  const grant = {
    grant_id: `qtg_${randomBytes(8).toString('hex')}`,
    project_id,
    licensor: key_id,
    licensee: {
      id: licensee.id, key_id: licensee.key_id || null,
      delivery_pubkey: licensee.delivery_pubkey || null,
      // Ed25519 holder identity - delivery_pubkey (x25519) seals the
      // payload but cannot sign; holder_pubkey is the registry credential.
      holder_pubkey: licensee.holder_pubkey || null,
    },
    rights: [...new Set(rights)],
    max_holders,
    registry_url,
    // Purchase serial from quittary.dev activation - chains a paid pack to
    // every traveler minted under it. null for unlicensed/dev trees.
    pack_serial,
    issued_at,
    expires_at: expires_at || (ttl_ms ? new Date(Date.now() + ttl_ms).toISOString() : null),
  };
  grant.serial = sha256(`${grant.grant_id}|${key_id}|${licensee.id}|${issued_at}`).slice(0, 16);
  grant.signature = sign(null, Buffer.from(canonicalize(grant)), privatePem).toString('hex');
  return grant;
}

// ---- verification ----------------------------------------------------------

export function verifyGrantSignature(grant, publicPem) {
  const { signature, ...unsigned } = grant;
  return verify(null, Buffer.from(canonicalize(unsigned)), publicPem, Buffer.from(signature, 'hex'));
}

export function grantStatus(grant, at = Date.now()) {
  if (!grant) return { live: false, reason: 'no grant' };
  if (grant.expires_at) {
    const exp = Date.parse(grant.expires_at);
    if (Number.isNaN(exp)) return { live: false, reason: 'unparseable expires_at' };
    if (at > exp) return { live: false, reason: `expired ${grant.expires_at}` };
  }
  return { live: true };
}

// Does this licensee hold a live grant permitting `right`?
export function assertGrant(grant, publicPem, { right = 'use', at = Date.now() } = {}) {
  if (!verifyGrantSignature(grant, publicPem)) fail('grant signature invalid - forged or corrupted');
  const st = grantStatus(grant, at);
  if (!st.live) fail(`license not live: ${st.reason}`);
  if (right && !grant.rights.includes(right)) fail(`license does not include right '${right}'`);
  return true;
}

// ---- acceptance + enforcement on an imported copy --------------------------

const LICENSE_PATH = 'state/license.json';

// Recorded acceptance of a grant on a receiving copy. The equivalent of a
// countersignature: licensee id + key binding + timestamp enter the audit
// chain, producing attributable evidence of who accepted what, when.
export function recordAcceptance(root, grant, { accepted_by = null } = {}) {
  const lic = {
    grant,
    accepted_at: new Date().toISOString(),
    accepted_by: accepted_by || grant.licensee.id,
  };
  writeFileSync(join(root, LICENSE_PATH), JSON.stringify(lic, null, 2) + '\n', 'utf8');
  appendAudit(auditPath(root), {
    actor: lic.accepted_by, action: 'license-accepted',
    target: `${grant.project_id}:${grant.serial}`,
    signingKey: loadProjectSigningKey(root),
  });
  return lic;
}

export function loadLicense(root) {
  const p = join(root, LICENSE_PATH);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
}

// ---- seller-side purchase activation ---------------------------------------
// qtr activate records a quittary.dev pack serial on the licensor's tree.
// This is bookkeeping, not gating: the serial rides inside signed grants
// (pack_serial) so every traveler chains back to a purchase. Distinct from
// license.json, which is the RECEIVED grant on a buyer's copy.

const PURCHASE_PATH = 'state/purchase.json';
const PURCHASES_PATH = 'state/purchases.json';

const SERIAL_RE = /^qtl_[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{8}$/;
// Serials are bearer secrets: logs and screens show the last four at most.
export const maskSerial = (serial) => (serial ? `qtl_…${String(serial).slice(-4)}` : null);

function readLedger(root) {
  const pp = join(root, PURCHASES_PATH);
  return existsSync(pp) ? JSON.parse(readFileSync(pp, 'utf8')) : { schema: 'qtr-purchases/1.0', activations: [] };
}

export function recordPurchase(root, { serial, verified = false, txn_id = null, entitlements = null, verify_by = null }) {
  const ledger = readLedger(root);
  const known = ledger.activations.find((a) => a.serial === serial);
  const now = new Date().toISOString();
  // A failed re-check never replaces what is already on record.
  if (known && !verified) return { schema: 'qtr-purchase/1.0', ...known, verified: known.verified === true };
  const p = {
    schema: 'qtr-purchase/1.0',
    serial, verified, txn_id,
    entitlements: entitlements || null,
    // verify_by is encoded at purchase time (billing-period end + grace
    // from the issuer, or activation + 35d fallback). null = permanent.
    verify_by: verify_by || (entitlements?.solo || entitlements?.pro
      ? new Date(Date.now() + SUBSCRIPTION_MAX_AGE_MS).toISOString() : null),
    activated_at: known?.activated_at || now,
    ...(verified ? { verified_at: now } : {}),
  };
  // An offline entry for another serial must not displace a verified purchase.
  if (verified || !loadPurchase(root)?.verified)
    writeFileSync(join(root, PURCHASE_PATH), JSON.stringify(p, null, 2) + '\n', 'utf8');
  // Cumulative ledger, one entry per serial: a verified re-activation
  // replaces its entry, so capacity is never counted twice.
  const { schema, ...entry } = p;
  ledger.activations = [...ledger.activations.filter((a) => a.serial !== serial), entry];
  writeFileSync(join(root, PURCHASES_PATH), JSON.stringify(ledger, null, 2) + '\n', 'utf8');
  appendAudit(auditPath(root), {
    actor: 'licensor', action: 'purchase-activated', target: maskSerial(serial),
    signingKey: loadProjectSigningKey(root),
  });
  return p;
}

async function fetchLicense(registry, serial) {
  return fetch(`${registry.replace(/\/$/, '')}/api/license?serial=${encodeURIComponent(serial)}`,
    { signal: AbortSignal.timeout(5000), redirect: 'error' });
}

function issuedRecord(d, serial) {
  if (d?.status !== 'issued' || String(d.serial).toLowerCase() !== serial)
    fail('verify endpoint did not confirm this serial');
  const entitlements = d.subscription_status
    ? { ...(d.entitlements || {}), subscription_status: d.subscription_status }
    : d.entitlements ?? null;
  return { serial, verified: true, txn_id: d.txn_id ?? null, entitlements, verify_by: d.verify_by ?? null };
}

// Explicit, user-initiated: verify a purchased serial and record it. An
// unreachable issuer records it unverified - never as an active plan.
export async function activatePurchase(root, serial, { registry = 'https://quittary.dev' } = {}) {
  const id = String(serial || '').trim().toLowerCase();
  if (!SERIAL_RE.test(id)) fail('serial must look like qtl_xxxxxxxx-xxxxxxxx-xxxxxxxx');
  let data = null, note = null;
  try {
    const res = await fetchLicense(registry, id);
    if (res.ok) data = await res.json();
    else if (res.status === 404) note = 404;
    else note = `verify endpoint returned HTTP ${res.status}`;
  } catch { note = 'verify endpoint unreachable - recorded unverified'; }
  if (note === 404) fail('serial not recognized - check the code from your purchase email/page');
  const purchase = recordPurchase(root, data ? issuedRecord(data, id) : { serial: id });
  return { purchase, note };
}

export function loadPurchase(root) {
  const p = join(root, PURCHASE_PATH);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
}

// Plan status from recorded purchases. Local use needs no purchase; a record
// is re-checked only on request (`qtr reverify` or the dashboard).
export const SUBSCRIPTION_MAX_AGE_MS = 35 * 24 * 3600 * 1000;

// A legacy ledger can lack the verification flag. Only accept a verified
// companion record for that same serial, never an unrelated recent purchase.
function planEntries(root) {
  const entries = readLedger(root).activations || [];
  const legacy = entries.some(a => a.verified === undefined && a.entitlements && !a.entitlements.pro);
  let saved;
  if (legacy) {
    try { saved = loadPurchase(root); } catch { /* no corroboration */ }
  }
  return entries.map(a => {
    if (a.verified === undefined && a.entitlements && !a.entitlements.pro && saved?.verified === true
        && a.serial && a.serial === saved.serial && a.activated_at && a.activated_at === saved.activated_at
        && (a.verify_by ?? null) === (saved.verify_by ?? null)
        && isDeepStrictEqual(a.entitlements, saved.entitlements)) return saved;
    return a;
  });
}

function subscriptionView(a) {
  const e = a.entitlements;
  const verified_at = a.verified_at || a.activated_at;
  const verify_by = a.verify_by || null;
  // Legacy records fall back to activation + 35d; an unreadable date is stale.
  const expiry = verify_by ? Date.parse(verify_by) : Date.parse(verified_at) + SUBSCRIPTION_MAX_AGE_MS;
  const stale = !(Date.now() <= expiry);
  const status = e.subscription_status || 'active';
  return {
    subscribed: true, status, serial: a.serial, verified_at, verify_by, stale,
    plan: e.pro ? 'pro' : 'solo', interval: e.interval || (e.pro ? null : 'month'),
    active: a.verified === true && status === 'active' && !stale && (!e.pro || !!e.subscription_status),
  };
}

export function subscriptionStatus(root) {
  // Latest subscription-bearing activation wins, unless another is still active.
  const entries = planEntries(root).filter(a => a.entitlements?.solo || a.entitlements?.pro).reverse();
  const confirmed = entries.filter(a => a.verified === true).map(subscriptionView);
  // Keep the reference for an explicit re-check. The dashboard masks it.
  return confirmed.find(s => s.active) || confirmed[0] || {
    subscribed: false, status: entries.length ? 'unverified' : 'none', serial: entries[0]?.serial || null,
    verified_at: null, verify_by: null, stale: false, plan: 'local', interval: null, active: false,
  };
}

// One-click re-verification: hits /api/license with the stored serial and
// rewrites the ledger entry. Explicit user-initiated network call - same
// class as `qtr activate`.
export async function reverifySubscription(root, { registry = 'https://quittary.dev' } = {}) {
  const serial = subscriptionStatus(root).serial || loadPurchase(root)?.serial;
  if (!serial) fail('no subscription on record - activate a serial first');
  const res = await fetchLicense(registry, serial);
  if (!res.ok) fail(`verify endpoint returned HTTP ${res.status}`);
  recordPurchase(root, issuedRecord(await res.json(), serial.toLowerCase()));
  appendAudit(auditPath(root), {
    actor: 'licensor', action: 'purchase-reverified', target: maskSerial(serial),
    signingKey: loadProjectSigningKey(root),
  });
  return subscriptionStatus(root);
}

// Count verified add-ons and currently active subscriptions only.
// The vendor-signed org grant (state/org-grant.json) still wins when
// present - this is the cooperative path for self-declared capacity.
export function purchasedCapacity(root) {
  const cap = { seats: 0, projects: 0, packs: 0, solo: false };
  for (const a of planEntries(root)) {
    if (a.verified !== true) continue;
    const e = a.entitlements || {};
    if ((e.solo || e.pro) && !subscriptionView(a).active) continue;
    cap.seats += e.seats || 0;
    cap.projects += e.projects || 0;
    cap.packs += e.packs || 0;
    if (e.solo) cap.solo = true;
  }
  return cap;
}

// Register this copy as a holder of an accepted grant. The holder signs
// with the delivery key the payload was sealed to - possession IS the
// credential. The sink enforces max_holders; a refused or unreachable
// registry means the copy runs unattested (receipt absent), not bricked.
export async function registerHolder(root, grant, holderPrivatePem, { holder_id = null } = {}) {
  if (!grant || !grant.registry_url) fail('grant has no registry_url');
  if (!holderPrivatePem) fail('holder private key required');
  const holderPub = createPublicKey(createPrivateKey(holderPrivatePem))
    .export({ type: 'spki', format: 'pem' });
  // The holder key must be the one the grant names - registering under a
  // different key nominally 'succeeds' but attests nothing.
  if (grant.licensee.holder_pubkey && grant.licensee.holder_pubkey !== holderPub)
    fail('holder key does not match grant.licensee.holder_pubkey');
  const reg = {
    schema: 'qtr-register/1.0',
    project_id: grant.project_id, serial: grant.serial,
    // holder_id names THIS copy: machines sharing the licensee identity
    // claim separate seats.
    holder_id: holder_id || `${grant.licensee.id}@${hostname().toLowerCase()}`,
    holder_pubkey: holderPub,
    attested_at: new Date().toISOString(),
  };
  reg.signature = sign(null, Buffer.from(canonicalize(reg)), holderPrivatePem).toString('hex');
  const res = await fetch(`${grant.registry_url.replace(/\/$/, '')}/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(reg),
  });
  const r = await res.json();
  if (!res.ok || !r.ok) return { ok: false, reason: r.reason || `HTTP ${res.status}` };
  writeFileSync(join(root, 'state', 'registry-receipt.json'),
    JSON.stringify(r.receipt, null, 2) + '\n', 'utf8');
  try {
    appendAudit(auditPath(root), {
      actor: grant.licensee.id, action: 'holder-registered',
      target: `${grant.project_id}:${grant.serial}:seat${r.seat}`,
      signingKey: loadProjectSigningKey(root),
    });
  } catch { /* receipt is ground truth; a failed audit append must not un-register */ }
  return { ok: true, ...r };
}

// A licensed copy may not re-export when its grant lacks 'redistribute'.
// Grant signature is verified against the pinned signer key that the
// receiver already trusts (state/trusted-keys.json), so a substituted
// licensor key cannot mint itself new rights.
export function assertReexportAllowed(root) {
  const lic = loadLicense(root);
  if (!lic) return true; // owner copy: no grant, no restriction
  const trustedPath = join(root, 'state', 'trusted-keys.json');
  const trusted = existsSync(trustedPath) ? JSON.parse(readFileSync(trustedPath, 'utf8')) : { keys: {} };
  const pinned = trusted.keys[lic.grant.licensor];
  if (!pinned) fail(`cannot verify license: licensor key '${lic.grant.licensor}' not pinned`);
  // The grant must belong to THIS project - a live grant for some other
  // project (e.g. a stale or foreign license.json) confers no rights here.
  try {
    const reg = JSON.parse(readFileSync(join(root, 'state', 'registry.json'), 'utf8'));
    if (lic.grant.project_id !== reg.project.project_id)
      fail(`license grant is for project '${lic.grant.project_id}', not '${reg.project.project_id}'`);
  } catch (e) { if (/^qtr-license:/.test(e.message)) throw e; fail(`cannot bind license to project: ${e.message}`); }
  assertGrant(lic.grant, pinned.public_pem, { right: 'redistribute' });
  return true;
}
