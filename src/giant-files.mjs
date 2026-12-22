// giant-files.mjs - per-project file inventory: the tree knows which files
// belong to each project, by content hash. Verification reports changed,
// missing, and unexpected files.

import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';

// state/ is excluded: it has its own integrity systems (audit chain,
// signatures, registry validation) and mutates on every operation, which
// would be pure drift noise in a file manifest.
const ALWAYS_EXCLUDE = new Set(['node_modules', '.git', 'state']);

// Content sensitivity tiers (lowest to highest). A worker's effective tier
// comes from clearance (viewer->public, operator->internal, admin->
// restricted) plus optional per-user max_tier grants.
export const TIERS = ['public', 'internal', 'confidential', 'restricted'];

export function tierForPath(relPath, policy = []) {
  const norm = String(relPath).replaceAll('/', '\\').toLowerCase();
  let tier = 'internal'; // default for anything unclassified
  for (const rule of policy) {
    const pat = String(rule.pattern).replaceAll('/', '\\').toLowerCase();
    if (pat.endsWith('\\**') || pat.endsWith('**')) {
      const base = pat.replace(/\*+$/, '').replace(/\\+$/, '');
      if (norm === base || norm.startsWith(base + '\\')) tier = rule.tier;
    } else if (pat.endsWith('*')) {
      if (norm.startsWith(pat.slice(0, -1))) tier = rule.tier;
    } else if (norm === pat) tier = rule.tier;
  }
  return TIERS.includes(tier) ? tier : 'internal';
}

export function scanProjectFiles(root, { exclude = [], policy = [] } = {}) {
  const files = {};
  const skip = new Set([...ALWAYS_EXCLUDE, ...exclude]);
  function walk(dir) {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name);
      const rel = relative(root, full).replaceAll('/', '\\');
      if (skip.has(ent.name) || skip.has(rel)) continue;
      if (ent.isDirectory()) { walk(full); continue; }
      if (!ent.isFile()) continue;
      const data = readFileSync(full);
      files[rel] = {
        sha256: createHash('sha256').update(data).digest('hex'),
        size: data.length,
        tier: tierForPath(rel, policy),
      };
    }
  }
  walk(root);
  return {
    project_root: root,
    scanned_at: new Date().toISOString(),
    count: Object.keys(files).length,
    files,
  };
}

// Compare live tree against a manifest. Returns {ok, changed, missing,
// unexpected} - changed/missing/unexpected are path lists.
export function verifyFiles(manifest, root) {
  const live = scanProjectFiles(root).files;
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
