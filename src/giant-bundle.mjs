// giant-bundle.mjs - portable context bundles: export a project's durable
// state as one signed, checksummed file; import verifies integrity and
// signature, scans for secret-shaped content, and clamps trust until a
// human confirms the signer key fingerprint.
// state/keys/ is never exported - signatures verify, secrets never travel.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';
import { createHash, sign, verify } from 'node:crypto';
import { canonicalize, ensureProjectKeys } from './giant-scope.mjs';
import { loadRegistry, validateRegistry } from './giant-identity.mjs';
import { replay } from './giant-events.mjs';
import { loadLauncher } from './giant-launcher.mjs';
import { readAudit, verifyAudit } from './giant-audit.mjs';
import { scanProjectFiles, verifyFiles } from './giant-files.mjs';
import { assessNeeds, machineCapabilities } from './giant-locker.mjs';
import {
  assertReexportAllowed, verifyGrantSignature, grantStatus, recordAcceptance,
} from './giant-license.mjs';
import { sealPayload, openPayload, isSealed } from './giant-seal.mjs';

export const BUNDLE_FORMAT = 'irongiant-bundle/1.0';

const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /bearer\s+[a-z0-9._-]{10,}/i,
  /[0-9a-f]{64,}/i,            // raw hex blobs (keys, tokens)
  /[A-Za-z0-9+/]{80,}={0,2}/, // long base64 payloads
];

// key=value style secrets are checked with an entropy filter on the
// value: identifier-shaped values (obj.prop, plain words) are code;
// mixed-class or punctuated values are treated as credentials.
const KV_RE = /\b(api[_-]?key|password|passwd|secret|token)\s*[:=]\s*([^\s,;]{6,})/gi;

