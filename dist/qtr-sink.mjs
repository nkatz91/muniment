#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// qtr-sink.mjs - the quittary attestation sink + holder registry.
//
// A standalone licensing service. It verifies signatures and stores
// receipts; it never sees plaintext project content. Three jobs:
//
//   1. ANCHOR STORE - receives signed audit-chain heads (qtr-anchor/1.0
//      attestations). Heads are monotonic per project: a lower seq than
//      stored is refused as a rollback, equal is an idempotent replay.
//      This is the external check on history rewriting - "audit me".
//
//   2. GRANT REGISTRY - licensors publish their signed license grants
//      here. The sink verifies the signature against the account's
//      licensor public key and enforces the account's PLAN limits
//      (max active grants, max holders per grant, total seats).
//
//   3. HOLDER REGISTRY - licensees register as holders of a grant. The
//      registration is signed by the grant's delivery key, proving
//      possession. max_holders is enforced HERE: over-cap holders get
//      no receipt - their copy is unattested, not bricked (cooperative
//      enforcement, consistent with the product's threat model).
//
// Trust model: the operator seeds accounts (project_id -> licensor
// public key + plan) via --seed. The sink never accepts keys over the
// wire - every write is signature-verified against seeded keys.
//
//   node qtr-sink.mjs [--port 4180] [--state <dir>] [--seed <json>]
//
// Seed file: {"plans": {...}, "accounts": {"<pid>": {"plan": "...",
//   "public_pem": "-----BEGIN PUBLIC KEY-----..."}}}
//
// Plans: {"<name>": {"max_grants": n, "max_holders_per_grant": n,
//   "max_seats_total": n}} - -1 means unlimited.

import { createServer } from 'node:http';
import { createHash, verify } from 'node:crypto';
import {
  readFileSync, writeFileSync, existsSync, mkdirSync, renameSync,
} from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const PORT = Number(flag('--port') || 4180);
const STATE = resolve(flag('--state') || join(HERE, 'sink-state'));
const SEED = flag('--seed');

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const fail = (m) => { throw new Error(`qtr-sink: ${m}`); };

// ---- canonicalization (same rules as qtr-scope.mjs) -----------------------

function canonicalize(obj) {
  if (obj === null) return 'null';
  const t = typeof obj;
  if (t === 'number' && !Number.isFinite(obj)) fail('canonicalize: non-finite number');
  if (t === 'undefined' || t === 'function' || t === 'symbol' || t === 'bigint')
    fail(`canonicalize: non-JSON value (${t})`);
  if (t !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return `[${obj.map(canonicalize).join(',')}]`;
  return `{${Object.keys(obj).sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(',')}}`;
}

function verifySigned(payload, signatureHex, publicPem) {
  try {
    return verify(null, Buffer.from(canonicalize(payload)), publicPem,
      Buffer.from(signatureHex, 'hex'));
  } catch { return false; }
}

// ---- storage ----------------------------------------------------------------

const paths = {
  keys: join(STATE, 'keys.json'),
  plans: join(STATE, 'plans.json'),
  anchors: join(STATE, 'anchors.json'),
  grants: join(STATE, 'grants.json'),
  receipts: join(STATE, 'receipts.jsonl'),
};

// A MISSING state file means "fresh" -> default. A CORRUPT one is a hard
// error: silently reverting grants.json to {} would re-arm every plan cap
// and holder seat (fail-open). Corrupt state must stop the world loudly.
const corrupt = new Set();
const loadJson = (p, dflt) => {
  if (!existsSync(p)) return dflt;
  try { return JSON.parse(readFileSync(p, 'utf8')); }
  catch { corrupt.add(p); return dflt; }
};

function saveJson(p, obj) {
  mkdirSync(dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  renameSync(tmp, p);
}

const appendLine = (p, obj) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(obj) + '\n', { flag: 'a' });
};

// plans: name -> limits. Accounts: project_id -> {plan, public_pem}.
const plans = () => loadJson(paths.plans, {
  eval: { max_grants: 3, max_holders_per_grant: 1, max_seats_total: 3 },
  membership: { max_grants: 50, max_holders_per_grant: 5, max_seats_total: 100 },
  deliverable: { max_grants: -1, max_holders_per_grant: -1, max_seats_total: -1 },
});
const accounts = () => loadJson(paths.keys, {});
const anchors = () => loadJson(paths.anchors, {});
const grants = () => loadJson(paths.grants, {});

