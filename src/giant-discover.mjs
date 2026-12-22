// giant-discover.mjs - first-run project discovery. Point it at a
// folder (or drive root) and it produces a first-round determination of
// which directories look like active projects. Read-only, bounded,
// symlink-safe. Signals are transparent - every confidence score lists
// what it saw. Nothing is enrolled automatically; the human confirms.

import { readdirSync, lstatSync, readFileSync, existsSync } from 'node:fs';
import { join, basename, resolve } from 'node:path';

// Directories never entered or reported as projects.
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', '$recycle.bin', 'system volume information',
  'windows', 'program files', 'program files (x86)', 'programdata', 'recovery',
  'dist', 'build', 'out', 'coverage', '.next', '.venv', 'venv', '__pycache__',
  'appdata', 'temp', 'tmp',
]);

// Manifest files that strongly indicate a project root.
const MANIFEST_FILES = [
  'package.json', 'pyproject.toml', 'setup.py', 'Cargo.toml', 'go.mod',
  'pom.xml', 'build.gradle', 'Gemfile', 'composer.json', 'mix.exs',
];
const MANIFEST_GLOBS = ['.sln', '.csproj', '.fsproj', '.vbproj', '.xcodeproj'];
const CODE_EXT = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.ps1', '.psm1',
  '.rs', '.go', '.java', '.cs', '.fs', '.rb', '.php', '.cpp', '.c', '.h',
  '.swift', '.kt', '.lua', '.sh',
]);

const RECENT_MS = 30 * 24 * 60 * 60 * 1000; // "active" = touched in 30d

function slugify(name) {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s.length >= 2 ? s : null;
}

// Scan one candidate directory. Bounded: caps on entries read.
export function inspectCandidate(dir, { maxEntries = 500 } = {}) {
  const signals = [];
  let codeFiles = 0, entriesRead = 0, lastActivity = 0;

  const note = (sig) => { if (!signals.includes(sig)) signals.push(sig); };
  const walk = (d, depth) => {
    if (entriesRead >= maxEntries || depth > 3) return;
    let ents;
    try { ents = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const ent of ents) {
      if (entriesRead++ >= maxEntries) return;
      const p = join(d, ent.name);
      let st;
      try { st = lstatSync(p); } catch { continue; }
      if (st.isSymbolicLink()) { note('has symlinks'); continue; }
      if (st.mtimeMs > lastActivity) lastActivity = st.mtimeMs;
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(ent.name.toLowerCase())) walk(p, depth + 1);
        continue;
      }
      const low = ent.name.toLowerCase();
      // Identity signals (manifest/readme/agent files) only count at the
      // candidate root - a manifest two levels down belongs to the
      // child project, not this dir.
      if (d === dir) {
        if (MANIFEST_FILES.includes(ent.name)) note(`manifest: ${ent.name}`);
        if (MANIFEST_GLOBS.some((g) => low.endsWith(g))) note(`manifest: ${ent.name}`);
        if (low.startsWith('readme')) note('readme');
        if (low === 'charter.md' || low === 'agents.md') note('agent instructions');
      }
      if (CODE_EXT.has(low.slice(low.lastIndexOf('.')))) codeFiles++;
    }
  };

  // Top-level structure signals first (cheap, high-signal).
  try {
    const top = readdirSync(dir, { withFileTypes: true });
    for (const ent of top) {
      const n = ent.name.toLowerCase();
      if (ent.isDirectory()) {
        if (n === '.git' || n === '.svn' || n === '.hg') note('version control');
        if (n === 'src' || n === 'lib' || n === 'app') note('source dir');
        if (n === 'docs' || n === 'doc') note('docs dir');
        if (n === 'tests' || n === 'test' || n === 'spec') note('tests dir');
        if (n === 'state' && existsSync(join(dir, 'state', 'registry.json')))
          note('iron giant registry');
      }
    }
  } catch { return null; }

  walk(dir, 0);
  if (codeFiles >= 3) note(`${codeFiles} code files`);
  else if (codeFiles > 0) note(`${codeFiles} code file${codeFiles === 1 ? '' : 's'}`);

  const active = Date.now() - lastActivity <= RECENT_MS;
  if (active && lastActivity) note('recent activity (30d)');

  // Confidence: registry = already managed; manifest/vcs+src = high;
  // src+code = medium; real but weak signals = low. Modifiers alone
  // (recency, symlinks) never promote a dir - a recently-touched junk
  // folder is not a project.
  const MODIFIERS = new Set(['recent activity (30d)', 'has symlinks']);
  const realSignals = signals.filter((s) => !MODIFIERS.has(s));
  let confidence = 'none';
  if (signals.includes('iron giant registry')) confidence = 'managed';
  else if ((signals.includes('version control') || signals.some((s) => s.startsWith('manifest')))
      && (signals.includes('source dir') || codeFiles >= 3)) confidence = 'high';
  else if (signals.includes('source dir') || codeFiles >= 3 || signals.includes('version control')) confidence = 'medium';
  else if (realSignals.length > 0) confidence = 'low';

  return {
    dir: resolve(dir),
    suggested_id: slugify(basename(resolve(dir))),
    confidence, active, signals,
    last_activity: lastActivity ? new Date(lastActivity).toISOString() : null,
    entries_sampled: entriesRead,
    suggested_status: active ? 'active' : 'idle',
    ...verifyDetails(dir),
  };
}

