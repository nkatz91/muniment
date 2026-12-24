// SPDX-License-Identifier: Apache-2.0
// qtr-receive.mjs - standalone quittary bundle receiver. Zero
// dependencies, Node 18+ stdlib only. Verifies and unpacks a signed
// .qtb.json bundle on a machine that has never seen the project.
//
//   node qtr-receive.mjs <bundle.qtb.json> <target-dir> [--pin <key_id> --pubkey <pem-file>] [--confirm]
//
// Flow: verify checksums -> verify Ed25519 signature -> require pinned
// signer key (out-of-band trust) -> require --confirm -> unseal -> validate
// EVERY payload -> restore files -> print recovery report.
// Refuses on any integrity failure; every payload is validated before a
// single file is written (only the --pin keystore write precedes checks,
// and it IS the pinning ceremony).

import { readFileSync, writeFileSync, existsSync, mkdirSync, realpathSync, readdirSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';
import { hostname } from 'node:os';
import {
  createHash, verify, sign, createPrivateKey, createPublicKey,
  diffieHellman, hkdfSync, createDecipheriv, pbkdf2Sync,
} from 'node:crypto';

const BUNDLE_FORMAT = 'quittary-bundle/1.0';
const LEGACY_BUNDLE_FORMAT = 'muniment-bundle/1.0';
const SEAL_INFOS = ['quittary-seal/1.0', 'muniment-seal/1.0'];
const CONTEXT_ONLY_NOTICE = 'Project files not included. Restore the matching files separately before working.';
const fail = (m) => { console.error(`qtr-receive: ${m}`); process.exit(1); };
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

function canonicalize(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonicalize).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) =>
    JSON.stringify(k) + ':' + canonicalize(v[k])).join(',') + '}';
}

const [bundlePath, targetArg, ...flags] = process.argv.slice(2);
if (!bundlePath || !targetArg) fail('usage: node qtr-receive.mjs <bundle> <target-dir> [--pin k --pubkey f] [--delivery-key pem] [--holder-key pem] [--confirm]');
const targetRoot = resolve(targetArg);
const wantConfirm = flags.includes('--confirm');
const pinIdx = flags.indexOf('--pin');
const pubIdx = flags.indexOf('--pubkey');
const dkIdx = flags.indexOf('--delivery-key');
const hkIdx = flags.indexOf('--holder-key');
const hiIdx = flags.indexOf('--holder-id');

// --- sealed payload opening (x25519 ECDH -> HKDF-SHA256 -> AES-256-GCM) -------
const SEAL_ALG = 'x25519-hkdf-sha256+aes-256-gcm';
function openSealed(sealed, privatePem) {
  const ephPub = createPublicKey({
    key: Buffer.from(sealed.eph_pub, 'base64'), format: 'der', type: 'spki',
  });
  let secret;
  try {
    secret = diffieHellman({ privateKey: createPrivateKey(privatePem), publicKey: ephPub });
  } catch (e) { fail(`ECDH failed - wrong delivery key? (${e.message})`); }
  const tag = Buffer.from(sealed.tag, 'base64');
  if (tag.length !== 16) fail('seal auth tag is not 128-bit - refusing');
  // Older seals used the muniment-era HKDF info string - try both.
  for (const info of SEAL_INFOS) {
    const key = Buffer.from(hkdfSync('sha256', secret,
      Buffer.from(sealed.salt, 'base64'), info, 32));
    try {
      const d = createDecipheriv('aes-256-gcm', key, Buffer.from(sealed.nonce, 'base64'), { authTagLength: 16 });
      d.setAuthTag(tag);
      return JSON.parse(Buffer.concat([d.update(Buffer.from(sealed.data, 'base64')), d.final()]).toString('utf8'));
    } catch { /* try the next era's info */ }
  }
  fail('decryption failed - ciphertext tampered or wrong delivery key');
}