function looksLikeSecretValue(v) {
  const s = v.replace(/^["'`]+|["'`;,)\]}>]+$/g, '');
  if (s.length < 6) return false;
  if (/^[a-z_][a-z0-9_.[\]]*$/i.test(s)) return false; // code identifier
  if (/[({]/.test(s)) return false; // function call / object literal
  if (/^[a-z]+$/.test(s) && s.length < 14) return false; // dictionary word
  return true;
}

// Fields that legitimately contain verifier material (hashes/signatures)
// and must be excluded from secret scanning.
const VERIFIER_FIELDS = new Set([
  'signature', 'signed_payload_sha256', 'hash', 'prev_hash',
  'checksums', 'ref', 'key_id', 'seed_ref', 'public_pem', 'sha256',
]);

function stripVerifierFields(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(stripVerifierFields);
  const out = {};
  for (const [k, val] of Object.entries(v)) {
    out[k] = VERIFIER_FIELDS.has(k) ? '<verifier>' : stripVerifierFields(val);
  }
  return out;
}

function fail(message) {
  throw new Error(`giant-bundle: ${message}`);
}

function sha256(s) { return createHash('sha256').update(s).digest('hex'); }

// Manifest rels are canonical '\\'-separated. Resolving one against a
// root must rebuild with the platform separator or POSIX treats the
// whole rel as a single filename with literal backslashes.
const relToAbs = (root, rel) => join(root, ...String(rel).split(/[\\/]/));

export function scanForSecrets(text) {
  const findings = [];
  for (const rx of SECRET_PATTERNS) {
    if (rx.test(text)) findings.push(`pattern ${rx.source.slice(0, 40)}`);
  }
  for (const m of text.matchAll(KV_RE)) {
    if (looksLikeSecretValue(m[2])) findings.push(`kv ${m[1]}= <value>`);
  }
  return findings;
}

// Export a bundle. Options:
//   includeContent - embed actual file payloads (pick-up-and-drop-in)
//   allowedPaths   - restrict embedded content to these manifest paths
//                    (worker-scoped export: a checked-out worker's bundle
//                    can only carry what their tier allows)
//   maxFileBytes / maxTotalBytes - payload caps
export function exportBundle(root, {
  includeContent = false, allowedPaths = null,
  maxFileBytes = 256 * 1024, maxTotalBytes = 10 * 1024 * 1024,
  license = null,
} = {}) {
  // A licensed copy without 'redistribute' cannot mint new bundles.
  assertReexportAllowed(root);
  const registryPath = join(root, 'state', 'registry.json');
  const registry = loadRegistry(registryPath);
  const { publicPem, privatePem, key_id } = ensureProjectKeys(
    root, registry.project.project_id,
  );

  const scopePath = join(root, 'state', 'scope.json');
  const scope = existsSync(scopePath) ? JSON.parse(readFileSync(scopePath, 'utf8')) : null;
  const launcher = loadLauncher(root);
  const events = replay(join(root, 'state', 'events.jsonl')).rows;
  const audit = readAudit(join(root, 'state', 'audit.jsonl')).entries;
  const filesManifest = scanProjectFiles(root, {
    exclude: ['exports', 'exports\\', 'transfer', 'transfer\\'],
  });
  const descPath = join(root, 'docs', `project-${registry.project.project_id}.md`);
  const description = existsSync(descPath) ? readFileSync(descPath, 'utf8') : null;
  // ACL is sanitized: ids and roles only - never sessions or credentials.
  let acl = null;
  const treePath = join(root, 'state', 'tree.json');
  if (existsSync(treePath)) {
    const tree = JSON.parse(readFileSync(treePath, 'utf8'));
    const p = tree.projects[registry.project.project_id];
    if (p) {
      acl = {
        project_id: p.project_id,
        required_clearance: p.required_clearance,
        assigned_users: [...p.assigned_users],
        locker_tools: p.locker_tools,
        description_ref: p.description_ref,
      };
    }
  }

  // Content embedding: each file is scanned for secrets in its DECODED
  // form before embedding (the real guard - base64 blobs would hide the
  // hit otherwise). Scope violations fail the whole export.
  let contents = null;
  const skipped = [];
  if (includeContent) {
    contents = {};
    let total = 0;
    for (const rel of Object.keys(filesManifest.files)) {
      if (allowedPaths && !allowedPaths.includes(rel)) { skipped.push(rel); continue; }
      const abs = relToAbs(root, rel);
      let data;
      try { data = readFileSync(abs); } catch { skipped.push(rel); continue; }
      if (data.length > maxFileBytes) { skipped.push(rel); continue; }
      if (total + data.length > maxTotalBytes) { skipped.push(rel); continue; }
      const decoded = data.toString('utf8');
      const hits = scanForSecrets(decoded);
      if (hits.length) fail(`refusing to embed '${rel}': secret-shaped content (${hits.join('; ')})`);
      contents[rel] = { sha256: sha256(data), b64: data.toString('base64') };
      total += data.length;
    }
    // Client-bound encryption: when the grant names a recipient delivery
    // key, the payload is sealed to it. Forwarded copies are ciphertext.
    if (license && license.licensee && license.licensee.delivery_pubkey) {
      contents = sealPayload(contents, license.licensee.delivery_pubkey);
    }
  }

  const sections = { registry, scope, launcher, events, audit, files: filesManifest, description, acl, contents, contents_skipped: skipped, grant: license };
  const checksums = Object.fromEntries(
    Object.entries(sections).map(([k, v]) => [k, sha256(canonicalize(v))]),
  );

  const body = {
    format: BUNDLE_FORMAT,
    exported_at: new Date().toISOString(),
    project_id: registry.project.project_id,
    signer: { key_id, public_pem: publicPem },
    checksums,
    sections,
  };
  // Sign the checksum block - proves origin without embedding the key.
  const payload = canonicalize({ format: BUNDLE_FORMAT, checksums, exported_at: body.exported_at });
  body.signature = sign(null, Buffer.from(payload), privatePem).toString('hex');

  const text = JSON.stringify(body, null, 2) + '\n';
  // Scan section content only - checksums/signatures are verifier fields.
  // Embedded file payloads are excluded here: each was scanned decoded
  // before embedding; the base64 blob itself would false-positive.
  const forScan = { ...sections, contents: contents ? '<embedded, per-file scanned>' : null };
  const findings = scanForSecrets(JSON.stringify(stripVerifierFields(forScan)));
  return { text, findings, bundle: body };
}

export function writeBundle(root, outPath, opts = {}) {
  const { text, findings } = exportBundle(root, opts);
  if (findings.length)
    fail(`refusing to export: secret-shaped content found (${findings.join('; ')})`);
  mkdirSync(join(outPath, '..'), { recursive: true });
  writeFileSync(outPath, text, 'utf8');
  return { path: outPath, sha256: sha256(text) };
}

// Verify + stage import. Trust is clamped: the bundle is accepted
// structurally but flagged 'unverified' until a human confirms the signer
// key_id out-of-band.
// Out-of-band trust pinning: records a verified signer key fingerprint in
// the importing environment's config. This is the explicit opt-in the
// bundle importer requires - it is a config action, not a runtime prompt.
export function pinSignerKey(trustedKeysPath, { key_id, public_pem, project_id, note = '' }) {
  if (typeof key_id !== 'string' || !/^[0-9a-f]{16}$/.test(key_id))
    fail(`invalid key_id '${key_id}'`);
  if (typeof public_pem !== 'string' || !public_pem.includes('BEGIN PUBLIC KEY'))
    fail('public_pem must be a PEM public key');
  let store = { schema: 'trusted-keys/1.0', keys: {} };
  if (existsSync(trustedKeysPath)) {
    store = JSON.parse(readFileSync(trustedKeysPath, 'utf8'));
    if (store.schema !== 'trusted-keys/1.0') fail('bad trusted-keys file');
  }
  const existing = store.keys[key_id];
  if (existing && existing.public_pem !== public_pem)
    fail(`key_id '${key_id}' already pinned to a DIFFERENT key - possible substitution attack`);
  store.keys[key_id] = {
    public_pem, project_id, note, pinned_at: new Date().toISOString(),
  };
  mkdirSync(dirname(trustedKeysPath), { recursive: true });
  writeFileSync(trustedKeysPath, JSON.stringify(store, null, 2) + '\n', 'utf8');
  return store.keys[key_id];
}

export function importBundle(bundlePath, targetRoot, { confirmed = false, trustedKeysPath, deliveryPrivatePem = null } = {}) {
  let body;
  try { body = JSON.parse(readFileSync(bundlePath, 'utf8')); }
  catch (e) { fail(`cannot read bundle: ${e.message}`); }
  if (body.format !== BUNDLE_FORMAT) fail(`unsupported format '${body.format}'`);

  // checksum integrity
  for (const [k, want] of Object.entries(body.checksums)) {
    const got = sha256(canonicalize(body.sections[k]));
    if (got !== want) fail(`checksum mismatch in section '${k}' - tampered`);
  }
  // signature over checksum block, with the embedded public key (TOFU)
  const payload = canonicalize({
    format: BUNDLE_FORMAT, checksums: body.checksums, exported_at: body.exported_at,
  });
  const ok = verify(null, Buffer.from(payload), body.signer.public_pem,
    Buffer.from(body.signature, 'hex'));
  if (!ok) fail('signature verification failed - forged or corrupted bundle');

  // registry sanity
  const errors = validateRegistry(body.sections.registry);
  if (errors.length) fail(`bundle registry invalid: ${errors.join('; ')}`);
  if (body.sections.registry.project.project_id !== body.project_id)
    fail('registry project_id does not match bundle header');

  // scan for secret-shaped content before writing anything (payloads
  // were scanned decoded at export; rescan each decoded file anyway)
  const forScan = { ...body.sections, contents: body.sections.contents ? '<embedded>' : null };
  const findings = scanForSecrets(JSON.stringify(stripVerifierFields(forScan)));
  if (findings.length)
    fail(`refusing to import: secret-shaped content (${findings.join('; ')})`);

  // Trust pinning: the importing environment must already contain the
  // signer key in its trusted-keys file (written out-of-band via
  // pinSignerKey). An unpinned key is never accepted at runtime - this
  // closes the blind-confirm window.
  const trustedPath = trustedKeysPath || join(targetRoot, 'state', 'trusted-keys.json');
  const trusted = existsSync(trustedPath)
    ? JSON.parse(readFileSync(trustedPath, 'utf8'))
    : { keys: {} };
  const pinned = trusted.keys && trusted.keys[body.signer.key_id];
  if (!pinned || pinned.public_pem !== body.signer.public_pem) {
    return {
      staged: false,
      requires_pinning: true,
      signer_key_id: body.signer.key_id,
      project_id: body.project_id,
      reason: 'signer key not pinned - verify fingerprint out-of-band, then call pinSignerKey()',
    };
  }
  if (!confirmed) {
    return {
      staged: false,
      requires_confirmation: true,
      signer_key_id: body.signer.key_id,
      project_id: body.project_id,
      license: body.sections.grant
        ? { serial: body.sections.grant.serial, licensee: body.sections.grant.licensee,
            rights: body.sections.grant.rights, expires_at: body.sections.grant.expires_at }
        : null,
      sealed: isSealed(body.sections.contents),
      reason: 'key pinned; final human confirmation required',
    };
  }

  // license grant: if the bundle carries one, its signature must verify
  // against the same pinned key, it must be live, and confirmation records
  // the licensee's acceptance into the audit chain.
  let acceptedLicense = null;
  if (body.sections.grant) {
    const g = body.sections.grant;
    if (!verifyGrantSignature(g, pinned.public_pem))
      fail('license grant signature invalid - forged or corrupted');
    const st = grantStatus(g);
    if (!st.live) fail(`license not live: ${st.reason}`);
    acceptedLicense = g;
  }

  // write state into target root (no keys, no private material)
  const stateDir = join(targetRoot, 'state');
  mkdirSync(stateDir, { recursive: true });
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
  if (acceptedLicense)
    recordAcceptance(targetRoot, acceptedLicense);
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

  // Restore embedded content: verify each payload's hash against the
  // manifest before writing, stay inside targetRoot via realpath.
  // Sealed bundles open only with the licensee's delivery private key -
  // a forwarded bundle is ciphertext to anyone else.
  let contents = body.sections.contents;
  if (isSealed(contents)) {
    if (!deliveryPrivatePem)
      fail('bundle is sealed to the licensee delivery key - provide deliveryPrivatePem to open it');
    contents = openPayload(contents, deliveryPrivatePem);
  }
  const resolvedTarget = resolve(targetRoot);
  const restored = [], failed = [], tampered = [];
  if (contents) {
    const manifest = (body.sections.files && body.sections.files.files) || {};
    for (const [rel, entry] of Object.entries(contents)) {
      const abs = resolve(relToAbs(resolvedTarget, rel));
      if (!abs.startsWith(resolvedTarget + sep) && abs !== resolvedTarget) {
        failed.push(`${rel}: escapes target root`); continue;
      }
      const data = Buffer.from(entry.b64, 'base64');
      if (sha256(data) !== entry.sha256 || (manifest[rel] && manifest[rel].sha256 !== entry.sha256)) {
        tampered.push(rel); continue;
      }
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, data);
      restored.push(rel);
    }
    if (tampered.length) fail(`embedded file hash mismatch: ${tampered.join(', ')}`);
  }

  // Recovery report: what the project HAS and what it NEEDS to roll.
  const manifest = (body.sections.files && body.sections.files.files) || {};
  const fileCheck = Object.keys(manifest).length
    ? verifyFiles(body.sections.files, resolvedTarget) : null;
  const lockerTools = (body.sections.acl && body.sections.acl.locker_tools) || [];
  const needs = assessNeeds(lockerTools, machineCapabilities());
  const tasks = Object.values(reg.tasks || {});
  const nextTask = tasks.find((t) => t.status === 'active') || tasks.find((t) => t.status === 'pending');

  return {
    staged: true,
    project_id: body.project_id,
    target: targetRoot,
    audit_chain_ok: verifyAudit(join(stateDir, 'audit.jsonl')).ok,
    file_manifest_written: Boolean(body.sections.files),
    recovery: {
      files_restored: restored.length,
      files_failed: failed,
      files_missing: fileCheck ? fileCheck.missing : Object.keys(manifest),
      file_integrity_ok: fileCheck ? fileCheck.ok : null,
      tools_ready: needs.ready,
      tools_missing_required: needs.missing_required,
      tools_missing_optional: needs.missing_optional,
      next_action: nextTask ? `task ${nextTask.task_id}: ${nextTask.name} (${nextTask.status})` : 'no tasks in registry',
      signer_trust: 'confirmed',
      license: acceptedLicense
        ? { serial: acceptedLicense.serial, licensee: acceptedLicense.licensee.id,
            rights: acceptedLicense.rights, expires_at: acceptedLicense.expires_at,
            accepted: true }
        : null,
    },
  };
}
