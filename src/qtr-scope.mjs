// qtr-scope.mjs - signed scope manifests: the project perimeter.
// Ed25519 via node:crypto only. Private keys live under state/keys/ and are
// NEVER exported into bundles or events. Manifests declare allowed
// directories, tools, models, network/paid flags, approver, and
// never-include patterns; scope changes require the approver.

import {
  generateKeyPairSync, sign, verify, createHash, createPublicKey,
} from 'node:crypto';
import {
  writeFileSync, readFileSync, existsSync, mkdirSync, realpathSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { SLUG_PATTERN } from './qtr-identity.mjs';
import {
  encryptKeyPem, isEncryptedKey, loadPrivateKeyPem, keyIsLocked,
  resolvePassphrase,
} from './qtr-keys.mjs';

export const SCOPE_SCHEMA = 'scope/1.0';
const FORBIDDEN_MANIFEST_FIELDS = new Set(['private_key', 'secret', 'token', 'password']);

function fail(message) {
  throw new Error(`qtr-scope: ${message}`);
}

export function canonicalize(obj) {
  if (obj === null) return 'null';
  const t = typeof obj;
  // Non-JSON-representable values would silently collide (NaN->null,
  // undefined->'undefined'), which lets distinct signed payloads verify
  // identically. Reject them outright - signatures must not cover them.
  if (t === 'number' && !Number.isFinite(obj))
    fail('canonicalize: non-finite number');
  if (t === 'undefined' || t === 'function' || t === 'symbol' || t === 'bigint')
    fail(`canonicalize: non-JSON value (${t})`);
  if (t !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return `[${obj.map(canonicalize).join(',')}]`;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(',')}}`;
}

// Generates a project signing keypair. Returns public PEM + key id; the
// private key is written under state/keys/ (project-local, never bundled)
// with owner-only permissions - armored when a passphrase is supplied
// (see qtr-keys.mjs). The public half is always re-derived from
// the private key so a stale or swapped .pub file cannot misattribute
// signatures.
export function ensureProjectKeys(root, projectId, { passphrase } = {}) {
  const dir = join(root, 'state', 'keys');
  const privPath = join(dir, `${projectId}.ed25519.pem`);
  const pubPath = join(dir, `${projectId}.ed25519.pub`);
  if (!existsSync(privPath)) {
    mkdirSync(dir, { recursive: true });
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    writeFileSync(privPath,
      passphrase ? encryptKeyPem(pem, passphrase) : pem, { mode: 0o600 });
    writeFileSync(pubPath, publicKey.export({ type: 'spki', format: 'pem' }), 'utf8');
  }
  const privatePem = loadPrivateKeyPem(privPath, { passphrase });
  const publicPem = createPublicKey(privatePem).export({ type: 'spki', format: 'pem' });
  if (!existsSync(pubPath) || readFileSync(pubPath, 'utf8') !== publicPem)
    writeFileSync(pubPath, publicPem, 'utf8');
  const key_id = createHash('sha256').update(publicPem).digest('hex').slice(0, 16);
  return { privatePem, publicPem, key_id, privPath, pubPath };
}

// Returns the project's signing material if the keypair already exists,
// else null. Unlike ensureProjectKeys this never generates keys - used by
// audit signing, which must degrade to unsigned entries on copies that
// (correctly) hold no private keys. An encrypted key with no resolvable
// passphrase returns {locked:true} so callers can tell "absent" from
// "present but sealed".
export function loadProjectSigningKey(root, { passphrase } = {}) {
  try {
    const reg = JSON.parse(readFileSync(join(root, 'state', 'registry.json'), 'utf8'));
    const pid = reg && reg.project && reg.project.project_id;
    if (!pid) return null;
    const privPath = join(root, 'state', 'keys', `${pid}.ed25519.pem`);
    const pubPath = join(root, 'state', 'keys', `${pid}.ed25519.pub`);
    if (!existsSync(privPath) || !existsSync(pubPath)) return null;
    if (keyIsLocked(privPath) && !resolvePassphrase(passphrase)) return { locked: true };
    const privatePem = loadPrivateKeyPem(privPath, { passphrase });
    const publicPem = createPublicKey(privatePem).export({ type: 'spki', format: 'pem' });
    return {
      privatePem, publicPem,
      key_id: createHash('sha256').update(publicPem).digest('hex').slice(0, 16),
    };
  } catch (e) {
    // Distinguish "wrong passphrase" from "no key": a decrypt failure must
    // be visible - silently degrading to unsigned weakens the whole chain.
    if (/decryption failed|passphrase required/.test(e.message))
      return { error: e.message };
    return null;
  }
}

// ---- dev/release key separation ---------------------------------------------
// The project key signs routine operations (audit entries, anchors). The
// RELEASE key is the licensor identity: it signs bundles and mints grants,
// and should be encrypted with its own passphrase - a compromised dev
// machine cannot mint licenses without it.

export function ensureReleaseKeys(root, projectId, { passphrase } = {}) {
  return ensureProjectKeys(root, `${projectId}.release`, { passphrase });
}

// The licensor signing identity: the release key when one exists, else
// the project key (single-identity setups). Throws (never silently
// downgrades) when the key is locked and no passphrase resolves.
export function loadLicensorKeys(root, projectId, { passphrase } = {}) {
  const relPriv = join(root, 'state', 'keys', `${projectId}.release.ed25519.pem`);
  const id = existsSync(relPriv) ? `${projectId}.release` : projectId;
  const keys = ensureProjectKeys(root, id, { passphrase });
  return { ...keys, is_release: id !== projectId };
}

export function createScopeManifest(fields = {}) {
  for (const k of Object.keys(fields)) {
    if (FORBIDDEN_MANIFEST_FIELDS.has(k))
      fail(`forbidden field '${k}' in manifest`);
  }
  const m = {
    schema: SCOPE_SCHEMA,
    project_id: fields.project_id,
    allowed_dirs: fields.allowed_dirs || [],
    allowed_tools: fields.allowed_tools || [],
    allowed_models: fields.allowed_models || [],
    network: fields.network === true,
    paid: fields.paid === true,
    approver: fields.approver || 'nate',
    never_include: fields.never_include || [],
    issued_at: new Date().toISOString(),
  };
  // Deliverable metadata + run policy ride INSIDE the signed manifest:
  // the perimeter a worker may run within is part of what the signature
  // attests. Absent fields -> human-gated by default (conservative bias).
  if (fields.deliverables !== undefined) m.deliverables = fields.deliverables;
  if (fields.run_policy !== undefined) m.run_policy = fields.run_policy;
  validateScopeManifest(m);
  return m;
}

// ---- run policy / deliverables -------------------------------------------------
export const RUN_POLICY_MODES = ['barrier', 'auto', 'auto-skip'];
export const COMPLEXITY_LEVELS = ['low', 'medium', 'high'];
export const SKIPPABLE_BARRIERS = ['decision', 'review'];
// The never-list is hard-coded, not policy: checkout expiry, 2FA, suspect
// quarantine, disclosure cap, seat caps can never be skipped by any mode.
export const NEVER_BARRIERS = ['checkout', '2fa', 'suspect', 'disclosure', 'seat'];

export function validateDeliverable(d) {
  if (!d || typeof d.id !== 'string' || !SLUG_PATTERN.test(d.id))
    fail(`bad deliverable id '${d && d.id}'`);
  if (typeof d.name !== 'string' || !d.name.trim())
    fail(`deliverable '${d.id}' needs a name`);
  // requires is OPTIONAL - its absence means the deliverable is
  // human-gated (the runner refuses auto/auto-skip when any are missing).
  const r = d.requires;
  if (r === undefined) return true;
  if (!r || typeof r !== 'object') fail(`deliverable '${d.id}' has a malformed requires block`);
  for (const k of ['decisions', 'tools', 'questions']) {
    if (r[k] !== undefined && !Array.isArray(r[k])) fail(`${d.id}.requires.${k} must be an array`);
  }
  if (r.complexity !== undefined && !COMPLEXITY_LEVELS.includes(r.complexity))
    fail(`${d.id}.requires.complexity must be low, medium or high`);
  if (r.skills !== undefined) {
    if (!Array.isArray(r.skills) || r.skills.length > 24) fail(`${d.id}.requires.skills must be a list of at most 24 slugs`);
    const seenSkills = new Set();
    for (const skill of r.skills) {
      if (typeof skill !== 'string' || !SLUG_PATTERN.test(skill)) fail(`${d.id}.requires.skills has invalid skill '${skill}'`);
      if (seenSkills.has(skill)) fail(`${d.id}.requires.skills duplicates '${skill}'`);
      seenSkills.add(skill);
    }
  }
  // questions: named open questions the deliverable needs answered -
  // routed to the project's admin queue like locker requests.
  if (Array.isArray(r.questions)) {
    for (const q of r.questions) {
      if (!q || typeof q !== 'object' || !SLUG_PATTERN.test(q.id || '') || typeof q.text !== 'string')
        fail(`${d.id}.requires.questions entries need {id, text}`);
    }
  }
  if (r.depends_on !== undefined) {
    if (!Array.isArray(r.depends_on)) fail(`${d.id}.requires.depends_on must be an array`);
    for (const dep of r.depends_on) {
      if (!dep || !SLUG_PATTERN.test(dep.id)) fail(`bad depends_on id in '${d.id}'`);
      if (dep.id === d.id) fail(`deliverable '${d.id}' cannot depend on itself`);
      if (!['hard', 'soft'].includes(dep.strength)) fail(`depends_on '${dep.id}' needs strength hard|soft`);
    }
  }
  return true;
}

export function validateDeliverables(deliverables) {
  if (!Array.isArray(deliverables)) fail('deliverables must be an array');
  const ids = new Set();
  for (const d of deliverables) {
    validateDeliverable(d);
    if (ids.has(d.id)) fail(`duplicate deliverable '${d.id}'`);
    ids.add(d.id);
  }
  // dependency refs must exist (after all ids collected)
  for (const d of deliverables) {
    for (const dep of (d.requires && d.requires.depends_on) || []) {
      if (!ids.has(dep.id)) fail(`deliverable '${d.id}' depends on unknown '${dep.id}'`);
    }
  }
  return true;
}

export function validateRunPolicy(p) {
  if (!p || typeof p !== 'object') fail('run_policy must be an object');
  if (!RUN_POLICY_MODES.includes(p.mode)) fail(`bad run policy mode '${p.mode}'`);
  if (p.skip !== undefined) {
    if (!Array.isArray(p.skip)) fail('run_policy.skip must be an array');
    for (const b of p.skip) {
      if (NEVER_BARRIERS.includes(b)) fail(`'${b}' is a hard barrier - it cannot be policy-skipped`);
      if (!SKIPPABLE_BARRIERS.includes(b)) fail(`unknown skippable barrier '${b}'`);
    }
  }
  return true;
}

export function validateScopeManifest(m) {
  const errors = [];
  if (!m || typeof m !== 'object') return ['manifest is not an object'];
  if (m.schema !== SCOPE_SCHEMA) errors.push(`bad schema '${m.schema}'`);
  if (typeof m.project_id !== 'string' || !SLUG_PATTERN.test(m.project_id))
    errors.push(`invalid project_id '${m.project_id}'`);
  for (const k of ['allowed_dirs', 'allowed_tools', 'allowed_models', 'never_include']) {
    if (!Array.isArray(m[k])) errors.push(`${k} must be an array`);
  }
  for (const k of Object.keys(m)) {
    if (FORBIDDEN_MANIFEST_FIELDS.has(k))
      errors.push(`forbidden field '${k}' in manifest`);
  }
  if (m.deliverables !== undefined) {
    try { validateDeliverables(m.deliverables); }
    catch (e) { errors.push(e.message); }
  }
  if (m.run_policy !== undefined) {
    try { validateRunPolicy(m.run_policy); }
    catch (e) { errors.push(e.message); }
  }
  if (errors.length) fail(`invalid scope manifest: ${errors.join('; ')}`);
  return true;
}

export function signManifest(manifest, privatePem, key_id) {
  validateScopeManifest(manifest);
  const payload = canonicalize(manifest);
  const signature = sign(null, Buffer.from(payload), privatePem).toString('hex');
  return { manifest, signature, key_id, signed_payload_sha256: createHash('sha256').update(payload).digest('hex') };
}

export function verifyManifest(signed, publicPem) {
  if (!signed || !signed.manifest || !signed.signature)
    fail('malformed signed manifest');
  validateScopeManifest(signed.manifest);
  const payload = canonicalize(signed.manifest);
  const ok = verify(null, Buffer.from(payload), publicPem,
    Buffer.from(signed.signature, 'hex'));
  return { ok, payload_sha256: createHash('sha256').update(payload).digest('hex') };
}

// Mechanical scope check: is a candidate path inside the perimeter?
// realpath() defeats '../' tricks and symlink escapes when the path exists.
function canonicalPath(p) {
  try { return realpathSync(p); } catch { return resolve(p); }
}

export function pathInScope(manifest, candidate) {
  const norm = canonicalPath(candidate).toLowerCase().replaceAll('/', '\\');
  return manifest.allowed_dirs.some((d) => {
    const root = canonicalPath(d).toLowerCase().replaceAll('/', '\\').replace(/\\+$/, '');
    return norm === root || norm.startsWith(root + '\\');
  });
}
