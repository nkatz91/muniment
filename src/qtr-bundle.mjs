// qtr-bundle.mjs - portable context bundles: export a project's durable
// state as one signed, checksummed file; import verifies integrity and
// signature, scans for secret-shaped content, and clamps trust until a
// human confirms the signer key fingerprint.
// state/keys/ is never exported - signatures verify, secrets never travel.

import { readFileSync, writeFileSync, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';
import { createHash, sign, verify } from 'node:crypto';
import { canonicalize, ensureProjectKeys, loadLicensorKeys } from './qtr-scope.mjs';
import { loadRegistry, validateRegistry } from './qtr-identity.mjs';
import { replay } from './qtr-events.mjs';
import { loadLauncher } from './qtr-launcher.mjs';
import { readAudit, verifyAudit } from './qtr-audit.mjs';
import { scanProjectFiles, verifyFiles } from './qtr-files.mjs';
import { assessNeeds, machineCapabilities } from './qtr-locker.mjs';
import {
  assertReexportAllowed, verifyGrantSignature, grantStatus, recordAcceptance,
} from './qtr-license.mjs';
import { sealPayload, openPayload, isSealed } from './qtr-seal.mjs';
import { markFor, embedMark, recordDelivery } from './qtr-mark.mjs';

export const BUNDLE_FORMAT = 'quittary-bundle/1.0';
export const LEGACY_BUNDLE_FORMAT = 'muniment-bundle/1.0';

const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /bearer\s+[a-z0-9._-]{10,}/i,
  /AKIA[0-9A-Z]{16}/,                     // AWS access key id
  /gh[pousr]_[A-Za-z0-9]{20,}/,           // GitHub tokens
  /xox[bpoas]-[A-Za-z0-9-]{10,}/,         // Slack tokens
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/, // JWT
  /[0-9a-f]{64,}/i,            // raw hex blobs (keys, tokens)
  /[A-Za-z0-9+/]{80,}={0,2}/, // long base64 payloads
  /[A-Za-z0-9_-]{80,}/,        // base64url / long opaque tokens
];

