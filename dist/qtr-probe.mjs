// SPDX-License-Identifier: Apache-2.0
// qtr-probe.mjs - standalone quittary workability probe. Zero dependencies
// beyond the project's own src modules. Run on an imported copy to prove the
// restored context can actually seed work — not just that files arrived.
//
//   node dist/qtr-probe.mjs [project-root]   (default: the project containing dist/)
//
// Exercises the REAL code path: loadLauncher -> buildLaunchPack -> resume pack.
// Verifies launch manifests resolve, canonical roots point at this machine,
// current-state (tasks/next_action/recent events) attaches, and any existing
// thread produces a resumable delta pack.
// Verdict: WORKABLE (fresh agent can continue) | DEGRADED (reasons listed).

import { existsSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLauncher, buildLaunchPack, buildResumePack, masterView } from '../src/qtr-launcher.mjs';
import { readContinuity, nextStep, unmatchedFiles, confirmRestored, samePath } from '../src/qtr-continuity.mjs';

const selfDir = dirname(fileURLToPath(import.meta.url));
const root = process.argv[2]
  ? resolve(process.argv[2])
  : resolve(selfDir, '..');
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(`${ok ? '  ok ' : '  BAD'} ${name}: ${detail}`); };

// registry: project id + next action resolvable
const reg = JSON.parse(readFileSync(join(root, 'state', 'registry.json'), 'utf8'));
const projectId = reg.project.project_id;
const tasks = Object.values(reg.tasks || {});
const next = tasks.find((t) => t.status === 'active') || tasks.find((t) => t.status === 'pending');
check('identity', !!projectId, `project '${projectId}' | canonical_root '${reg.project.canonical_root}'`);
let memory = null;
try {
  memory = readContinuity(root, projectId);
} catch (e) {
  check('continuity', false, e.message);
}
const explicit = memory ? nextStep(memory) : '';
check('next_action', !!(explicit || next),
  explicit || (next ? `${next.task_id}: ${next.name} (${next.status})` : 'none'));
if (existsSync(join(root, 'state', 'continuity.json'))) {
  check('objective', !!memory?.objective, memory?.objective ? 'recorded' : 'no objective recorded');
  check('next_step', !!explicit, explicit ? 'recorded' : 'no explicit next action');
  const briefPath = join(root, 'state', 'CONTINUE.md');
  const hasBrief = existsSync(briefPath) && !!readFileSync(briefPath, 'utf8').trim();
  check('agent_brief', hasBrief, hasBrief ? 'state/CONTINUE.md' : 'state/CONTINUE.md is missing or empty');
}

// imported manifest: context without its files is not workable
const filesPath = join(root, 'state', 'files.json');
if (existsSync(filesPath)) {
  try {
    const files = JSON.parse(readFileSync(filesPath, 'utf8')).files || {};
    const bad = unmatchedFiles(root, files);
    check('files', !bad.length, bad.length
      ? `${bad.length} missing or changed: ${bad.slice(0, 5).join(', ')}` : `${Object.keys(files).length} match the manifest`);
    confirmRestored(root, projectId);
  } catch (e) {
    check('files', false, e.message);
  }
}

// launcher: loads, project manifest registered, root resolves HERE not elsewhere
let launcher;
try {
  launcher = loadLauncher(root);
  check('launcher_load', true, `${Object.keys(launcher.projects).length} projects, ${Object.keys(launcher.threads).length} threads`);
} catch (e) {
  check('launcher_load', false, e.message);
  console.log('\n=== WORKABILITY ===');
  console.log(JSON.stringify({ verdict: 'DEGRADED', failed: results.filter((r) => !r.ok).map((r) => r.name) }, null, 1));
  process.exit(3);
}

const m = launcher.projects[projectId];
if (!m) check('manifest', false, `no launch manifest for '${projectId}'`);
else {
  const rootOk = existsSync(m.canonical_root) && resolve(m.canonical_root) === root;
  check('manifest', true, `registered | agents [${(m.approved_agents || []).join(', ')}]`);
  check('canonical_root', rootOk,
    rootOk ? 'resolves to this machine' : `STALE — points at '${m.canonical_root}' (machine A path; launch pack will not attach current state)`);
}

// Standalone local-OS owner trust boundary: only when no tree.json governs
// this folder AND registry + manifest canonical_root match this exact root.
const standaloneAuth = !existsSync(join(root, 'state', 'tree.json'))
  && m && existsSync(m.canonical_root)
  && samePath(m.canonical_root, root)
  && reg.project?.canonical_root && samePath(reg.project.canonical_root, root)
  ? { standaloneRoot: root }
  : null;

// launch pack through the real path — the actual artifact a fresh agent gets
try {
  const pack = buildLaunchPack(launcher, projectId, standaloneAuth);
  const hasCurrent = !!pack.current;
  check('launch_pack', !!pack.identity_prompt,
    `identity prompt: "${String(pack.identity_prompt || '').slice(0, 60)}..."`);
  check('current_state', hasCurrent && !!pack.current?.next_action,
    hasCurrent
      ? `${Object.keys(pack.current.tasks || {}).length} tasks | next: ${pack.current.next_action || 'none'} | recent: ${pack.current.recent?.length ?? 0}`
      : 'pack lacks current state — agent would launch blind');
} catch (e) {
  check('launch_pack', false, e.message);
  check('current_state', false, 'pack build failed');
}

// resume path: any thread carried over should produce a delta pack
const threadIds = Object.keys(launcher.threads || {});
if (!threadIds.length) check('resume_pack', true, 'no threads carried (clean import)');
else {
  try {
    const rp = buildResumePack(launcher, threadIds[0], standaloneAuth);
    check('resume_pack', true, `thread '${threadIds[0]}' | delta events: ${rp.delta_count}`);
  } catch (e) {
    check('resume_pack', false, e.message);
  }
}

const bad = results.filter((r) => !r.ok);
console.log('\n=== WORKABILITY ===');
console.log(JSON.stringify({
  root, checked: results.length, failed: bad.length,
  verdict: bad.length === 0 ? 'WORKABLE' : 'DEGRADED',
  degraded: bad.map((r) => r.name),
}, null, 1));
process.exit(bad.length === 0 ? 0 : 3);