if (SEED) {
  const seed = loadJson(resolve(SEED), null);
  if (!seed) fail(`cannot read seed ${SEED}`);
  if (seed.plans) saveJson(paths.plans, { ...plans(), ...seed.plans });
  if (seed.accounts) saveJson(paths.keys, { ...accounts(), ...seed.accounts });
  console.log(`seeded ${Object.keys(seed.accounts || {}).length} account(s), ${Object.keys(seed.plans || {}).length} plan(s)`);
}

// ---- enforcement --------------------------------------------------------------

// Active = stored and not expired right now.
const activeGrants = (gs, pid, at = Date.now()) =>
  Object.values(gs).filter((g) => g.grant.project_id === pid
    && (!g.grant.expires_at || Date.parse(g.grant.expires_at) > at));

function checkPlan(pid) {
  if (corrupt.size)
    return { ok: false, code: 500, reason: `state file corrupt: ${[...corrupt][0]} - refusing rather than fail open` };
  const acct = Object.prototype.hasOwnProperty.call(accounts(), pid) ? accounts()[pid] : null;
  if (!acct) return { ok: false, code: 403, reason: `unknown project '${pid}' - seed the account first` };
  const plan = plans()[acct.plan];
  if (!plan) return { ok: false, code: 500, reason: `account plan '${acct.plan}' is not defined` };
  return { ok: true, acct, plan };
}

// Per-role keys: anchors are signed by the DEV key, grants by the
// RELEASE/licensor key. Accounts seed 'keys': {dev: pem, release: pem};
// a bare 'public_pem' is a single-identity account (same key both roles).
function rolePem(acct, role) {
  if (acct.keys && acct.keys[role]) return acct.keys[role];
  return acct.public_pem || null;
}
const roleKeyId = (acct, role) => {
  const pem = rolePem(acct, role);
  return pem ? sha256(pem).slice(0, 16) : null;
};

// ---- handlers -------------------------------------------------------------------

function postAnchor(att) {
  if (!att || att.schema !== 'qtr-anchor/1.0')
    return { code: 400, body: { ok: false, reason: 'not an qtr-anchor/1.0 attestation' } };
  if (!Number.isSafeInteger(att.seq) || att.seq < 0)
    return { code: 400, body: { ok: false, reason: 'seq must be a non-negative integer' } };
  const chk = checkPlan(att.project_id);
  if (!chk.ok) return { code: chk.code, body: chk };
  const pem = rolePem(chk.acct, 'dev');
  if (!pem) return { code: 403, body: { ok: false, reason: 'account has no dev key seeded' } };
  if (att.key_id !== roleKeyId(chk.acct, 'dev'))
    return { code: 403, body: { ok: false, reason: 'attestation key_id does not match the seeded dev key' } };
  const { signature, ...body } = att;
  if (!verifySigned(body, signature, pem))
    return { code: 403, body: { ok: false, reason: 'attestation signature invalid' } };
  const store = anchors();
  const cur = store[att.project_id];
  if (cur && att.seq < cur.seq)
    return { code: 409, body: { ok: false, reason: `rollback refused: anchored seq ${cur.seq} > offered ${att.seq}` } };
  const replay = cur && att.seq === cur.seq;
  if (!replay || cur.head_hash !== att.head_hash) {
    if (replay && cur.head_hash !== att.head_hash)
      return { code: 409, body: { ok: false, reason: `same seq ${att.seq} with different hash - history diverged` } };
    store[att.project_id] = {
      project_id: att.project_id, key_id: att.key_id,
      seq: att.seq, head_hash: att.head_hash,
      attested_at: att.attested_at, received_at: new Date().toISOString(),
    };
    saveJson(paths.anchors, store);
  }
  return { code: 200, body: { ok: true, seq: att.seq, head_hash: att.head_hash, replay } };
}