// --- read + structural checks ------------------------------------------------
let body;
try { body = JSON.parse(readFileSync(bundlePath, 'utf8')); }
catch (e) { fail(`cannot read bundle: ${e.message}`); }
// Encrypted working traveler: opened in memory before anything is checked.
if (body.format === 'qtr-private/1') {
  const passphrase = process.env.QUITTARY_TRAVEL_PASSPHRASE;
  if (!passphrase) fail('this traveler is encrypted - set QUITTARY_TRAVEL_PASSPHRASE and run again');
  const bytes = (value, length) => {
    const buffer = typeof value === 'string' ? Buffer.from(value, 'base64') : null;
    if (!buffer?.length || (length && buffer.length !== length)) fail('the encrypted traveler is malformed');
    return buffer;
  };
  const salt = bytes(body.salt, 16), iv = bytes(body.iv, 12), tag = bytes(body.tag, 16), data = bytes(body.data);
  try {
    const d = createDecipheriv('aes-256-gcm', pbkdf2Sync(passphrase, salt, 600000, 32, 'sha256'), iv, { authTagLength: 16 });
    d.setAAD(Buffer.from('qtr-private/1'));
    d.setAuthTag(tag);
    body = JSON.parse(Buffer.concat([d.update(data), d.final()]).toString('utf8'));
  } catch { fail('wrong transfer passphrase, or the traveler was altered'); }
  if (!body?.sections?.continuity || body.sections.grant) fail('the encrypted file does not hold a working traveler');
}
if (body.format !== BUNDLE_FORMAT && body.format !== LEGACY_BUNDLE_FORMAT)
  fail(`unsupported format '${body.format}'`);
if (!body.sections || typeof body.sections !== 'object'
    || !body.checksums || typeof body.checksums !== 'object')
  fail('bundle is missing sections or checksums');

// An unlisted section would ride in un-hashed; a checksum without a
// section has nothing to verify. Require exact key-set equality.
const sKeys = Object.keys(body.sections).sort();
const cKeys = Object.keys(body.checksums).sort();
if (JSON.stringify(sKeys) !== JSON.stringify(cKeys)) fail('sections/checksums key mismatch - tampered bundle');
for (const k of ['events', 'audit'])
  if (body.sections[k] != null && !Array.isArray(body.sections[k]))
    fail(`section '${k}' is not an array`);
for (const k of ['registry', 'launcher', 'files', 'acl', 'scope'])
  if (body.sections[k] != null && typeof body.sections[k] !== 'object')
    fail(`section '${k}' is not an object`);

for (const [k, want] of Object.entries(body.checksums || {})) {
  if (sha256(canonicalize(body.sections[k])) !== want)
    fail(`checksum mismatch in section '${k}' - tampered`);
}
const payload = canonicalize({
  format: body.format, checksums: body.checksums, exported_at: body.exported_at,
  project_id: body.project_id, signer: body.signer,
});
if (!verify(null, Buffer.from(payload), body.signer.public_pem, Buffer.from(body.signature, 'hex')))
  fail('signature verification failed - forged or corrupted bundle');
console.log(`signature OK - signer ${body.signer.key_id}, exported ${body.exported_at}`);

// A working traveler only lands in an empty folder (a pre-pinned key is fine).
// Checked before any trust is read or written.
if (body.sections.continuity !== undefined && existsSync(targetRoot) && !readdirSync(targetRoot).every((n) => n === 'state'
    && readdirSync(join(targetRoot, n)).every((f) => f === 'trusted-keys.json')))
  fail('a working traveler restores only into a new or empty folder');

// --- trust: pinned signer key ------------------------------------------------
const trustedPath = join(targetRoot, 'state', 'trusted-keys.json');
let trusted = { schema: 'trusted-keys/1.0', keys: {} };
if (existsSync(trustedPath)) trusted = JSON.parse(readFileSync(trustedPath, 'utf8'));
let pinned = trusted.keys[body.signer.key_id];
let newlyPinned = false;

