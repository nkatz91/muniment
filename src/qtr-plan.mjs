// mun-plan.mjs - deterministic intake analyzer, interface v1. The
// "planner" without an LLM backend: scans a submitted project directory
// for file-shape signals and emits a DRAFT scope manifest (deliverables,
// requires, suggested run policy, suggested budget, open questions).
// Zero dependencies, offline, honest heuristics - estimates are bands,
// not promises. Output feeds submitScopeChange: the machine proposes,
// a human signs. An LLM-grade planner can later consume the same shape.

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, basename, extname } from 'node:path';
import { SLUG_PATTERN } from './mun-identity.mjs';
import { validateDeliverables } from './mun-scope.mjs';

function fail(message) {
  throw new Error(`mun-plan: ${message}`);
}

// ---- signals -------------------------------------------------------------------

const STACK_MARKERS = [
  ['node', ['package.json']],
  ['rust', ['Cargo.toml']],
  ['python', ['pyproject.toml', 'requirements.txt', 'setup.py']],
  ['go', ['go.mod']],
  ['dotnet', [/\.csproj$/, /\.sln$/]],
  ['java', ['pom.xml', 'build.gradle', 'build.gradle.kts']],
];

const COMPONENT_DIRS = [
  ['api', /^(api|server|routes|endpoints?|backend)$/i],
  ['ui', /^(ui|web|frontend|client|app|pages|components)$/i],
  ['db', /^(db|database|migrations?|models|schema)$/i],
  ['cli', /^(cli|bin|cmd)$/i],
  ['lib', /^(lib|libs|packages|modules|core|internal|src|source)$/i],
  ['tests', /^(tests?|__tests__|spec|e2e)$/i],
  ['docs', /^(docs?|documentation|wiki)$/i],
  ['infra', /^(infra|deploy|ops|k8s|terraform|ansible|ci|\.github)$/i],
];

const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.rs', '.go', '.java', '.cs', '.rb', '.php', '.c', '.cpp', '.h', '.ps1', '.psm1', '.sh', '.bash', '.bat', '.cmd', '.lua', '.pl', '.swift', '.kt', '.kts']);

function* walk(dir, depth = 0, exclude = new Set()) {
  if (depth > 6) return;
  let ents;
  try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === 'dist' || e.name === 'target' || e.name === '__pycache__') continue;
    if (exclude.has(e.name)) continue;
    // dot-DIRS skipped (tooling noise) except .github (CI is a signal);
    // dot-FILES kept (.env is a signal)
    if (e.isDirectory() && e.name.startsWith('.') && e.name !== '.github') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p, depth + 1, exclude);
    else if (e.isFile()) yield p;
  }
}

export function scanProject(dir, { exclude = [] } = {}) {
  if (!existsSync(dir)) fail(`no such directory '${dir}'`);
  const stats = statSync(dir);
  if (!stats.isDirectory()) fail(`'${dir}' is not a directory`);
  const exSet = new Set(exclude);
  const files = [...walk(dir, 0, exSet)];
  const topDirs = [];
  try {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory() && (!e.name.startsWith('.') || e.name === '.github') && e.name !== 'node_modules' && !exSet.has(e.name)) topDirs.push(e.name);
    }
  } catch { /* unreadable root - empty shape */ }

  // stack detection
  const stacks = [];
  const basenames = new Set(files.map((f) => basename(f)));
  for (const [stack, markers] of STACK_MARKERS) {
    for (const m of markers) {
      const hit = typeof m === 'string' ? basenames.has(m) : [...basenames].some((b) => m.test(b));
      if (hit) { stacks.push(stack); break; }
    }
  }

  // component decomposition from top-level dirs
  const components = [];
  const matched = new Set();
  for (const d of topDirs) {
    for (const [kind, rx] of COMPONENT_DIRS) {
      if (rx.test(d) && !matched.has(kind)) { components.push({ kind, dir: d }); matched.add(kind); }
    }
  }
  if (!components.length) components.push({ kind: 'lib', dir: '.' });

  // LOC per component; files under no component dir land in 'core'
  // (root-level code is real work, not an appendix of the first dir).
  const loc = {};
  let totalLoc = 0, codeFiles = 0;
  for (const f of files) {
    if (!CODE_EXTS.has(extname(f))) continue;
    codeFiles++;
    let lines = 0;
    try { lines = readFileSync(f, 'utf8').split('\n').length; } catch { continue; }
    totalLoc += lines;
    const rel = f.slice(dir.length).replaceAll('\\', '/').replace(/^\//, '');
    const owner = components.find((c) => rel === c.dir || rel.startsWith(c.dir + '/'));
    const kind = owner ? owner.kind : 'core';
    loc[kind] = (loc[kind] || 0) + lines;
  }
  if (loc.core) components.push({ kind: 'core', dir: '.' });

  // feature signals
  const hasTests = components.some((c) => c.kind === 'tests')
    || files.some((f) => /test|spec/i.test(basename(f)));
  const hasDocs = components.some((c) => c.kind === 'docs')
    || basenames.has('README.md');
  const hasCi = files.some((f) => /\.ya?ml$/.test(basename(f)) && /workflow|ci|pipeline/i.test(f));
  const pkgScripts = (() => {
    const p = join(dir, 'package.json');
    if (!existsSync(p)) return [];
    try { return Object.keys(JSON.parse(readFileSync(p, 'utf8')).scripts || {}); } catch { return []; }
  })();
  const netSignals = files.some((f) => /fetch|axios|request|grpc|socket/i.test(basename(f)))
    || pkgScripts.some((s) => /serve|start|api|deploy/i.test(s));
  const secretRisk = files.some((f) => /\.env|secrets?|credentials|\.pem$|\.key$/i.test(basename(f)));

  return {
    scanned_at: new Date().toISOString(), root: dir,
    files: files.length, code_files: codeFiles, total_loc: totalLoc,
    stacks, components: components.map((c) => ({ ...c, loc: loc[c.kind] || 0 })),
    signals: {
      tests: hasTests, docs: hasDocs, ci: hasCi,
      network_code: netSignals, package_scripts: pkgScripts,
      secret_shaped_files_present: secretRisk,
    },
  };
}

