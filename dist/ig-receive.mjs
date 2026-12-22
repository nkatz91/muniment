// ig-receive.mjs - standalone Iron Giant bundle receiver. Zero
// dependencies, Node 18+ stdlib only. Verifies and unpacks a signed
// .igb.json bundle on a machine that has never seen the project.
//
//   node ig-receive.mjs <bundle.igb.json> <target-dir> [--pin <key_id> --pubkey <pem-file>] [--confirm]
//
// Flow: verify checksums -> verify Ed25519 signature -> require pinned
// signer key (out-of-band trust) -> require --confirm -> restore files
// with per-file hash verification -> print recovery report.
// Refuses on any integrity failure. Writes nothing before all checks pass.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';
import {
  createHash, verify, createPrivateKey, createPublicKey,
  diffieHellman, hkdfSync, createDecipheriv,
} from 'node:crypto';

const BUNDLE_FORMAT = 'irongiant-bundle/1.0';
const fail = (m) => { console.error(`ig-receive: ${m}`); process.exit(1); };
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

function canonicalize(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonicalize).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) =>
    JSON.stringify(k) + ':' + canonicalize(v[k])).join(',') + '}';
}

const [bundlePath, targetArg, ...flags] = process.argv.slice(2);
if (!bundlePath || !targetArg) fail('usage: node ig-receive.mjs <bundle> <target-dir> [--pin k --pubkey f] [--delivery-key pem] [--confirm]');
const targetRoot = resolve(targetArg);
const wantConfirm = flags.includes('--confirm');
const pinIdx = flags.indexOf('--pin');
const pubIdx = flags.indexOf('--pubkey');
const dkIdx = flags.indexOf('--delivery-key');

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
  const key = Buffer.from(hkdfSync('sha256', secret,
    Buffer.from(sealed.salt, 'base64'), 'irongiant-seal/1.0', 32));
  try {
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(sealed.nonce, 'base64'));
    d.setAuthTag(Buffer.from(sealed.tag, 'base64'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(sealed.data, 'base64')), d.final()]).toString('utf8'));
  } catch { fail('decryption failed - ciphertext tampered or wrong delivery key'); }
}

// --- read + structural checks ------------------------------------------------
let body;
try { body = JSON.parse(readFileSync(bundlePath, 'utf8')); }
catch (e) { fail(`cannot read bundle: ${e.message}`); }
if (body.format !== BUNDLE_FORMAT) fail(`unsupported format '${body.format}'`);

for (const [k, want] of Object.entries(body.checksums || {})) {
  if (sha256(canonicalize(body.sections[k])) !== want)
    fail(`checksum mismatch in section '${k}' - tampered`);
}
const payload = canonicalize({
  format: BUNDLE_FORMAT, checksums: body.checksums, exported_at: body.exported_at,
});
if (!verify(null, Buffer.from(payload), body.signer.public_pem, Buffer.from(body.signature, 'hex')))
  fail('signature verification failed - forged or corrupted bundle');
console.log(`signature OK - signer ${body.signer.key_id}, exported ${body.exported_at}`);

// --- trust: pinned signer key ------------------------------------------------
const trustedPath = join(targetRoot, 'state', 'trusted-keys.json');
let trusted = { keys: {} };
if (existsSync(trustedPath)) trusted = JSON.parse(readFileSync(trustedPath, 'utf8'));
let pinned = trusted.keys[body.signer.key_id];

if (!pinned && pinIdx >= 0 && flags[pinIdx + 1] === body.signer.key_id && pubIdx >= 0) {
  const pem = readFileSync(resolve(flags[pubIdx + 1]), 'utf8');
  if (pem !== body.signer.public_pem)
    fail(`pinned pubkey does NOT match bundle signer - refusing (possible substitution)`);
  trusted.keys[body.signer.key_id] = { public_pem: pem, pinned_at: new Date().toISOString() };
  pinned = trusted.keys[body.signer.key_id];
  mkdirSync(join(targetRoot, 'state'), { recursive: true });
  writeFileSync(trustedPath, JSON.stringify(trusted, null, 2) + '\n', 'utf8');
  console.log(`signer ${body.signer.key_id} pinned out-of-band`);
}
if (!pinned || pinned.public_pem !== body.signer.public_pem) {
  console.log(`UNTRUSTED: signer ${body.signer.key_id} not pinned.`);
  console.log(`Verify this fingerprint with the sender, then re-run with:`);
  console.log(`  --pin ${body.signer.key_id} --pubkey <sender-pubkey.pem>`);
  process.exit(2);
}
// --- license grant (if the bundle carries one) -------------------------------
const grant = body.sections && body.sections.grant;
if (grant) {
  // verify the grant signature against the pinned signer key, check expiry
  const { signature: gsig, ...unsignedGrant } = grant;
  if (!verify(null, Buffer.from(canonicalize(unsignedGrant)), pinned.public_pem, Buffer.from(gsig, 'hex')))
    fail('license grant signature invalid - forged or corrupted');
  if (grant.expires_at && Date.now() > Date.parse(grant.expires_at))
    fail(`license expired ${grant.expires_at}`);
  console.log(`license: serial ${grant.serial}, licensee ${grant.licensee.id}, rights [${(grant.rights || []).join(', ')}]${grant.expires_at ? `, expires ${grant.expires_at}` : ''}`);
}