function postGrant(grant) {
  if (!grant || !grant.serial || !grant.signature || !grant.project_id)
    return { code: 400, body: { ok: false, reason: 'malformed grant' } };
  // Intake validation: field types are enforced before accounting, so a
  // malformed grant cannot disable its own caps.
  if (!Number.isSafeInteger(grant.max_holders) || grant.max_holders < -1)
    return { code: 400, body: { ok: false, reason: 'max_holders must be a non-negative integer or -1 (unlimited)' } };
  if (grant.expires_at != null && Number.isNaN(Date.parse(grant.expires_at)))
    return { code: 400, body: { ok: false, reason: `unparseable expires_at '${grant.expires_at}'` } };
  const chk = checkPlan(grant.project_id);
  if (!chk.ok) return { code: chk.code, body: chk };
  const pem = rolePem(chk.acct, 'release');
  if (!pem) return { code: 403, body: { ok: false, reason: 'account has no release key seeded' } };
  const { signature, ...unsigned } = grant;
  if (!verifySigned(unsigned, signature, pem))
    return { code: 403, body: { ok: false, reason: 'grant signature invalid' } };
  if (grant.licensor !== roleKeyId(chk.acct, 'release'))
    return { code: 403, body: { ok: false, reason: `grant.licensor does not match seeded release key for '${grant.project_id}'` } };
  // Plan limits: grant count + per-grant seat cap.
  const gs = grants();
  const live = activeGrants(gs, grant.project_id);
  if (chk.plan.max_grants >= 0 && !gs[grant.serial] && live.length >= chk.plan.max_grants)
    return { code: 403, body: { ok: false, reason: `plan '${chk.acct.plan}' allows ${chk.plan.max_grants} active grants; ${live.length} live` } };
  if (chk.plan.max_holders_per_grant >= 0 && grant.max_holders > chk.plan.max_holders_per_grant)
    return { code: 403, body: { ok: false, reason: `plan '${chk.acct.plan}' caps max_holders at ${chk.plan.max_holders_per_grant}` } };
  const existing = Object.prototype.hasOwnProperty.call(gs, grant.serial) ? gs[grant.serial] : null;
  if (existing && canonicalize(existing.grant) !== canonicalize(grant))
    return { code: 409, body: { ok: false, reason: `serial ${grant.serial} already registered with different grant - serial collision or mutation` } };
  if (!existing) {
    gs[grant.serial] = { grant, received_at: new Date().toISOString(), holders: [] };
    saveJson(paths.grants, gs);
  }
  return { code: 200, body: { ok: true, serial: grant.serial, already: Boolean(existing) } };
}

function postRegister(reg) {
  if (!reg || reg.schema !== 'qtr-register/1.0' || !reg.project_id || !reg.serial
      || !reg.holder_id || !reg.holder_pubkey || !reg.signature)
    return { code: 400, body: { ok: false, reason: 'malformed registration (schema qtr-register/1.0 required)' } };
  const chk = checkPlan(reg.project_id);
  if (!chk.ok) return { code: chk.code, body: chk };
  const gs = grants();
  const g = Object.prototype.hasOwnProperty.call(gs, reg.serial) ? gs[reg.serial] : null;
  if (!g) return { code: 404, body: { ok: false, reason: `grant ${reg.serial} not registered - licensor must publish it first` } };
  if (reg.project_id !== g.grant.project_id)
    return { code: 403, body: { ok: false, reason: `registration project '${reg.project_id}' does not match grant project '${g.grant.project_id}'` } };
  if (g.grant.expires_at && Date.parse(g.grant.expires_at) <= Date.now())
    return { code: 403, body: { ok: false, reason: `grant expired ${g.grant.expires_at}` } };
  const { signature, ...body } = reg;
  if (!verifySigned(body, signature, reg.holder_pubkey))
    return { code: 403, body: { ok: false, reason: 'holder signature invalid' } };
  // The registering key must be the holder identity the grant names -
  // WITHOUT a bound holder_pubkey anyone could self-assert a key and
  // consume every seat (delivery_pubkey is x25519; it cannot sign).
  const bound = g.grant.licensee && g.grant.licensee.holder_pubkey;
  if (!bound)
    return { code: 403, body: { ok: false, reason: 'grant binds no holder_pubkey - it cannot accept registrations' } };
  if (bound !== reg.holder_pubkey)
    return { code: 403, body: { ok: false, reason: 'holder key does not match grant holder_pubkey' } };
  // Idempotent: the same copy re-registering is a replay, not a new seat.
  // A seat is a (credential, holder identity) pair - machines that share
  // the licensee's delivery key each claim their own seat by holder_id.
  const already = g.holders.find((h) => h.holder_pubkey === reg.holder_pubkey
    && h.holder_id === reg.holder_id);
  if (already)
    return { code: 200, body: { ok: true, serial: reg.serial, seat: already.seat, receipt: already.receipt, replay: true } };
  if (g.grant.max_holders >= 0 && g.holders.length >= g.grant.max_holders)
    return { code: 403, body: { ok: false, reason: `grant ${reg.serial} seat cap reached (${g.grant.max_holders}) - no receipt issued` } };
  const totalSeats = activeGrants(gs, reg.project_id)
    .reduce((n, x) => n + x.holders.length, 0);
  if (chk.plan.max_seats_total >= 0 && totalSeats >= chk.plan.max_seats_total)
    return { code: 403, body: { ok: false, reason: `plan '${chk.acct.plan}' total seat cap reached (${chk.plan.max_seats_total})` } };
  const holder = {
    holder_id: reg.holder_id,
    holder_pubkey: reg.holder_pubkey,
    holder_key_id: sha256(reg.holder_pubkey).slice(0, 16),
    seat: g.holders.length + 1,
    registered_at: new Date().toISOString(),
  };
  const receipt = {
    schema: 'qtr-seat/1.0', serial: reg.serial, project_id: reg.project_id,
    holder_id: holder.holder_id,
    holder_key_id: holder.holder_key_id, seat: holder.seat,
    max_holders: g.grant.max_holders, issued_at: holder.registered_at,
  };
  receipt.receipt_id = sha256(canonicalize(receipt)).slice(0, 16);
  holder.receipt = receipt;
  g.holders.push(holder);
  saveJson(paths.grants, gs);
  appendLine(paths.receipts, receipt);
  return { code: 200, body: { ok: true, serial: reg.serial, seat: holder.seat, receipt } };
}