if (!pinned && pinIdx >= 0 && flags[pinIdx + 1] === body.signer.key_id && pubIdx >= 0) {
  const pem = readFileSync(resolve(flags[pubIdx + 1]), 'utf8');
  if (pem !== body.signer.public_pem)
    fail(`pinned pubkey does NOT match bundle signer - refusing (possible substitution)`);
  trusted.keys[body.signer.key_id] = { public_pem: pem, pinned_at: new Date().toISOString() };
  pinned = trusted.keys[body.signer.key_id];
  newlyPinned = true;
  console.log(`signer ${body.signer.key_id} matches the supplied public key`);
}
if (!pinned || pinned.public_pem !== body.signer.public_pem) {
  console.log(`UNTRUSTED: signer ${body.signer.key_id} not pinned.`);
  console.log(`Verify this fingerprint with the sender, then re-run with:`);
  console.log(`  --pin ${body.signer.key_id} --pubkey <sender-pubkey.pem>`);
  process.exit(2);
}
// Associated dev signing key: attested by the pinned signer (it shipped
// inside the signed bundle). Pin it so imported audit entries signed by
// the dev key verify. A conflicting pin means substitution - refuse.
if (body.signer.dev_key && body.signer.dev_key.public_pem) {
  const dk = body.signer.dev_key;
  if (sha256(dk.public_pem).slice(0, 16) !== dk.key_id)
    fail('associated dev key id does not match its public key');
  const existing = trusted.keys[dk.key_id];
  if (existing && existing.public_pem !== dk.public_pem)
    fail(`associated dev key ${dk.key_id} conflicts with an existing pin - possible substitution`);
  trusted.keys[dk.key_id] = {
    public_pem: dk.public_pem, project_id: body.project_id,
    note: 'associated signing key attested by bundle signer',
    pinned_at: new Date().toISOString(),
  };
}
// --- license grant (if the bundle carries one) -------------------------------
const grant = body.sections && body.sections.grant;
if (grant) {
  // verify the grant signature against the pinned signer key, check expiry
  const { signature: gsig, ...unsignedGrant } = grant;
  if (!verify(null, Buffer.from(canonicalize(unsignedGrant)), pinned.public_pem, Buffer.from(gsig, 'hex')))
    fail('license grant signature invalid - forged or corrupted');
  if (grant.project_id !== body.project_id)
    fail(`license grant is for project '${grant.project_id}', not '${body.project_id}'`);
  if (grant.expires_at && Date.now() > Date.parse(grant.expires_at))
    fail(`license expired ${grant.expires_at}`);
  console.log(`license: serial ${grant.serial}, licensee ${grant.licensee.id}, rights [${(grant.rights || []).join(', ')}]${grant.expires_at ? `, expires ${grant.expires_at}` : ''}`);
}