// ---- draft generation -------------------------------------------------------------

// Effort bands, not hours-promises: S < 800 loc, M < 4000, L < 12000, XL.
const BANDS = [
  [800, 'S', { days: '1-3', cost: 'small' }],
  [4000, 'M', { days: '3-10', cost: 'medium' }],
  [12000, 'L', { days: '10-30', cost: 'large' }],
  [Infinity, 'XL', { days: '30+', cost: 'contract' }],
];
function band(loc) { return BANDS.find(([cap]) => loc < cap)[1]; }
const BAND_META = Object.fromEntries(BANDS.map(([, b, m]) => [b, m]));

// capability inference: honest map from signals to locker capabilities
function inferCaps(component, signals) {
  const caps = new Set(['shell']); // everything needs a shell
  if (component.kind === 'api' || component.kind === 'ui') caps.add('network-read');
  if (component.kind === 'infra') { caps.add('network-write'); caps.add('deploy'); }
  if (component.kind === 'db') caps.add('credentials');
  if (signals.network_code) caps.add('network-read');
  return [...caps].sort();
}

export function draftManifest(scan, { project_id = 'draft-project', human_gate = true } = {}) {
  const deliverables = [];
  const questions = [];
  let q = 0;
  for (const c of scan.components) {
    const b = band(c.loc || 0);
    const id = `dl-${c.kind}`;
    if (!SLUG_PATTERN.test(id)) continue;
    const tools = inferCaps(c, scan.signals);
    const dq = [];
    if (c.kind === 'tests' && !scan.signals.tests) dq.push({ id: `q-${++q}`, text: 'no test suite detected - is verification manual?' });
    if (c.kind === 'db') dq.push({ id: `q-${++q}`, text: 'database component detected - who owns schema migration + secrets provisioning?' });
    if (!scan.signals.docs) dq.push({ id: `q-${++q}`, text: 'no project docs found - where does the spec live?' });
    if (scan.signals.secret_shaped_files_present) dq.push({ id: `q-${++q}`, text: 'secret-shaped files present - confirm they are placeholders, not live material' });
    deliverables.push({
      id, name: `${c.kind} work (${c.dir})`,
      requires: {
        human_input: false,
        tools,
        decisions: b === 'L' || b === 'XL' ? [`${c.kind}-approach`] : [],
        questions: dq,
        depends_on: [],
      },
      _estimate: { band: b, ...BAND_META[b], loc: c.loc || 0 },
    });
  }
  // dependency wiring: everything else depends softly on the base layer
  // (lib, else core); infra lands last with a hard dep on api.
  const byKind = Object.fromEntries(deliverables.map((d) => [d.id.replace('dl-', ''), d]));
  const base = byKind.lib ? 'dl-lib' : byKind.core ? 'dl-core' : null;
  for (const d of deliverables) {
    const kind = d.id.replace('dl-', '');
    if (base && d.id !== base) {
      d.requires.depends_on.push({ id: base, strength: 'soft' });
    }
    if (kind === 'infra' && byKind.api) {
      d.requires.depends_on.push({ id: 'dl-api', strength: 'hard' });
    }
  }
  validateDeliverables(deliverables.map(({ _estimate, ...d }) => d));
  const totalLoc = scan.total_loc || 0;
  const overall = band(totalLoc);
  return {
    schema: 'plan-draft/1.0',
    project_id,
    generated_at: new Date().toISOString(),
    basis: { files: scan.files, code_files: scan.code_files, total_loc: totalLoc, stacks: scan.stacks },
    deliverables: deliverables.map(({ _estimate, ...d }) => d),
    estimates: {
      per_deliverable: Object.fromEntries(deliverables.map((d) => [d.id, d._estimate])),
      overall: { band: overall, ...BAND_META[overall], caveat: 'deterministic LOC heuristic - bands, not quotes' },
    },
    suggested: {
      run_policy: { mode: 'barrier', skip: [], note: 'barrier until a human trusts the shape - auto-skip is earned' },
      budget: { currency: 'USD', total: null, note: 'set total after pricing bands are decided; per-deliverable caps follow estimates' },
    },
    open_questions: questions.concat(
      deliverables.flatMap((d) => (d.requires.questions || []).map((x) => ({ deliverable: d.id, ...x }))),
    ),
    requires_human_signoff: true,
    note: 'DRAFT - submit via mun scope request; a human signs the manifest',
  };
}

