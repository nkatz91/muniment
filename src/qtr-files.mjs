// qtr-files.mjs - per-project file inventory: the tree knows which files
// belong to each project, by content hash. Verification reports changed,
// missing, and unexpected files.

import { readdirSync, realpathSync, openSync, readSync, fstatSync, closeSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';

// state/ is excluded: it has its own integrity systems (audit chain,
// signatures, registry validation) and mutates on every operation, which
// would be pure drift noise in a file manifest. The rest are secret-bearing
// locations that must never enter a manifest at any tier.
const ALWAYS_EXCLUDE = new Set([
  'node_modules', '.git', 'state',
  '.ssh', '.aws', '.gnupg', '.azure', '.config\\gcloud', 'secrets', '.giant', '.qtr',
]);
// Secret-shaped names: env files, key/cert material, ssh private keys.
const SECRET_NAME_RE = /^\.env|\.(pem|key|p12|pfx|jks|keystore|asc)$|^id_(rsa|ed25519|ecdsa|dsa)/i;

// Content sensitivity tiers (lowest to highest). A worker's effective tier
// comes from clearance (viewer->public, operator->internal, admin->
// restricted) plus optional per-user max_tier grants.
export const TIERS = ['public', 'internal', 'confidential', 'restricted'];

export function tierForPath(relPath, policy = []) {
  const norm = String(relPath).replaceAll('/', '\\').toLowerCase();
  let tier = null;
  for (const rule of policy) {
    const pat = String(rule.pattern).replaceAll('/', '\\').toLowerCase();
    let hit = false;
    if (pat.endsWith('\\**') || pat.endsWith('**')) {
      const base = pat.replace(/\*+$/, '').replace(/\\+$/, '');
      if (norm === base || norm.startsWith(base + '\\')) hit = true;
    } else if (pat.endsWith('*')) {
      if (norm.startsWith(pat.slice(0, -1))) hit = true;
    } else if (norm === pat) hit = true;
    // Most restrictive matching rule wins: a broad low-tier pattern can
    // never demote a path another rule raised. Unmatched paths keep the
    // 'internal' default - matching rules may still open visibility
    // (public) below it.
    if (hit && (tier === null || TIERS.indexOf(rule.tier) > TIERS.indexOf(tier)))
      tier = rule.tier;
  }
  if (tier === null) return 'internal';
  return TIERS.includes(tier) ? tier : 'internal';
}

// Fixed-buffer hashing: a large project file is never held in memory whole.
export function hashFile(path) {
  const fd = openSync(path, 'r');
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`qtr-files: not a file: ${path}`);
    const hash = createHash('sha256');
    const buffer = Buffer.alloc(256 * 1024);
    let size = 0;
    for (let n = readSync(fd, buffer); n > 0; n = readSync(fd, buffer)) {
      hash.update(buffer.subarray(0, n));
      size += n;
    }
    return { sha256: hash.digest('hex'), size };
  } finally { closeSync(fd); }
}

// Local reporting permissions and results never travel with a project.
const SETTINGS_NAME_RE = /^(?:mcp-resume-once-v1|usage-ongoing-v1|usage-last-v1-.*)$/i;

export function scanProjectFiles(root, { exclude = [], policy = [], progress = null } = {}) {
  const files = {};
  const queued = [];
  const skip = new Set([...ALWAYS_EXCLUDE, ...exclude]);
  const realRoot = realpathSync(root);
  function walk(dir) {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name);
      const rel = relative(root, full).replaceAll('/', '\\');
      if (skip.has(ent.name) || skip.has(rel) || SECRET_NAME_RE.test(ent.name) || SETTINGS_NAME_RE.test(ent.name)) continue;
      // Symlinks/junctions can point OUTSIDE the project root - never
      // follow them (a junction's rel path still looks in-project).
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        try {
          const rp = realpathSync(full);
          if (rp !== realRoot && !rp.startsWith(realRoot + sep)) continue;
        } catch (err) { if (progress) throw err; continue; }
        walk(full); continue;
      }
      if (!ent.isFile()) continue;
      if (progress) { queued.push([rel, full, join(realRoot, relative(root, full))]); continue; }
      files[rel] = { ...hashFile(full), tier: tierForPath(rel, policy) };
    }
  }
  walk(root);
  if (progress) {
    progress(0, queued.length);
    let done = 0;
    for (const [rel, full, expected] of queued) {
      // A directory can be replaced between discovery and hashing.
      if (realpathSync(full) !== expected) throw new Error('Project path changed');
      files[rel] = { ...hashFile(full), tier: tierForPath(rel, policy) };
      progress(++done, queued.length);
    }
  }
  return {
    project_root: root,
    scanned_at: new Date().toISOString(),
    count: Object.keys(files).length,
    files,
  };
}

// Compare live tree against a manifest. Returns {ok, changed, missing,
// unexpected} - changed/missing/unexpected are path lists.
export function verifyFiles(manifest, root, progress = null) {
  const live = scanProjectFiles(root, { progress }).files;
  const changed = [];
  const missing = [];
  for (const [rel, want] of Object.entries(manifest.files)) {
    if (!live[rel]) { missing.push(rel); continue; }
    if (live[rel].sha256 !== want.sha256) changed.push(rel);
  }
  const unexpected = Object.keys(live).filter((rel) => !manifest.files[rel]);
  return {
    ok: changed.length === 0 && missing.length === 0,
    changed, missing, unexpected,
    checked: Object.keys(manifest.files).length,
  };
}
