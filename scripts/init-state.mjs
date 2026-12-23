// init-state.mjs - one-shot Muniment state initializer.
// Creates state/registry.json (fails if it already exists) and logs the
// milestone-1 metrics entries. Run from the project root:
//   node scripts/init-state.mjs

import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createRegistry, saveRegistry } from '../src/mun-identity.mjs';
import { recordMetric } from '../src/mun-metrics.mjs';

const root = resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const registryPath = join(root, 'state', 'registry.json');
const metricsPath = join(root, 'metrics', 'events.jsonl');

if (existsSync(registryPath)) {
  console.error('init-state: registry already exists; refusing to overwrite');
  process.exit(1);
}

// Generic seed: the project is named after the directory it lives in.
// Task and metrics history belong to the owner of the tree - a fresh
// install starts with an empty registry, not the toolkit's own gates.
const dirName = (root.split(/[\\/]/).filter(Boolean).pop() || 'project');
const projectId = dirName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
const reg = createRegistry({ projectId, name: dirName, root, aliases: [] });
saveRegistry(reg, registryPath);

recordMetric(metricsPath, 'session_start', { note: 'tree initialized' });

console.log(`registry: ${registryPath}`);
console.log(`metrics:  ${metricsPath}`);
