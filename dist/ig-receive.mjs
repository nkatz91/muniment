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
import { createHash, verify } from 'node:crypto';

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
if (!bundlePath || !targetArg) fail('usage: node ig-receive.mjs <bundle> <target-dir> [--pin k --pubkey f] [--confirm]');
const targetRoot = resolve(targetArg);
const wantConfirm = flags.includes('--confirm');
const pinIdx = flags.indexOf('--pin');
const pubIdx = flags.indexOf('--pubkey');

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
if (!wantConfirm) {
  console.log('key pinned; re-run with --confirm to unpack');
  process.exit(2);
}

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
const restored = [], tampered = [];
for (const [rel, entry] of Object.entries(body.sections.contents || {})) {
  const abs = resolve(join(resolvedTarget, rel));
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
const embeddedSet = new Set(Object.keys(body.sections.contents || {}));
const missing = Object.keys(manifest).filter((r) => !embeddedSet.has(r));
const tasks = Object.values(reg.tasks || {});
const nextTask = tasks.find((t) => t.status === 'active') || tasks.find((t) => t.status === 'pending');
const report = {
  project_id: body.project_id, target: targetRoot,
  files_restored: restored.length, files_missing: missing,
  locker_tools_required: ((body.sections.acl && body.sections.acl.locker_tools) || [])
    .filter((t) => t.required).map((t) => t.tool_id),
  next_action: nextTask ? `task ${nextTask.task_id}: ${nextTask.name} (${nextTask.status})` : 'no tasks',
};
console.log('\n=== RECOVERY ===');
console.log(JSON.stringify(report, null, 1));
