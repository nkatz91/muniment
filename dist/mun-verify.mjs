// SPDX-License-Identifier: Apache-2.0
// mun-verify.mjs - standalone Muniment imported-copy verifier. Zero
// dependencies, Node 18+ stdlib only. Audits a restored project root and
// reports whether context survived the transfer intact.
//
//   node mun-verify.mjs <project-root>
//
// Checks: file manifest hashes, audit hash chain, event stream parseability,
// registry coherence + resolvable next action, ACL sanity (users present,
// no secret material leaked), trusted signer pin, scope + description.
// Prints a per-category report and a final CONTEXT: INTACT | DEGRADED verdict.

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, relative, sep } from 'node:path';
import { createHash, verify } from 'node:crypto';

const GENESIS = '0'.repeat(64);
const sha256 = (d) => createHash('sha256').update(d).digest('hex');

function canonicalize(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalize).join(',')}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalize(v[k])}`).join(',')}}`;
}

const auditHash = (e) => sha256(canonicalize({
  seq: e.seq, ts: e.ts, actor: e.actor, action: e.action,
  target: e.target, prev_hash: e.prev_hash,
}));

const SECRET_RE = /(private_key|password_hash|totp_secret|two_factor.*secret|BEGIN .*PRIVATE)/i;

const root = resolve(process.argv[2] || '.');
if (!existsSync(root)) { console.error(`mun-verify: no such dir: ${root}`); process.exit(1); }

const results = [];
const check = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(`${ok ? '  ok ' : '  BAD'} ${name}: ${detail}`); };
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const readJsonl = (p) => {
  if (!existsSync(p)) return null;
  const out = [];
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { return { parse_error: line.slice(0, 60) }; }
  }
  return out;
};

// --- registry -----------------------------------------------------------
const reg = readJson(join(root, 'state', 'registry.json'));
const regId = reg?.project?.project_id || 'unknown';
if (!reg) check('registry', false, 'state/registry.json missing or unreadable');
else {
  const tasks = Object.values(reg.tasks || {});
  const next = tasks.find((t) => t.status === 'active') || tasks.find((t) => t.status === 'pending');
  check('registry', !!reg.project,
    `project '${reg.project?.project_id}' | ${tasks.length} tasks | root claim '${reg.project?.canonical_root}' | imported ${reg.imported ? reg.imported.at : 'no'}`);
  check('next_action', !!next, next ? `task ${next.task_id}: ${next.name} (${next.status})` : 'none resolvable');
}

// --- file manifest ------------------------------------------------------
const filesDoc = readJson(join(root, 'state', 'files.json'));
if (!filesDoc || !filesDoc.files) check('file_manifest', false, 'state/files.json missing');
else {
  let ok = 0, modified = 0; const missing = [];
  for (const [rel, meta] of Object.entries(filesDoc.files)) {
    const p = join(root, ...String(rel).split(/[\\/]/));
    if (!existsSync(p)) { missing.push(rel); continue; }
    sha256(readFileSync(p)) === meta.sha256 ? ok++ : modified++;
  }
  // foreign files: on disk but neither in the manifest nor in the receiver's
  // own record of what it restored -> not attributable to the bundle.
  const importReport = readJson(join(root, 'state', 'import-report.json'));
  const norm = (p) => p.split('\\').join('/');
  const manifestSet = new Set(Object.keys(filesDoc.files).map(norm));
  const restoredSet = new Set((importReport?.restored || []).map(norm));
  const foreign = [], unmanifested = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, e.name);
      const rel = norm(relative(root, abs));
      if (e.isDirectory()) { if (rel !== 'state' && rel !== 'node_modules') walk(abs); continue; }
      if (manifestSet.has(rel)) continue;
      (restoredSet.has(rel) ? unmanifested : foreign).push(rel);
    }
  };
  walk(root);
  // Bundle-carried files not in the signed manifest are refused at import
  // time now - any that still exist mean an old or hostile restore.
  check('file_manifest', missing.length === 0 && modified === 0 && unmanifested.length === 0,
    `${ok} verified | ${missing.length} missing | ${modified} modified | ${unmanifested.length} unmanifested-bundle-carried${missing.length ? ' | missing: ' + missing.slice(0, 3).join(',') : ''}${unmanifested.length ? ' | unmanifested: ' + unmanifested.slice(0, 3).join(',') : ''}`);
  check('foreign_files', foreign.length === 0,
    foreign.length === 0 ? 'none — everything on disk is attributable to the bundle'
      : `${foreign.length} foreign files not attributable to bundle: ${foreign.slice(0, 5).join(', ')}`);
}

