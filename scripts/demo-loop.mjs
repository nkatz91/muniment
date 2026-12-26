// demo-loop.mjs - disposable synthetic closed-loop demo:
// assign -> observed local Node run (package src isolation scan) -> real JSON
// artifact -> deliver -> distinct authenticated verifier check -> STOP at
// verified (next: explicit authorized acceptance; no autoaccept).
// Never reads or writes caller project state.

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { createRegistry, saveRegistry } from '../src/qtr-identity.mjs';
import {
  createTree, saveTree, loadTree, addUser, authenticate,
  registerTreeProject, assignProject,
} from '../src/qtr-tree.mjs';
import {
  createTask, assignTask, startExecution, deliverTask, verifyDelivery,
  statusView,
} from '../src/qtr-coordinator.mjs';

const PKG = dirname(dirname(fileURLToPath(import.meta.url)));
const isolationUrl = pathToFileURL(join(PKG, 'src', 'qtr-isolation.mjs')).href;

const scanScript = [
  "import { writeFileSync } from 'node:fs';",
  'const [modUrl, pkgRoot, outPath] = process.argv.slice(1);',
  'const { checkIsolation } = await import(modUrl);',
  'const scan = checkIsolation(pkgRoot);',
  'const payload = { ok: scan.violations.length === 0, scanned: scan.scanned, violations: scan.violations.length };',
  "writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\\n', 'utf8');",
  'if (scan.violations.length > 0) process.exit(1);',
].join(' ');

const verifyScript = [
  "import { readFileSync } from 'node:fs';",
  'const [artifactPath] = process.argv.slice(1);',
  "const data = JSON.parse(readFileSync(artifactPath, 'utf8'));",
  'if (data.ok !== true || !Number.isInteger(data.scanned) || data.scanned <= 0 || data.violations !== 0) process.exit(1);',
].join(' ');

const demoRoot = mkdtempSync(join(tmpdir(), 'qtr-demo-'));
try {
  mkdirSync(join(demoRoot, 'state'), { recursive: true });

  const projectId = 'demo-loop';
  const taskId = 'demo-isolation-proof';
  const artifactRel = 'isolation-report.json';
  const artifactAbs = join(demoRoot, artifactRel);

  // Synthetic registry and demo tree with random disposable credentials
  saveRegistry(
    createRegistry({ projectId, name: 'Disposable Demo Loop', root: demoRoot }),
    join(demoRoot, 'state', 'registry.json'),
  );

  const ownerPw = randomBytes(16).toString('hex');
  const workerPw = randomBytes(16).toString('hex');
  const reviewerPw = randomBytes(16).toString('hex');

  const tree = createTree({ adminId: 'demo-owner', adminPassword: ownerPw });
  addUser(tree, { user_id: 'demo-worker', kind: 'human', password: workerPw, clearance: 'operator' });
  addUser(tree, { user_id: 'demo-reviewer', kind: 'human', password: reviewerPw, clearance: 'operator' });
  registerTreeProject(tree, demoRoot, { project_id: projectId, canonical_root: demoRoot });
  saveTree(tree, demoRoot);

  const ownerTok = authenticate(loadTree(demoRoot), demoRoot, { user_id: 'demo-owner', password: ownerPw });
  assignProject(loadTree(demoRoot), demoRoot, ownerTok, { user_id: 'demo-worker', project_id: projectId });
  assignProject(loadTree(demoRoot), demoRoot, ownerTok, { user_id: 'demo-reviewer', project_id: projectId });

  const workerTok = authenticate(loadTree(demoRoot), demoRoot, { user_id: 'demo-worker', password: workerPw });
  const reviewerTok = authenticate(loadTree(demoRoot), demoRoot, { user_id: 'demo-reviewer', password: reviewerPw });

  // 1. Create and assign task to demo-worker
  createTask(demoRoot, {
    taskId,
    name: 'Disposable isolation proof',
    note: 'assign, observed run, deliver, verify; stop before authority acceptance',
  });
  const { task: assigned } = assignTask(demoRoot, taskId, 'coordinator', {
    worker: 'demo-worker',
    treeRoot: demoRoot,
  });

  // 2. Observed local Node execution scanning installed package src (no shell, no project input)
  startExecution(demoRoot, taskId, {
    treeRoot: demoRoot,
    token: workerTok,
    run: {
      executable: process.execPath,
      args: ['--input-type=module', '-e', scanScript, '--', isolationUrl, PKG, artifactAbs],
    },
  });

  // 3. Deliver real JSON artifact with bound execution evidence
  deliverTask(demoRoot, taskId, {
    treeRoot: demoRoot,
    token: workerTok,
    evidence: {
      project_id: projectId,
      task_id: taskId,
      worker: 'demo-worker',
      revision: assigned.assigned_revision,
      artifact: artifactRel,
      at: new Date().toISOString(),
    },
  });

  // 4. Independent verification by distinct assigned reviewer (STOP at verified; no autoaccept)
  const { task: verified } = verifyDelivery(demoRoot, taskId, {
    treeRoot: demoRoot,
    token: reviewerTok,
    check: {
      executable: process.execPath,
      args: ['--input-type=module', '-e', verifyScript, '--', artifactAbs],
    },
  });

  const report = JSON.parse(readFileSync(artifactAbs, 'utf8'));
  const view = statusView(demoRoot);
  for (const line of view.lines) console.log(line);
  console.log(`status: ${verified.status}`);
  console.log(`next: ${view.next}`);
  console.log(`isolation: ${report.violations} violations across ${report.scanned} src files`);
  console.log('demo: disposable synthetic run complete (no caller state written; explicit authorized acceptance required)');
} finally {
  rmSync(demoRoot, { recursive: true, force: true });
}