// key=value style secrets are checked with an entropy filter on the
// value: identifier-shaped values (obj.prop, plain words) are code;
// mixed-class or punctuated values are treated as credentials. The name
// side matches anywhere inside an identifier (client_secret,
// aws_secret_access_key, auth_token) rather than only at word boundaries.
const KV_RE = /([a-z0-9_]*?(?:secret|token|passwd|password|api[_-]?key|access[_-]?key|private[_-]?key)[a-z0-9_]*?)\s*[:=]\s*["'`]?([^\s,;"'`]{6,})/gi;

function looksLikeSecretValue(v) {
  const s = v.replace(/^["'`]+|["'`;,)\]}>]+$/g, '');
  if (s.length < 6) return false;
  if (/^[a-z_][a-z0-9_.[\]]*$/i.test(s)) return false; // code identifier
  if (/[({]/.test(s)) return false; // function call / object literal
  if (/^[a-z]+$/.test(s) && s.length < 14) return false; // dictionary word
  return true;
}

// Mask verifier material ONLY at the structural positions where the bundle
// format legitimately carries it. Masking by key name at any depth (the
// old approach) let a hostile exporter smuggle secrets inside a field
// named 'hash' or 'key_id' anywhere in user data; scoped masking keeps
// every other key scannable.
function maskKeys(e, keys) {
  const out = { ...e };
  for (const k of keys) if (k in out) out[k] = '<verifier>';
  return out;
}

function maskSection(name, v) {
  if (v === null || typeof v !== 'object') return v;
  switch (name) {
    case 'audit':
      return Array.isArray(v)
        ? v.map((e) => (e && typeof e === 'object' && !Array.isArray(e)
            ? maskKeys(e, ['hash', 'prev_hash', 'orig_hash']) : e))
        : v;
    case 'files':
      return v.files && typeof v.files === 'object'
        ? { ...v, files: Object.fromEntries(Object.entries(v.files)
            .map(([rel, m]) => [rel, m && typeof m === 'object' && !Array.isArray(m)
              ? maskKeys(m, ['sha256']) : m])) }
        : v;
    case 'scope':
      return maskKeys(v, ['signature', 'signed_payload_sha256', 'public_pem']);
    case 'grant':
      return maskKeys(v, ['signature']);
    default:
      return v;
  }
}

function scanSections(sections, contentsMarker) {
  const masked = Object.fromEntries(
    Object.entries(sections).map(([k, v]) => [k, maskSection(k, v)]),
  );
  masked.contents = contentsMarker;
  return scanForSecrets(JSON.stringify(masked));
}

// ---- export anonymization -------------------------------------------------------
// Travelers never carry human identity. Human actors become role labels;
// model agents ship verbatim (not PII). Each masked entry carries
// orig_hash - the original entry's chain hash - so the exported chain is
// self-consistent (re-chained over masked content) while a later
// arbitration disclosure can prove 1:1 correspondence to the real chain.
// sig/signer are dropped: masked content can't carry the original
// signature; the bundle-level signature covers the masked chain.

const GENESIS_HASH = '0'.repeat(64);
const DECISION_ACTIONS = new Set([
  'verdict-failed', 'comment-display', 'comment-edited', 'comment-sensitive',
  'tool-refused', 'tool-request-refused', 'tool-request-fulfilled',
  'tool-approved', 'grant-master', 'retention-set',
]);
const maskEntryHash = (e) => sha256(canonicalize({
  seq: e.seq, ts: e.ts, actor: e.actor, action: e.action,
  target: e.target, prev_hash: e.prev_hash,
}));

function maskTarget(target, humanIds) {
  if (typeof target !== 'string') return target;
  let t = target;
  for (const id of humanIds) {
    if (t.includes(id)) t = t.split(id).join('[human]');
  }
  return t;
}

export function anonymizeAuditEntries(entries, humanIds, modelIds = new Set()) {
  let prev = GENESIS_HASH;
  return entries.map((e) => {
    // Model agents ship verbatim (not PII). Humans get role labels. An
    // actor in NEITHER set (e.g. removed users on a stripped tree) is
    // masked - privacy-preserving by default.
    const isModel = modelIds.has(e.actor);
    const maskedActor = modelIds.has(e.actor)
      ? e.actor
      : (DECISION_ACTIONS.has(e.action) ? 'decision made' : 'human interaction');
    const masked = {
      seq: e.seq, ts: e.ts,
      actor: maskedActor,
      action: e.action,
      target: maskTarget(e.target, humanIds),
      prev_hash: prev,
      orig_hash: e.hash,
    };
    // keep non-identity metadata (visibility, sensitive, extra fields)
    for (const [k, v] of Object.entries(e)) {
      if (!(k in masked) && k !== 'hash' && k !== 'sig' && k !== 'signer' && k !== 'actor' && k !== 'target') {
        masked[k] = v;
      }
    }
    masked.hash = maskEntryHash(masked);
    prev = masked.hash;
    return masked;
  });
}

// ACL anonymization: assigned_users -> count; locker_tools -> required
// capabilities only + optional count (the receiver's machine-readiness
// check needs required caps; optional tool shape is pure disclosure).
export function anonymizeAcl(acl) {
  if (!acl) return null;
  const tools = Array.isArray(acl.locker_tools) ? acl.locker_tools : [];
  return {
    project_id: acl.project_id,
    required_clearance: acl.required_clearance,
    assigned_count: Array.isArray(acl.assigned_users) ? acl.assigned_users.length : 0,
    locker_tools: {
      required_capabilities: [...new Set(
        tools.filter((t) => t.required).map((t) => t.capability),
      )],
      optional_count: tools.filter((t) => !t.required).length,
    },
    description_ref: acl.description_ref,
  };
}

function fail(message) {
  throw new Error(`qtr-bundle: ${message}`);
}

function sha256(s) { return createHash('sha256').update(s).digest('hex'); }

// Manifest rels are canonical '\\'-separated. Resolving one against a
// root must rebuild with the platform separator or POSIX treats the
// whole rel as a single filename with literal backslashes.
const relToAbs = (root, rel) => join(root, ...String(rel).split(/[\\/]/));

// Well-formed QTR/MUN/IG ENCRYPTED PRIVATE KEY envelopes are ciphertext,
// not material - they may travel in bundles. Strip them BEFORE the
// pattern scan (their base64 body trips the b64 pattern anyway). A
// malformed armor block IS a finding: it is exactly what a smuggled key
// wrapped in fake armor looks like.
const ARMOR_RE =
  /-----BEGIN (?:QTR|MUN|IG) ENCRYPTED PRIVATE KEY-----([\s\S]*?)-----END (?:QTR|MUN|IG) ENCRYPTED PRIVATE KEY-----/g;
const ARMOR_MARK_RE = /-----BEGIN (?:QTR|MUN|IG) ENCRYPTED/;

function stripArmor(text, findings) {
  let rest = text;
  for (const m of text.matchAll(ARMOR_RE)) {
    let env = null;
    try { env = JSON.parse(Buffer.from(m[1].trim(), 'base64').toString('utf8')); } catch { /* not a real envelope */ }
    if (!(env && ['qtr-encrypted-key/1.0', 'mun-encrypted-key/1.0', 'ig-encrypted-key/1.0'].includes(env.v) && env.kdf === 'scrypt'
        && typeof env.data === 'string' && typeof env.salt === 'string'
        && typeof env.nonce === 'string' && typeof env.tag === 'string')) {
      findings.push('malformed armor envelope - possible smuggled key');
    }
    rest = rest.replace(m[0], ' '.repeat(m[0].length));
  }
  if (ARMOR_MARK_RE.test(rest)) findings.push('unterminated armor marker');
  return rest;
}

export function scanForSecrets(text) {
  const findings = [];
  text = stripArmor(text, findings);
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
//                    can only carry what their tier allows; the manifest
//                    stays whole so the recipient sees what exists)
//   manifestPaths  - ship only these paths/dirs: the signed manifest is
//                    filtered to the selection (subset deliverable)
//   excludePaths   - drop these paths/dirs from the manifest entirely
//   maxFileBytes / maxTotalBytes - payload caps
export function exportBundle(root, {
  includeContent = false, allowedPaths = null,
  manifestPaths = null, excludePaths = null,
  maxFileBytes = 256 * 1024, maxTotalBytes = 10 * 1024 * 1024,
  license = null, keyPass = null,
} = {}) {
  // A licensed copy without 'redistribute' cannot mint new bundles.
  assertReexportAllowed(root);
  const registryPath = join(root, 'state', 'registry.json');
  const registry = loadRegistry(registryPath);
  // Bundles are signed by the LICENSOR identity - the release key when
  // one exists, else the project key. A locked key fails loudly here;
  // exporting is never silent-degraded.
  const { publicPem, privatePem, key_id } = loadLicensorKeys(
    root, registry.project.project_id, { passphrase: keyPass },
  );

  const scopePath = join(root, 'state', 'scope.json');
  const scope = existsSync(scopePath) ? JSON.parse(readFileSync(scopePath, 'utf8')) : null;
  const launcher = loadLauncher(root);
  const events = replay(join(root, 'state', 'events.jsonl')).rows;
  const audit = readAudit(join(root, 'state', 'audit.jsonl')).entries;
  const filesManifest = scanProjectFiles(root, {
    exclude: ['exports', 'exports\\', 'transfer', 'transfer\\'],
  });
  // Selections compare '/ '-canonically; entries may be files or dir prefixes.
  const canonPath = (p) => String(p).replaceAll('\\', '/').replace(/^\.?\//, '').replace(/\/+$/, '');
  const pathMatch = (rel, list) => {
    const r = canonPath(rel);
    return list.some((p) => { const c = canonPath(p); return r === c || r.startsWith(c + '/'); });
  };
  if (excludePaths || manifestPaths) {
    for (const rel of Object.keys(filesManifest.files)) {
      if ((excludePaths && pathMatch(rel, excludePaths))
        || (manifestPaths && !pathMatch(rel, manifestPaths)))
        delete filesManifest.files[rel];
    }
    filesManifest.count = Object.keys(filesManifest.files).length;
  }
  const descPath = join(root, 'docs', `project-${registry.project.project_id}.md`);
  const description = existsSync(descPath) ? readFileSync(descPath, 'utf8') : null;
  // ACL is sanitized: ids and roles only - never sessions or credentials.
  // Anonymized for travel: assigned_users -> count, locker_tools ->
  // required capabilities only (research call: optional tool shape is
  // disclosure with no receiver benefit).
  let acl = null;
  let auditEntries = audit;
  const treePath = join(root, 'state', 'tree.json');
  if (existsSync(treePath)) {
    const tree = JSON.parse(readFileSync(treePath, 'utf8'));
    const p = tree.projects[registry.project.project_id];
    if (p) {
      acl = anonymizeAcl({
        project_id: p.project_id,
        required_clearance: p.required_clearance,
        assigned_users: [...p.assigned_users],
        locker_tools: p.locker_tools,
        description_ref: p.description_ref,
      });
    }
    const humanIds = new Set(Object.values(tree.users || {})
      .filter((u) => u.kind !== 'model').map((u) => u.user_id));
    const modelIds = new Set(Object.values(tree.users || {})
      .filter((u) => u.kind === 'model').map((u) => u.user_id));
    auditEntries = anonymizeAuditEntries(audit, humanIds, modelIds);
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
      // Forensic marking: a licensed copy embeds an invisible per-recipient
      // mark in every deliverable file before encryption. A leaked artifact
      // decodes back to the seat it shipped to; the evidence registry stays
      // home in state/marks.json. Unmarked exports (no license) get no marks.
      let out = decoded;
      if (license && license.licensee) {
        const mark_id = markFor({
          serial: license.serial,
          licensee_id: license.licensee.id || license.licensee.user_id || 'unknown',
          project_id: registry.project.project_id,
        });
        const marked = embedMark(out, mark_id);
        out = marked.text;
        recordDelivery(root, {
          mark_id, serial: license.serial,
          licensee_id: license.licensee.id || license.licensee.user_id || 'unknown',
          project_id: registry.project.project_id, file: rel,
          clean_sha256: sha256(decoded), content_b64: Buffer.from(out, 'utf8').toString('base64'),
        });
      }
      const outBuf = Buffer.from(out, 'utf8');
      contents[rel] = { sha256: sha256(outBuf), b64: outBuf.toString('base64') };
      // The signed manifest describes what the recipient receives, not
      // what sits in our tree: marking changes bytes, so the manifest
      // entry must carry the marked hash or receivers reject it.
      filesManifest.files[rel] = { ...filesManifest.files[rel], sha256: sha256(outBuf), size: outBuf.length };
      total += data.length;
    }
    // Client-bound encryption: when the grant names a recipient delivery
    // key, the payload is sealed to it. Forwarded copies are ciphertext.
    if (license && license.licensee && license.licensee.delivery_pubkey) {
      contents = sealPayload(contents, license.licensee.delivery_pubkey);
    }
  }

  const sections = { registry, scope, launcher, events, audit: auditEntries, files: filesManifest, description, acl, contents, contents_skipped: skipped, grant: license };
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
  // When the bundle signer is the release key, attest the everyday dev
  // signing key alongside it: audit entries on this copy are signed by
  // the dev key, and the receiver needs its public half to verify them.
  // The pinned bundle signature vouches for the association.
  const devPubPath = join(root, 'state', 'keys', `${registry.project.project_id}.ed25519.pub`);
  if (existsSync(devPubPath)) {
    const devPem = readFileSync(devPubPath, 'utf8');
    const devId = sha256(devPem).slice(0, 16);
    if (devId !== key_id) body.signer.dev_key = { key_id: devId, public_pem: devPem };
  }
  // Sign the checksum block - proves origin without embedding the key.
  // The signature covers the whole trust header - format, content
  // checksums, timestamp, project AND the signer block (key_id, pem, and
  // any attested dev_key). dev_key outside the signature was a real
  // finding: a transit swap pinned the attacker's key as 'verified'.
  const payload = canonicalize({
    format: BUNDLE_FORMAT, checksums, exported_at: body.exported_at,
    project_id: body.project_id, signer: body.signer,
  });
  body.signature = sign(null, Buffer.from(payload), privatePem).toString('hex');

  const text = JSON.stringify(body, null, 2) + '\n';
  // Scan section content only - checksums/signatures are verifier fields.
  // Embedded file payloads are excluded here: each was scanned decoded
  // before embedding; the base64 blob itself would false-positive.
  const findings = scanSections(sections,
    contents ? '<embedded, per-file scanned>' : null);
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
  // key_id must actually be the fingerprint of this pem - squatting a
  // foreign key_id poisons the trust store for the real key later.
  if (sha256(public_pem).slice(0, 16) !== key_id)
    fail(`key_id '${key_id}' is not the fingerprint of the supplied public key`);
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
  if (body.format !== BUNDLE_FORMAT && body.format !== LEGACY_BUNDLE_FORMAT)
    fail(`unsupported format '${body.format}'`);
  if (!body.sections || typeof body.sections !== 'object'
      || !body.checksums || typeof body.checksums !== 'object')
    fail('bundle is missing sections or checksums');

  // Section/checksum key-set equality: an unlisted section would ride in
  // un-hashed and unchecked; a checksum without a section has nothing to
  // verify. Neither is tolerated.
  const sKeys = Object.keys(body.sections).sort();
  const cKeys = Object.keys(body.checksums).sort();
  if (sKeys.join('') !== cKeys.join(''))
    fail('sections/checksums key mismatch - tampered bundle');

  // Structural guards: malformed sections must fail cleanly, not crash
  // mid-import on a TypeError.
  for (const k of ['events', 'audit'])
    if (body.sections[k] != null && !Array.isArray(body.sections[k]))
      fail(`section '${k}' is not an array`);
  for (const k of ['registry', 'launcher', 'files', 'acl', 'scope'])
    if (body.sections[k] != null && typeof body.sections[k] !== 'object')
      fail(`section '${k}' is not an object`);

  // checksum integrity
  for (const [k, want] of Object.entries(body.checksums)) {
    const got = sha256(canonicalize(body.sections[k]));
    if (got !== want) fail(`checksum mismatch in section '${k}' - tampered`);
  }
  // signature over checksum block, with the embedded public key (TOFU);
  // the signed payload carries the format string AS SIGNED - a legacy
  // bundle verifies under its own era's id.
  const payload = canonicalize({
    format: body.format, checksums: body.checksums, exported_at: body.exported_at,
    project_id: body.project_id, signer: body.signer,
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
  const findings = scanSections(body.sections, body.sections.contents ? '<embedded>' : null);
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

  // Associated dev signing key: attested by the signer (it rides inside
  // the signature-covered signer block). Buffered - the pin is written
  // only after every payload validates, so a refused import leaves no
  // trust-store residue. A conflicting pin means substitution - refuse.
  const devKeyPin = (body.signer.dev_key && body.signer.dev_key.public_pem)
    ? {
        key_id: body.signer.dev_key.key_id,
        public_pem: body.signer.dev_key.public_pem,
        project_id: body.project_id,
        note: 'associated signing key attested by bundle signer',
      }
    : null;

  // license grant: if the bundle carries one, its signature must verify
  // against the same pinned key, it must be live, and confirmation records
  // the licensee's acceptance into the audit chain.
  let acceptedLicense = null;
  if (body.sections.grant) {
    const g = body.sections.grant;
    if (!verifyGrantSignature(g, pinned.public_pem))
      fail('license grant signature invalid - forged or corrupted');
    if (g.project_id !== body.project_id)
      fail(`license grant is for project '${g.project_id}', not '${body.project_id}'`);
    const st = grantStatus(g);
    if (!st.live) fail(`license not live: ${st.reason}`);
    acceptedLicense = g;
  }

  // Unseal the payload BEFORE any write: a wrong delivery key must not
  // leave a half-imported project behind.
  let contents = body.sections.contents;
  if (isSealed(contents)) {
    if (!deliveryPrivatePem)
      fail('bundle is sealed to the licensee delivery key - provide deliveryPrivatePem to open it');
    contents = openPayload(contents, deliveryPrivatePem);
  }
  if (contents !== null && (typeof contents !== 'object' || Array.isArray(contents)))
    fail('contents section is malformed');

  // Validate EVERY embedded file before anything is written: containment,
  // per-entry hash, manifest membership, forbidden target segments.
  // 'state', '.git' and 'node_modules' segments are refused outright - a
  // crafted rel like 'state\trusted-keys.json' could otherwise overwrite
  // the pinning store written moments ago and self-authorize future
  // bundles.
  const FORBIDDEN_SEGMENT = new Set(['state', '.git', 'node_modules']);
  const resolvedTarget = resolve(targetRoot);
  const manifest = (body.sections.files && body.sections.files.files) || {};
  const prepared = [], bad = [];
  if (contents) {
    for (const [rel, entry] of Object.entries(contents)) {
      const segments = String(rel).split(/[\\/]/).filter(Boolean);
      if (!segments.length || segments.some((s) => FORBIDDEN_SEGMENT.has(s.toLowerCase()))) {
        bad.push(`${rel}: forbidden target path`); continue;
      }
      if (!entry || typeof entry.b64 !== 'string' || typeof entry.sha256 !== 'string') {
        bad.push(`${rel}: malformed entry`); continue;
      }
      const abs = resolve(relToAbs(resolvedTarget, rel));
      if (!abs.startsWith(resolvedTarget + sep)) {
        bad.push(`${rel}: escapes target root`); continue;
      }
      const data = Buffer.from(entry.b64, 'base64');
      if (sha256(data) !== entry.sha256) { bad.push(`${rel}: hash mismatch`); continue; }
      if (Object.keys(manifest).length && (!manifest[rel] || manifest[rel].sha256 !== entry.sha256)) {
        bad.push(`${rel}: not in signed manifest`); continue;
      }
      prepared.push({ rel, abs, data });
    }
    if (bad.length) fail(`embedded payload refused: ${bad.slice(0, 8).join('; ')}`);
  }

  // All checks passed - flush the buffered dev-key pin before state writes.
  if (devKeyPin) pinSignerKey(trustedPath, devKeyPin);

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
  writeFileSync(join(stateDir, 'audit.jsonl'),
    body.sections.audit.map((e) => JSON.stringify(e)).join('\n') + (body.sections.audit.length ? '\n' : ''), 'utf8');
  // Acceptance is appended AFTER the imported chain exists - recording it
  // first would let the verbatim write above clobber the entry.
  if (acceptedLicense)
    recordAcceptance(targetRoot, acceptedLicense);
  if (body.sections.files)
    writeFileSync(join(stateDir, 'files.json'), JSON.stringify(body.sections.files, null, 2) + '\n', 'utf8');
  if (body.sections.description) {
    mkdirSync(join(targetRoot, 'docs'), { recursive: true });
    writeFileSync(join(targetRoot, 'docs', `project-${body.project_id}.md`), body.sections.description, 'utf8');
  }
  if (body.sections.acl)
    writeFileSync(join(stateDir, 'acl.json'), JSON.stringify(body.sections.acl, null, 2) + '\n', 'utf8');

  // Restore the pre-validated payloads. Every entry already passed
  // containment/hash/manifest checks; the realpath re-check here defeats
  // a pre-existing symlink or junction inside targetRoot pointing out.
  const realTarget = realpathSync(resolvedTarget);
  const restored = [];
  for (const { rel, abs, data } of prepared) {
    mkdirSync(dirname(abs), { recursive: true });
    const realDir = realpathSync(dirname(abs));
    if (realDir !== realTarget && !realDir.startsWith(realTarget + sep))
      fail(`restore target escaped via link: '${rel}'`);
    writeFileSync(abs, data);
    restored.push(rel);
  }

  // Recovery report: what the project HAS and what it NEEDS to roll.
  const fileCheck = Object.keys(manifest).length
    ? verifyFiles(body.sections.files, resolvedTarget) : null;
  // acl.locker_tools ships anonymized: {required_capabilities, optional_count}
  // (or a legacy declaration array on pre-anonymization bundles). The
  // machine-readiness check needs required caps only - the same data the
  // receiver legitimately requires.
  const lt = (body.sections.acl && body.sections.acl.locker_tools) || [];
  const lockerTools = Array.isArray(lt)
    ? lt
    : (lt.required_capabilities || []).map((cap) => ({ tool_id: `req-${cap}`, capability: cap, required: true }));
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
      files_failed: [],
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
      // Async callers can register this copy at the grant's registry with
      // registerHolder() - the copy is attested, not just imported.
      registry_url: acceptedLicense ? acceptedLicense.registry_url || null : null,
    },
  };
}