// --- working memory (owner travelers only) ------------------------------------
const continuation = body.sections.continuity;
function validContinuity(m) {
  const obj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const only = (v, keys) => obj(v) && Object.keys(v).every((k) => keys.includes(k));
  const str = (v) => typeof v === 'string' && v.length <= 4000;
  const strs = (v) => Array.isArray(v) && v.length <= 200 && v.every(str);
  const kinds = ['people', 'tools', 'materials'];
  const texts = ['summary', 'next', 'decision', 'reason', 'failed', 'blocker', 'evidence', 'files', 'environment'];
  if (!only(m, ['schema', 'project_id', 'objective', 'constraints', 'intent_history', 'history', 'brief'])
      || m.schema !== 'qtr-continuity/1' || m.project_id !== body.project_id
      || !str(m.objective) || !str(m.constraints)
      || !Array.isArray(m.intent_history) || !Array.isArray(m.history)) return false;
  if (!m.intent_history.every((i) => only(i, ['at', 'objective', 'constraints'])
      && str(i.at) && str(i.objective) && str(i.constraints))) return false;
  const active = new Set();
  for (const [i, h] of m.history.entries()) {
    if (!only(h, ['id', 'at', 'supersedes', ...texts]) || h.id !== i + 1 || !str(h.at)
        || !str(h.summary) || !h.summary.trim() || !str(h.next) || !h.next.trim()
        || !texts.every((k) => h[k] === undefined || str(h[k]))) return false;
    if (h.supersedes !== undefined && !active.delete(h.supersedes)) return false;
    if (h.decision) active.add(h.id);
  }
  const b = m.brief;
  return only(b, ['description', 'status_line', 'next_steps', 'deliverables', 'needs', 'last_checkpoint'])
    && (b.description === null || str(b.description)) && (b.status_line === null || str(b.status_line))
    && strs(b.next_steps) && only(b.needs, kinds) && kinds.every((k) => strs(b.needs[k]))
    && Array.isArray(b.deliverables) && b.deliverables.length <= 200
    && b.deliverables.every((d) => only(d, ['id', 'name', 'done', 'done_at', 'requires'])
      && str(d.id) && str(d.name) && typeof d.done === 'boolean' && (d.done_at === null || str(d.done_at))
      && only(d.requires, kinds) && Object.values(d.requires).every(strs))
    && (b.last_checkpoint === null || (only(b.last_checkpoint, ['at', 'note'])
      && str(b.last_checkpoint.at) && str(b.last_checkpoint.note)));
}
if (continuation !== undefined) {
  if (grant) fail('working memory cannot travel with a license grant');
  if (!continuation || typeof continuation.brief !== 'string' || !validContinuity(continuation.memory)
      || !['boolean', 'undefined'].includes(typeof continuation.context_only))
    fail('continuity section is malformed or for another project');
  if (continuation.context_only && body.sections.contents !== null)
    fail('a context-only traveler cannot carry file payloads');
}

if (!wantConfirm) {
  if (newlyPinned) {
    mkdirSync(join(targetRoot, 'state'), { recursive: true });
    writeFileSync(trustedPath, JSON.stringify(trusted, null, 2) + '\n', 'utf8');
    console.log(`signer ${body.signer.key_id} pinned out-of-band`);
  }
  console.log('key pinned; re-run with --confirm to unpack');
  process.exit(2);
}

// Sealed payloads open BEFORE anything is written - a wrong delivery key
// must not leave a half-restored project behind.
const isSealedBundle = body.sections.contents && body.sections.contents.alg === SEAL_ALG;
if (isSealedBundle && dkIdx < 0)
  fail('bundle payload is sealed to the licensee delivery key - re-run with --delivery-key <your-x25519.pem>');
let contents = body.sections.contents || {};
if (isSealedBundle) {
  contents = openSealed(contents, readFileSync(resolve(flags[dkIdx + 1]), 'utf8'));
  console.log('payload unsealed with delivery key');
}
if (contents !== null && (typeof contents !== 'object' || Array.isArray(contents)))
  fail('contents section is malformed');

// Validate EVERY embedded file before any write: containment, per-entry
// hash, manifest membership, and forbidden target segments. 'state',
// '.git' and 'node_modules' segments are refused - a crafted rel like
// 'state\trusted-keys.json' could otherwise overwrite the pinning store
// written above and self-authorize future bundles.
const FORBIDDEN_SEGMENT = new Set(['state', '.git', 'node_modules']);
const SETTINGS_SEGMENT = /^(?:mcp-resume-once-v1|usage-ongoing-v1|usage-last-v1-.*)$/i;
const resolvedTarget = resolve(targetRoot);
const manifest = (body.sections.files && body.sections.files.files) || {};
const prepared = [], bad = [];
for (const [rel, entry] of Object.entries(contents || {})) {
  const segments = String(rel).split(/[\\/]/).filter(Boolean);
  if (!segments.length || segments.some((s) => FORBIDDEN_SEGMENT.has(s.toLowerCase()) || SETTINGS_SEGMENT.test(s))) {
    bad.push(`${rel}: forbidden target path`); continue;
  }
  if (!entry || typeof entry.b64 !== 'string' || typeof entry.sha256 !== 'string') {
    bad.push(`${rel}: malformed entry`); continue;
  }
  const abs = resolve(join(resolvedTarget, ...segments));
  if (!abs.startsWith(resolvedTarget + sep)) { bad.push(`${rel}: escapes root`); continue; }
  const data = Buffer.from(entry.b64, 'base64');
  if (sha256(data) !== entry.sha256) { bad.push(`${rel}: hash mismatch`); continue; }
  if (Object.keys(manifest).length && (!manifest[rel] || manifest[rel].sha256 !== entry.sha256)) {
    bad.push(`${rel}: not in signed manifest`); continue;
  }
  prepared.push({ rel, abs, data });
}
if (bad.length) fail(`embedded payload refused: ${bad.slice(0, 8).join('; ')}`);