// Secret-shaped names at or near the project root -> exposure hints.
const SECRET_RE = /^(\.env|.*\.env|id_rsa|id_ed25519|credentials|secrets?|.*\.pem|.*\.key|.*\.pfx|.*\.p12|.*\.keystore|\.npmrc|\.pypirc|netrc|\.netrc)$/i;

// First-round verification detail for the human to confirm: scope,
// dependencies, goals, status, and a proposed exposure profile. All of
// it is a proposal - nothing is trusted until the human confirms.
function verifyDetails(dir) {
  const d = { dependencies: [], goal: null, exposure: null };

  // Dependencies: package.json deps + requirements.txt lines (counts, names).
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const deps = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) });
    if (deps.length) d.dependencies = deps.slice(0, 12);
    if (pkg.description && !d.goal) d.goal = String(pkg.description).slice(0, 200);
  } catch { }
  try {
    const reqs = readFileSync(join(dir, 'requirements.txt'), 'utf8')
      .split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    for (const r of reqs.slice(0, 12)) d.dependencies.push(r.split(/[<>=\[]/)[0]);
  } catch { }

  // Goal guess: package description, else first meaningful README line.
  if (!d.goal) {
    try {
      const top = readdirSync(dir);
      const readme = top.find((f) => f.toLowerCase().startsWith('readme'));
      if (readme) {
        const line = readFileSync(join(dir, readme), 'utf8').split('\n')
          .map((l) => l.replace(/^#+\s*/, '').trim()).find((l) => l.length > 10);
        if (line) d.goal = line.slice(0, 200);
      }
    } catch { }
  }

  // Exposure: secret-shaped files/dirs at top level or one level down
  // get proposed 'restricted' policy rules.
  const policy = [];
  const secretHits = [];
  const checkLevel = (base, depth) => {
    let ents;
    try { ents = readdirSync(base, { withFileTypes: true }); } catch { return; }
    for (const ent of ents) {
      const rel = depth === 0 ? ent.name : `${basename(base)}\\${ent.name}`;
      if (SECRET_RE.test(ent.name)) secretHits.push(rel);
      if (ent.isDirectory() && depth === 0 && !SKIP_DIRS.has(ent.name.toLowerCase()))
        checkLevel(join(base, ent.name), 1);
    }
  };
  checkLevel(dir, 0);
  for (const hit of secretHits.slice(0, 10))
    policy.push({ pattern: hit, tier: 'restricted' });
  if (existsSync(join(dir, 'state'))) policy.push({ pattern: 'state\\**', tier: 'restricted' });
  if (existsSync(join(dir, 'docs'))) policy.push({ pattern: 'docs\\**', tier: 'internal' });

  d.exposure = {
    secrets_found: secretHits.length,
    suggested_clearance: 'operator',
    suggested_policy: policy,
  };
  return d;
}

// Walk a scan root and report every directory that looks like a project.
// Rough first pass by design - it surfaces, the human confirms.
export function discover(scanRoot, { maxDirs = 250 } = {}) {
  const root = resolve(scanRoot);
  if (!existsSync(root)) return { root, error: 'path does not exist', candidates: [] };
  const out = { root, candidates: [], scanned: 0, truncated: false };

  // The root itself may be a project (pointed directly at one).
  const self = inspectCandidate(root);
  if (self && self.confidence !== 'none' && self.confidence !== 'low') {
    out.candidates.push(self);
  }

  // Breadth-first: inspect every dir at this level before recursing, so
  // one huge 'none' subtree can't starve its siblings of budget.
  const walkLevel = (dir, depth) => {
    if (out.scanned >= maxDirs || depth > 2) { if (depth > 2) return; out.truncated = true; return; }
    let ents;
    try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    const pending = [];
    for (const ent of ents) {
      if (out.scanned >= maxDirs) { out.truncated = true; return; }
      if (!ent.isDirectory() || SKIP_DIRS.has(ent.name.toLowerCase())) continue;
      const p = join(dir, ent.name);
      try { if (lstatSync(p).isSymbolicLink()) continue; } catch { continue; }
      out.scanned++;
      const c = inspectCandidate(p);
      if (c && c.confidence !== 'none') {
        out.candidates.push(c);
        continue; // a project root: don't descend into it
      }
      pending.push(p);
    }
    for (const p of pending) {
      if (out.scanned >= maxDirs) { out.truncated = true; return; }
      walkLevel(p, depth + 1);
    }
  };
  walkLevel(root, 0);

  const rank = { managed: 0, high: 1, medium: 2, low: 3 };
  out.candidates.sort((a, b) =>
    rank[a.confidence] - rank[b.confidence] || (b.last_activity || '').localeCompare(a.last_activity || ''));
  return out;
}