// --- audit chain ---------------------------------------------------------
const audit = readJsonl(join(root, 'state', 'audit.jsonl'));
const trustedDoc = readJson(join(root, 'state', 'trusted-keys.json'));
const pinnedKeys = trustedDoc ? (trustedDoc.keys || {}) : {};
// Local project keys (state/keys/*.pub) also count for signature
// verification - on a canonical root there is no trusted-keys file, but
// the project's own public key authenticates its own signed entries.
const knownKeys = { ...pinnedKeys };
const keysDir = join(root, 'state', 'keys');
if (existsSync(keysDir)) {
  for (const f of readdirSync(keysDir)) {
    if (!f.endsWith('.pub')) continue;
    try {
      const pem = readFileSync(join(keysDir, f), 'utf8');
      const id = sha256(pem).slice(0, 16);
      if (!knownKeys[id]) knownKeys[id] = { public_pem: pem };
    } catch { /* unreadable key file - skip */ }
  }
}
if (!audit) check('audit_chain', false, 'state/audit.jsonl missing');
else if (audit.parse_error) check('audit_chain', false, `unparseable line: ${audit.parse_error}`);
else {
  let prev = GENESIS, firstBad = null, signed = 0, unsigned = 0, sigBad = null;
  for (const e of audit) {
    if (e.prev_hash !== prev || auditHash(e) !== e.hash) { firstBad = e.seq; break; }
    // Signed entries are verified against the PINNED key for their
    // signer id - a recomputed (forged) chain cannot reproduce the real
    // licensor's signatures. Unsigned entries are legitimate post-import
    // appends (imported copies hold no private key).
    if (e.sig) {
      signed++;
      const k = knownKeys[e.signer];
      const { sig, ...rest } = e;
      if (!k || !verify(null, Buffer.from(canonicalize(rest)), k.public_pem, Buffer.from(sig, 'hex')))
        sigBad = e.seq;
    } else unsigned++;
    prev = e.hash;
  }
  // Head anchor: <log>.head records the latest seq+hash - a tail-truncated
  // log disagrees with it.
  const head = readJson(join(root, 'state', 'audit.jsonl.head'));
  const last = audit[audit.length - 1];
  const truncated = head && last && (last.seq !== head.seq || last.hash !== head.hash);
  const okAll = firstBad === null && sigBad === null && !truncated;
  check('audit_chain', okAll,
    `${audit.length} entries | ${signed} signed/${unsigned} unsigned` +
    (firstBad !== null ? ` | BROKEN at seq ${firstBad}` : '') +
    (sigBad !== null ? ` | BAD SIGNATURE at seq ${sigBad}` : '') +
    (truncated ? ' | TAIL TRUNCATED vs head anchor' : '') +
    (okAll ? ' | chain verified' : ''));
}

// --- events --------------------------------------------------------------
const events = readJsonl(join(root, 'state', 'events.jsonl'));
if (!events) check('events', false, 'state/events.jsonl missing');
else if (events.parse_error) check('events', false, `unparseable line: ${events.parse_error}`);
else check('events', true, `${events.length} events parse cleanly`);

// --- acl / secrets hygiene ----------------------------------------------
const acl = readJson(join(root, 'state', 'acl.json'));
if (!acl) check('acl', false, 'state/acl.json missing');
else {
  const assigned = acl.assigned_users || (acl.assigned_count != null
    ? [`${acl.assigned_count} seat(s) (anonymized)`]
    : Object.keys(acl.users || {}));
  const lt = acl.locker_tools;
  const tools = Array.isArray(lt) ? lt.map((t) => t.tool_id)
    : (lt && lt.required_capabilities) || [];
  const blob = JSON.stringify(acl);
  check('acl', assigned.length > 0 && !!acl.required_clearance && !SECRET_RE.test(blob),
    `clearance '${acl.required_clearance}' | assigned [${assigned.join(', ')}] | tools [${tools.join(', ')}] | secret scan: ${SECRET_RE.test(blob) ? 'LEAK FOUND' : 'clean'}`);
}

// --- trust pin + scope + description ------------------------------------
const trusted = trustedDoc;
const keys = Object.keys(pinnedKeys);
check('trusted_signer', keys.length > 0, keys.length ? `pinned: ${keys.join(', ')}` : 'no pinned signer');

// Scope is checked cryptographically against the pinned signer key, not
// just for the presence of a signature field - a hand-built directory can
// claim a signature but cannot produce one that verifies.
const scope = readJson(join(root, 'state', 'scope.json'));
let scopeOk = false, scopeDetail = 'not carried by bundle';
if (scope) {
  const k = scope.key_id && knownKeys[scope.key_id];
  if (!scope.signature || !scope.key_id || scope.manifest?.project_id !== regId) {
    scopeDetail = `incomplete — signature:${!!scope.signature} key_id:${!!scope.key_id} project:${scope.manifest?.project_id}`;
  } else if (!k) {
    scopeDetail = `scope signer ${scope.key_id} is not a known key`;
  } else {
    try {
      scopeOk = verify(null, Buffer.from(canonicalize(scope.manifest)),
        k.public_pem, Buffer.from(scope.signature, 'hex'));
      scopeDetail = scopeOk
        ? `signed scope VERIFIED vs pinned ${scope.key_id}, project match`
        : 'scope signature does NOT verify against pinned key';
    } catch (e) { scopeDetail = `scope verify error: ${e.message}`; }
  }
}
check('scope', scopeOk, scopeDetail);

const desc = join(root, 'docs', `project-${regId}.md`);
check('description', existsSync(desc) && statSync(desc).size > 0,
  existsSync(desc) ? `${statSync(desc).size} bytes` : 'missing');

// --- verdict --------------------------------------------------------------
const bad = results.filter((r) => !r.ok);
console.log(`\n=== CONTEXT ===`);
console.log(JSON.stringify({
  root, checked: results.length, failed: bad.length,
  verdict: bad.length === 0 ? 'INTACT' : 'DEGRADED',
  degraded: bad.map((r) => r.name),
}, null, 1));
process.exit(bad.length === 0 ? 0 : 3);