// --- write state + restore content -------------------------------------------
const stateDir = join(targetRoot, 'state');
mkdirSync(stateDir, { recursive: true });
writeFileSync(trustedPath, JSON.stringify(trusted, null, 2) + '\n', 'utf8');
if (newlyPinned) console.log(`signer ${body.signer.key_id} pinned out-of-band`);

const reg = structuredClone(body.sections.registry);
reg.project.canonical_root = targetRoot;
reg.imported = { at: new Date().toISOString(), signer_key_id: body.signer.key_id, trust: 'confirmed' };
writeFileSync(join(stateDir, 'registry.json'), JSON.stringify(reg, null, 2) + '\n', 'utf8');
if (body.sections.scope)
  writeFileSync(join(stateDir, 'scope.json'), JSON.stringify(body.sections.scope, null, 2) + '\n', 'utf8');
writeFileSync(join(stateDir, 'events.jsonl'),
  body.sections.events.map((e) => JSON.stringify(e)).join('\n') + (body.sections.events.length ? '\n' : ''), 'utf8');
const launcher = structuredClone(body.sections.launcher);
const manifestEntry = launcher.projects?.[body.project_id];
if (manifestEntry) {
  const old = manifestEntry.canonical_root;
  const prompt = manifestEntry.recognition?.identity_prompt;
  if (old && old !== '.' && prompt) {
    manifestEntry.recognition.identity_prompt = [old, old.replaceAll('\\', '/')]
      .reduce((s, r) => s.split(r).join(targetRoot), prompt);
  }
  manifestEntry.canonical_root = targetRoot;
}
writeFileSync(join(stateDir, 'launcher.json'), JSON.stringify(launcher, null, 2) + '\n', 'utf8');
writeFileSync(join(stateDir, 'audit.jsonl'),
  body.sections.audit.map((e) => JSON.stringify(e)).join('\n') + (body.sections.audit.length ? '\n' : ''), 'utf8');
