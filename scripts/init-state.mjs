// init-state.mjs - one-shot Iron Giant state initializer.
// Creates state/registry.json (fails if it already exists) and logs the
// milestone-1 metrics entries. Run from the project root:
//   node scripts/init-state.mjs

import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createRegistry, saveRegistry, addTask } from '../src/giant-identity.mjs';
import { recordMetric } from '../src/giant-metrics.mjs';

const root = resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const registryPath = join(root, 'state', 'registry.json');
const metricsPath = join(root, 'metrics', 'events.jsonl');

if (existsSync(registryPath)) {
  console.error('init-state: registry already exists; refusing to overwrite');
  process.exit(1);
}

const reg = createRegistry({
  projectId: 'iron-giant',
  name: 'Iron Giant',
  root,
  aliases: ['giant'],
});
addTask(reg, { taskId: 'g1-foundation', name: 'G1 coordinator foundation' });
addTask(reg, { taskId: 'g2-closed-loop', name: 'G2 closed-loop handoff demo' });
saveRegistry(reg, registryPath);

recordMetric(metricsPath, 'session_start', { note: 'Iron Giant kickoff, Devin-led, no ChatGPT/Codex' });
recordMetric(metricsPath, 'intervention', { reason: 'Nate kickoff prompt + isolation answers' });
recordMetric(metricsPath, 'component_origin', { component: 'src/* tests/* docs', origin: 'iron-giant-original' });
recordMetric(metricsPath, 'gate', { gate: 'G0', outcome: 'implemented', evidence: 'CHARTER.md EXPERIMENT.md provenance/imports.json isolation checker' });
recordMetric(metricsPath, 'gate', { gate: 'G1', outcome: 'implemented', evidence: 'src/giant-*.mjs + tests 35/35 green' });

console.log(`registry: ${registryPath}`);
console.log(`metrics:  ${metricsPath}`);
