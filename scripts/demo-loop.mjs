// demo-loop.mjs - G3 proof: one full closed loop on real project state.
// assign -> real work (live isolation scan) -> report -> review -> verdict
// -> next task. Run from project root: node scripts/demo-loop.mjs

import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import {
  createTask, assignTask, reportOutcome, reviewVerdict, statusView,
  loadProject,
} from '../src/qtr-coordinator.mjs';
import { checkIsolation } from '../src/qtr-isolation.mjs';

const ROOT = process.env.QTR_ROOT ? resolve(process.env.QTR_ROOT) : dirname(dirname(fileURLToPath(import.meta.url)));

const taskId = 'g3-closed-loop-proof';

const { registry } = loadProject(ROOT);
if (!registry.tasks[taskId]) {
  createTask(ROOT, {
    taskId,
    name: 'G3 closed-loop proof',
    note: 'assign, work, report, review, verdict, advance - end to end',
  });
} else if (registry.tasks[taskId].status === 'completed') {
  console.log('loop already demonstrated; printing status');
  const view = statusView(ROOT);
  for (const line of view.lines) console.log(line);
  process.exit(0);
}

assignTask(ROOT, taskId, 'coordinator');

// The actual work: run the real isolation scan against this tree.
const scan = checkIsolation(ROOT);
if (scan.violations.length) {
  reportOutcome(ROOT, taskId, 'failed');
  console.error(`isolation scan failed: ${scan.violations.length} violations`);
  process.exit(1);
}

reportOutcome(ROOT, taskId, 'review');
reviewVerdict(ROOT, taskId, true);

const view = statusView(ROOT);
for (const line of view.lines) console.log(line);
console.log(`next: ${view.next}`);
console.log(`isolation: 0 violations across ${scan.scanned} src files`);