// License acceptance: the confirm IS the countersignature - record it as a
// hash-chained audit entry on the far side's copy of the chain.
if (grant) {
  writeFileSync(join(stateDir, 'license.json'), JSON.stringify({
    grant, accepted_at: new Date().toISOString(), accepted_by: grant.licensee.id,
  }, null, 2) + '\n', 'utf8');
  const auditFile = join(stateDir, 'audit.jsonl');
  const lines = readFileSync(auditFile, 'utf8').split(/\r?\n/).filter(Boolean);
  const prev = lines.length ? JSON.parse(lines[lines.length - 1]) : null;
  const e = {
    seq: prev ? prev.seq + 1 : 0, ts: new Date().toISOString(),
    actor: grant.licensee.id, action: 'license-accepted',
    target: `${grant.project_id}:${grant.serial}`,
    prev_hash: prev ? prev.hash : '0'.repeat(64),
  };
  e.hash = sha256(canonicalize({
    seq: e.seq, ts: e.ts, actor: e.actor, action: e.action,
    target: e.target, prev_hash: e.prev_hash,
  }));
  writeFileSync(auditFile, JSON.stringify(e) + '\n', { flag: 'a' });
}
// Holder registration: if the grant names a registry, register this copy
// against the serial. The holder signature is made with the Ed25519
// holder key the grant names (delivery keys are x25519 and cannot sign).
// The receipt is stored in state/registry-receipt.json; a refused or
// absent registry means the copy runs unattested, not that it fails.
if (grant && grant.registry_url) {
  if (hkIdx < 0) {
    console.log(`grant names registry ${grant.registry_url} but no --holder-key given - copy runs unattested`);
  } else try {
    const holderPriv = readFileSync(resolve(flags[hkIdx + 1]), 'utf8');
    const holderPub = createPublicKey(createPrivateKey(holderPriv))
      .export({ type: 'spki', format: 'pem' });
    // The holder key must be the identity the grant binds - a different
    // key nominally registers but attests nothing.
    if (grant.licensee.holder_pubkey && grant.licensee.holder_pubkey !== holderPub)
      fail('holder key does not match grant.licensee.holder_pubkey');
    // registry_url is signed into the grant by the licensor - enforce it
    // is https (or loopback for dev) and never follow redirects, so the
    // signed registration cannot be bounced to a second host.
    const regUrl = new URL(grant.registry_url);
    const loopback = ['127.0.0.1', 'localhost', '::1'].includes(regUrl.hostname);
    if (regUrl.protocol !== 'https:' && !loopback)
      console.log(`registry ${regUrl.hostname} is not https - registration skipped, copy runs unattested`);
    else {
    const reg = {
      schema: 'qtr-register/1.0',
      project_id: grant.project_id, serial: grant.serial,
      // holder_id names THIS copy: machines sharing the licensee delivery
      // key claim separate seats. hostname is the human-readable handle.
      holder_id: (hiIdx >= 0 ? flags[hiIdx + 1] : null)
        || `${grant.licensee.id}@${hostname().toLowerCase()}`,
      holder_pubkey: holderPub,
      attested_at: new Date().toISOString(),
    };
    reg.signature = sign(null, Buffer.from(canonicalize(reg)), holderPriv).toString('hex');
    const res = await fetch(`${grant.registry_url.replace(/\/$/, '')}/register`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(reg), redirect: 'error',
    });
    const r = await res.json();
    if (res.ok && r.ok && r.receipt) {
      writeFileSync(join(stateDir, 'registry-receipt.json'),
        JSON.stringify(r.receipt, null, 2) + '\n', 'utf8');
      console.log(`registered with holder registry: seat ${r.seat}/${grant.max_holders} (receipt ${r.receipt.receipt_id})${r.replay ? ' [replay]' : ''}`);
    } else if (res.ok && r.ok) {
      console.log(`registered (seat ${r.seat}/${grant.max_holders}) - replay of a pre-receipt registration`);
    } else {
      console.log(`registry refused registration: ${r.reason || res.status} - copy runs unattested`);
    }
    }
  } catch (e) { console.log(`registry unreachable (${e.message}) - copy runs unattested`); }
}
if (body.sections.files)
  writeFileSync(join(stateDir, 'files.json'), JSON.stringify(body.sections.files, null, 2) + '\n', 'utf8');
if (body.sections.description) {
  mkdirSync(join(targetRoot, 'docs'), { recursive: true });
  writeFileSync(join(targetRoot, 'docs', `project-${body.project_id}.md`), body.sections.description, 'utf8');
}
if (body.sections.acl)
  writeFileSync(join(stateDir, 'acl.json'), JSON.stringify(body.sections.acl, null, 2) + '\n', 'utf8');

