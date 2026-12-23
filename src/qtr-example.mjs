// qtr-example.mjs - the dashboard's "Try an example": a small, real project
// with a replaced decision, created only on request inside state/examples.

import { mkdirSync, mkdtempSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { join, basename, sep } from 'node:path';
import { createRegistry, saveRegistry } from './qtr-identity.mjs';
import { saveIntent, checkpoint } from './qtr-continuity.mjs';
import { scanProjectFiles } from './qtr-files.mjs';
import { registerTreeProject, saveTree } from './qtr-tree.mjs';

const CODE = `export function countPrints(tickets) { return tickets.reduce((n,t)=>n+t.copies,0); }
`;
const CHECK = `import test from 'node:test';
import assert from 'node:assert/strict';
import { countPrints } from './prints.mjs';

test('the same ticket number on two printers counts twice', () => {
  assert.equal(countPrints([{ printer: 'blue', id: 7, copies: 2 }, { printer: 'red', id: 7, copies: 3 }]), 5);
});
`;

export function createExample(tree, root) {
  const previous = Object.values(tree.projects).find((p) => p.example
    && existsSync(join(p.canonical_root, 'state', 'continuity.json')));
  if (previous) {
    if (previous.lifecycle !== 'active') {
      previous.lifecycle = 'active';
      saveTree(tree, root);
    }
    return { project_id: previous.project_id };
  }
  const parent = join(root, 'state', 'examples');
  mkdirSync(parent, { recursive: true });
  if (!realpathSync(parent).startsWith(realpathSync(root) + sep))
    throw new Error('the examples folder points outside this workspace');
  const dir = mkdtempSync(join(parent, 'print-queue-'));
  const stem = basename(dir).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  let id = stem;
  for (let n = 2; Object.hasOwn(tree.projects, id); n++) id = `${stem}-${n}`;

  saveRegistry(createRegistry({ projectId: id, name: 'Print queue', root: dir }), join(dir, 'state', 'registry.json'));
  writeFileSync(join(dir, 'prints.mjs'), CODE, { flag: 'wx' });
  writeFileSync(join(dir, 'prints.test.mjs'), CHECK, { flag: 'wx' });
  saveIntent(dir, id, {
    objective: 'Count printed copies accurately when a printer retries a ticket.',
    constraints: 'Keep the public API. Use Node only. Never change the input.',
  });
  checkpoint(dir, id, {
    summary: 'Counted every incoming ticket.', decision: 'Use ticket ID alone.',
    reason: 'We thought IDs were global.', next: 'Check the numbering across printers.',
  });
  checkpoint(dir, id, {
    summary: 'The same ID belongs to two printers.',
    failed: 'Filtering by ID lost a real job on the red printer.',
    decision: 'Use printer and ticket ID. Keep the first receipt, even when a retry changes the count.',
    reason: 'The first receipt determines billing.', supersedes: 1,
    evidence: 'Blue #7 has 2 copies, red #7 has 3. Both count.',
    next: 'Add a retry test. Blue #7 with 2 copies, then 4, should count as 2.',
    blocker: 'Waiting for a real printer log. Use synthetic data for now.',
  });

  const manifest = scanProjectFiles(dir);
  registerTreeProject(tree, root, { project_id: id, canonical_root: dir, required_clearance: 'operator' });
  Object.assign(tree.projects[id], {
    name: 'Print queue', example: true, files_manifest: manifest,
    description: 'A sample project: count every printed copy without billing a retry twice.',
  });
  saveTree(tree, root);
  return { project_id: id };
}