// The full intake pass: directory -> scan -> draft.
export function planDraft(dir, opts = {}) {
  const scan = scanProject(dir);
  return { scan, draft: draftManifest(scan, opts) };
}

// ---- LLM backend ------------------------------------------------------------------
// Optional upgrade path: any chat-completions-compatible endpoint (Ollama,
// llama.cpp, a remote gateway) can draft deliverables instead of the
// deterministic analyzer. The deterministic scan is ALWAYS the input -
// the model proposes on top of real measurements, never on vibes. The
// draft is validated by the same manifest validators a human-signed one
// must pass; invalid output falls back to deterministic with a flag.

const PLAN_PROMPT = `You are an intake planner for a project-governance system.
Given a deterministic scan of a submitted directory, propose the deliverables
a signed scope manifest should carry. Respond with ONE fenced json block only:

\`\`\`json
{"deliverables":[{"id":"dl-...","name":"...","requires":{"decisions":[],"tools":[],"human_input":false,"depends_on":[],"questions":[{"id":"q-...","text":"..."}]},"effort":"S|M|L|XL"}]}
\`\`\`

Rules: ids are dl-* slugs; tools come from this capability set only
(shell, browser, network-read, network-write, credentials, payment,
deploy, audio, desktop); depends_on entries are {"id":"dl-x","strength":"soft|hard"};
human_input true means a person must touch it; effort is a BAND not hours.`;

function extractJson(text) {
  const fenced = /```json\s*([\s\S]*?)```/.exec(text);
  const raw = fenced ? fenced[1] : (() => {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    return start >= 0 && end > start ? text.slice(start, end + 1) : null;
  })();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

// Returns a draft manifest or null (caller falls back to deterministic).
export async function planLLMDraft(scan, { url, model, timeoutMs = 60000 } = {}) {
  if (!url || !model) fail('backend needs {url, model}');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${url.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model, stream: false, temperature: 0.2,
        messages: [
          { role: 'system', content: PLAN_PROMPT },
          { role: 'user', content: `deterministic scan:\n${JSON.stringify(scan, null, 1)}` },
        ],
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const body = await res.json();
    const text = body?.choices?.[0]?.message?.content || '';
    const parsed = extractJson(text);
    if (!parsed || !Array.isArray(parsed.deliverables) || !parsed.deliverables.length) return null;
    try { validateDeliverables(parsed.deliverables); }
    catch { return null; } // invented shapes fail closed to deterministic
    return {
      schema: 'plan-draft/1.0',
      requires_human_signoff: true,
      generated_by: `llm:${model}`,
      basis: { files: scan.files, code_files: scan.code_files, total_loc: scan.total_loc, stacks: scan.stacks },
      deliverables: parsed.deliverables,
      notes: parsed.notes || null,
    };
  } catch { return null; } // endpoint down/refused/slow -> deterministic
  finally { clearTimeout(timer); }
}

// Async planDraft: backend given (or MUNIMENT_PLAN_BACKEND/MODEL env set)
// tries the LLM first; deterministic is the floor either way.
export async function planDraftAuto(dir, opts = {}) {
  const scan = scanProject(dir, { exclude: opts.exclude || [] });
  const url = opts.backend || process.env.MUNIMENT_PLAN_BACKEND;
  const model = opts.model || process.env.MUNIMENT_PLAN_MODEL;
  let draft = null, backend_used = 'deterministic';
  if (url && model) {
    draft = await planLLMDraft(scan, { url, model, timeoutMs: opts.timeoutMs });
    if (draft) backend_used = draft.generated_by;
  }
  if (!draft) {
    draft = draftManifest(scan, opts);
    if (url && model) draft.backend_fallback = true;
  }
  return { scan, draft, backend_used };
}