// Write the pre-validated payloads; realpath the parent dir after mkdir so
// a pre-existing symlink or junction inside the target can't escape it.
const realTarget = realpathSync(resolvedTarget);
const restored = [];
for (const { rel, abs, data } of prepared) {
  mkdirSync(dirname(abs), { recursive: true });
  const realDir = realpathSync(dirname(abs));
  if (realDir !== realTarget && !realDir.startsWith(realTarget + sep))
    fail(`restore target escaped via link: '${rel}'`);
  writeFileSync(abs, data, { flag: continuation && rel === 'AGENTS.md' ? 'wx' : 'w' });
  restored.push(rel);
}
if (continuation) {
  writeFileSync(join(stateDir, 'continuity.json'), JSON.stringify(continuation.memory, null, 2) + '\n', 'utf8');
  const notice = continuation.context_only ? `${CONTEXT_ONLY_NOTICE}\n\n` : '';
  writeFileSync(join(stateDir, 'CONTINUE.md'),
    continuation.brief.startsWith(notice) ? continuation.brief : notice + continuation.brief, 'utf8');
  if (continuation.context_only) {
    writeFileSync(join(stateDir, 'pending-files.json'), JSON.stringify({ files: manifest }, null, 2) + '\n', 'utf8');
  }
}

writeFileSync(join(stateDir, 'import-report.json'), JSON.stringify({
  imported_at: new Date().toISOString(), signer_key_id: body.signer.key_id,
  restored, manifest_paths: Object.keys(manifest),
}, null, 2) + '\n', 'utf8');

// Verify the imported audit chain as written - a receiver should know
// whether the history it just accepted is internally intact.
const auditLines = existsSync(join(stateDir, 'audit.jsonl'))
  ? readFileSync(join(stateDir, 'audit.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean) : [];
let prevHash = '0'.repeat(64), auditOk = true, auditCount = 0;
for (const line of auditLines) {
  try {
    const e = JSON.parse(line);
    const h = sha256(canonicalize({
      seq: e.seq, ts: e.ts, actor: e.actor, action: e.action,
      target: e.target, prev_hash: e.prev_hash,
    }));
    if (e.prev_hash !== prevHash || h !== e.hash) { auditOk = false; break; }
    prevHash = e.hash; auditCount++;
  } catch { auditOk = false; break; }
}

// --- recovery report -----------------------------------------------------------
const embeddedSet = new Set(Object.keys(contents));
const missing = Object.keys(manifest).filter((r) => !embeddedSet.has(r));
const tasks = Object.values(reg.tasks || {});
const nextTask = tasks.find((t) => t.status === 'active') || tasks.find((t) => t.status === 'pending');
const report = {
  ...(continuation?.context_only ? { context_only: true, files_note: CONTEXT_ONLY_NOTICE } : {}),
  project_id: body.project_id, target: targetRoot,
  files_restored: restored.length, files_missing: missing,
  audit_chain: auditOk ? `verified (${auditCount} entries)` : 'BROKEN - history was tampered or rehashed',
  // Anonymized ACLs carry capability names only ({required_capabilities});
  // pre-anonymization bundles carried the raw tool list.
  locker_tools_required: (() => {
    const lt = body.sections.acl && body.sections.acl.locker_tools;
    if (Array.isArray(lt)) return lt.filter((t) => t.required).map((t) => t.tool_id);
    if (lt && Array.isArray(lt.required_capabilities)) return lt.required_capabilities;
    return [];
  })(),
  next_action: continuation?.memory.history.at(-1)?.next || continuation?.memory.brief.next_steps[0]
    || (nextTask ? `task ${nextTask.task_id}: ${nextTask.name} (${nextTask.status})` : 'no tasks'),
  ...(continuation ? { agent_brief: 'state/CONTINUE.md' } : {}),
  license: grant
    ? { serial: grant.serial, licensee: grant.licensee.id, rights: grant.rights,
        expires_at: grant.expires_at || null, accepted: true }
    : null,
};
console.log('\n=== RECOVERY ===');
console.log(JSON.stringify(report, null, 1));

// For `qtr receive`; the standalone receiver itself never reports.
export const restoredWorkingTraveler = !!continuation && auditOk;
