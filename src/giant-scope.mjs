// giant-scope.mjs - signed scope manifests: the project perimeter.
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
import { SLUG_PATTERN } from './giant-identity.mjs';

export const SCOPE_SCHEMA = 'scope/1.0';
const FORBIDDEN_MANIFEST_FIELDS = new Set(['private_key', 'secret', 'token', 'password']);

function fail(message) {
  throw new Error(`giant-scope: ${message}`);
}

export function canonicalize(obj) {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return `[${obj.map(canonicalize).join(',')}]`;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(',')}}`;
}

// Generates a project signing keypair. Returns public PEM + key id; the
// private key is written under state/keys/ (project-local, never bundled).
export function ensureProjectKeys(root, projectId) {
  const dir = join(root, 'state', 'keys');
  const privPath = join(dir, `${projectId}.ed25519.pem`);
  const pubPath = join(dir, `${projectId}.ed25519.pub`);
  if (!existsSync(privPath)) {
    mkdirSync(dir, { recursive: true });
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    writeFileSync(privPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), 'utf8');
    writeFileSync(pubPath, publicKey.export({ type: 'spki', format: 'pem' }), 'utf8');
  }
  const privatePem = readFileSync(privPath, 'utf8');
  const publicPem = readFileSync(pubPath, 'utf8');
  const key_id = createHash('sha256').update(publicPem).digest('hex').slice(0, 16);
  return { privatePem, publicPem, key_id, privPath, pubPath };
}

export function createScopeManifest(fields) {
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
  validateScopeManifest(m);
  return m;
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