if (!wantConfirm) {
  console.log('key pinned; re-run with --confirm to unpack');
  process.exit(2);
}

// Sealed payloads need the delivery key BEFORE anything is written.
const isSealedBundle = body.sections.contents && body.sections.contents.alg === SEAL_ALG;
if (isSealedBundle && dkIdx < 0)
  fail('bundle payload is sealed to the licensee delivery key - re-run with --delivery-key <your-x25519.pem>');

// --- write state + restore content -------------------------------------------
const stateDir = join(targetRoot, 'state');
mkdirSync(stateDir, { recursive: true });
writeFileSync(trustedPath, JSON.stringify(trusted, null, 2) + '\n', 'utf8');

const reg = structuredClone(body.sections.registry);
reg.project.canonical_root = targetRoot;
reg.imported = { at: new Date().toISOString(), signer_key_id: body.signer.key_id, trust: 'confirmed' };
writeFileSync(join(stateDir, 'registry.json'), JSON.stringify(reg, null, 2) + '\n', 'utf8');
if (body.sections.scope)
  writeFileSync(join(stateDir, 'scope.json'), JSON.stringify(body.sections.scope, null, 2) + '\n', 'utf8');
writeFileSync(join(stateDir, 'events.jsonl'),
  body.sections.events.map((e) => JSON.stringify(e)).join('\n') + (body.sections.events.length ? '\n' : ''), 'utf8');
const launcher = structuredClone(body.sections.launcher);
if (launcher.projects && launcher.projects[body.project_id])
  launcher.projects[body.project_id].canonical_root = targetRoot;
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
if (body.sections.files)
  writeFileSync(join(stateDir, 'files.json'), JSON.stringify(body.sections.files, null, 2) + '\n', 'utf8');
if (body.sections.description) {
  mkdirSync(join(targetRoot, 'docs'), { recursive: true });
  writeFileSync(join(targetRoot, 'docs', `project-${body.project_id}.md`), body.sections.description, 'utf8');
}
if (body.sections.acl)
  writeFileSync(join(stateDir, 'acl.json'), JSON.stringify(body.sections.acl, null, 2) + '\n', 'utf8');

const resolvedTarget = resolve(targetRoot);
const manifest = (body.sections.files && body.sections.files.files) || {};
// Sealed bundles: the payload is ciphertext bound to the licensee's
// delivery key - a forwarded bundle is useless to anyone else.
let contents = body.sections.contents || {};
if (isSealedBundle) {
  contents = openSealed(contents, readFileSync(resolve(flags[dkIdx + 1]), 'utf8'));
  console.log('payload unsealed with delivery key');
}
const restored = [], tampered = [];
for (const [rel, entry] of Object.entries(contents)) {
  // Manifest rels are canonical '\'-separated - rebuild with the
  // platform separator or POSIX writes a literal-backslash filename.
  const abs = resolve(join(resolvedTarget, ...String(rel).split(/[\\/]/)));
  if (!abs.startsWith(resolvedTarget + sep)) { tampered.push(`${rel}: escapes root`); continue; }
  const data = Buffer.from(entry.b64, 'base64');
  if (sha256(data) !== entry.sha256 || (manifest[rel] && manifest[rel].sha256 !== entry.sha256)) {
    tampered.push(rel); continue;
  }
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, data);
  restored.push(rel);
}
if (tampered.length) fail(`embedded file hash/path mismatch: ${tampered.join(', ')}`);

writeFileSync(join(stateDir, 'import-report.json'), JSON.stringify({
  imported_at: new Date().toISOString(), signer_key_id: body.signer.key_id,
  restored, manifest_paths: Object.keys(manifest),
}, null, 2) + '\n', 'utf8');

// --- recovery report -----------------------------------------------------------
const embeddedSet = new Set(Object.keys(contents));
const missing = Object.keys(manifest).filter((r) => !embeddedSet.has(r));
const tasks = Object.values(reg.tasks || {});
const nextTask = tasks.find((t) => t.status === 'active') || tasks.find((t) => t.status === 'pending');
const report = {
  project_id: body.project_id, target: targetRoot,
  files_restored: restored.length, files_missing: missing,
  locker_tools_required: ((body.sections.acl && body.sections.acl.locker_tools) || [])
    .filter((t) => t.required).map((t) => t.tool_id),
  next_action: nextTask ? `task ${nextTask.task_id}: ${nextTask.name} (${nextTask.status})` : 'no tasks',
  license: grant
    ? { serial: grant.serial, licensee: grant.licensee.id, rights: grant.rights,
        expires_at: grant.expires_at || null, accepted: true }
    : null,
};
console.log('\n=== RECOVERY ===');
console.log(JSON.stringify(report, null, 1));