// ---- HTTP ------------------------------------------------------------------------

const rate = new Map(); // ip -> {n, reset}
const RATE_MAX = 60, RATE_MS = 60_000;
function rateOk(ip) {
  const now = Date.now();
  if (rate.size > 10_000) // sweep before grow: stale entries are memory
    for (const [k, v] of rate) if (now > v.reset) rate.delete(k);
  const r = rate.get(ip) || { n: 0, reset: now + RATE_MS };
  if (now > r.reset) { r.n = 0; r.reset = now + RATE_MS; }
  r.n += 1; rate.set(ip, r);
  return r.n <= RATE_MAX;
}

const server = createServer(async (req, res) => {
  const json = (code, body) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body, null, 2) + '\n');
  };
  if (!rateOk(req.socket.remoteAddress)) return json(429, { ok: false, reason: 'rate limited' });
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && url.pathname === '/health')
      return json(200, { ok: true, service: 'qtr-sink', projects: Object.keys(accounts()).length });
    if (req.method === 'GET' && url.pathname.startsWith('/anchor/')) {
      const a = anchors()[decodeURIComponent(url.pathname.slice(8))];
      return a ? json(200, { ok: true, anchor: a }) : json(404, { ok: false, reason: 'no anchor' });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/grant/')) {
      const serial = decodeURIComponent(url.pathname.slice(7));
      const gs = grants();
      const g = Object.prototype.hasOwnProperty.call(gs, serial) ? gs[serial] : null;
      // Holder pubkeys stay server-side - ids+seats are enough for status.
      return g ? json(200, {
        ok: true, serial: g.grant.serial, max_holders: g.grant.max_holders,
        expires_at: g.grant.expires_at,
        holders: g.holders.map((h) => ({ holder_id: h.holder_id, holder_key_id: h.holder_key_id, seat: h.seat, registered_at: h.registered_at })),
      }) : json(404, { ok: false, reason: 'no grant' });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/account/')) {
      const pid = decodeURIComponent(url.pathname.slice(9));
      const chk = checkPlan(pid);
      if (!chk.ok) return json(chk.code, chk);
      const gs = grants();
      const live = activeGrants(gs, pid);
      return json(200, {
        ok: true, project_id: pid, plan: chk.acct.plan, limits: chk.plan,
        usage: { active_grants: live.length, seats_used: live.reduce((n, g) => n + g.holders.length, 0) },
      });
    }
    if (req.method === 'POST') {
      let raw = '';
      for await (const c of req) {
        raw += c;
        if (raw.length > 65536) { req.destroy(); return; }
      }
      const body = JSON.parse(raw || '{}');
      if (url.pathname === '/anchor') { const r = postAnchor(body); return json(r.code, r.body); }
      if (url.pathname === '/grant') { const r = postGrant(body); return json(r.code, r.body); }
      if (url.pathname === '/register') { const r = postRegister(body); return json(r.code, r.body); }
      return json(404, { ok: false, reason: 'unknown endpoint' });
    }
    return json(404, { ok: false, reason: 'unknown endpoint' });
  } catch (e) { return json(400, { ok: false, reason: e.message }); }
});

server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
server.listen(PORT, '127.0.0.1', () => {
  console.log(`qtr-sink on http://127.0.0.1:${PORT} - state: ${STATE}`);
  console.log('endpoints: POST /anchor /grant /register · GET /anchor/<pid> /grant/<serial> /account/<pid> /health');
});
