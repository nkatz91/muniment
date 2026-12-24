// Reproducible handoff exercise. The kit never includes the sender's state or answer key.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repo, 'qtr.mjs');
const source = `export function countPrints(tickets) {
  return tickets.reduce((sum, ticket) => sum + ticket.copies, 0);
}
`;
const tests = `import assert from 'node:assert/strict';
import test from 'node:test';
import { countPrints } from './prints.mjs';

test('empty queue', () => assert.equal(countPrints([]), 0));
test('two printers', () => assert.equal(countPrints([
  { printer: 'blue', id: 7, copies: 2 },
  { printer: 'red', id: 7, copies: 3 },
]), 5));
`;

function run(root, script, ...args) {
  const r = spawnSync(process.execPath, [script, ...args], {
    cwd: root, env: { ...process.env, QTR_ROOT: root, DO_NOT_TRACK: '1' }, encoding: 'utf8', timeout: 30000,
  });
  if (r.status !== 0) throw new Error(r.error?.message || r.stderr || r.stdout);
  return r.stdout;
}

function prepare(parent) {
  const base = mkdtempSync(join(parent, 'quittary-pilot-'));
  const sender = join(base, 'print-queue');
  const kit = join(base, 'transfer');
  const bundle = join(kit, 'queue.qtb.json');
  for (const dir of [sender, join(base, 'files-only'), join(base, 'notes')]) {
    mkdirSync(dir);
    writeFileSync(join(dir, 'prints.mjs'), source);
    writeFileSync(join(dir, 'prints.test.mjs'), tests);
  }
  mkdirSync(kit);
  const qtr = (...args) => run(sender, cli, ...args);
  qtr('init');
  qtr('intent', '--objective', 'Count printed copies accurately when a printer resends a ticket.',
    '--constraints', 'Keep countPrints(tickets) synchronous. No packages, network or changes to caller data.');
  qtr('checkpoint', '--summary', 'The initial total counts every incoming ticket.',
    '--decision', 'Identify tickets by ID alone.', '--reason', 'We believed the queue issued every ID.',
    '--next', 'Check how two printers number their work.');
  qtr('checkpoint', '--summary', 'The printers number their own tickets.',
    '--failed', 'Filtering by ID alone lost the red printer job. Two printers with ID 7 need five copies, not two.',
    '--decision', 'Use printer and ID together. Count the first arrival only, even if the retry changes the copy count.',
    '--reason', 'The first receipt is the billing record. A retry is not a correction.',
    '--supersedes', '1', '--next', 'Check whether a retry is currently counted twice.',
    '--environment', 'Node 22 or newer; run node --test prints.test.mjs.');
  const evidence = run(sender, '--input-type=module', '-e', `
    import { countPrints } from './prints.mjs';
    console.log(countPrints([{printer:'blue',id:7,copies:2},{printer:'blue',id:7,copies:4}]));
  `).trim();
  assert.equal(evidence, '6');
  run(sender, '--test', 'prints.test.mjs');
  qtr('checkpoint', '--summary', 'Existing tests pass but retries overcount. Implementation has not changed.',
    '--evidence', `Blue printer ticket 7 with 2 copies then 4 returned ${evidence}; expected 2.`,
    '--files', 'prints.mjs, prints.test.mjs',
    '--next', 'Add a failing retry test, fix countPrints, rerun the tests, then record the result and the next action.');
  writeFileSync(join(base, 'notes', 'HANDOFF.md'),
    'Fix retries in countPrints. Different printers reuse IDs. Keep the first receipt even if a retry changes copies. ' +
    'No dependencies, network, input mutation or API changes. Add a regression test and run node --test prints.test.mjs.\n');
  const sent = JSON.parse(qtr('travel', bundle));
  assert.equal(sent.signer_pub, `${bundle}.pem`);
  for (const file of ['qtr-receive.mjs', 'LICENSE']) copyFileSync(join(repo, 'dist', file), join(kit, file));
  const probe = join(base, 'local-rehearsal');
  run(base, join(kit, 'qtr-receive.mjs'), bundle, probe, '--pin', sent.key_id, '--pubkey', sent.signer_pub, '--confirm');
  assert.equal(readFileSync(join(probe, 'prints.mjs'), 'utf8'), source);
  assert.match(run(probe, cli, 'probe', probe), /"verdict": "WORKABLE"/);
  assert.match(run(probe, cli, 'resume'), /first arrival only/);
  console.log(JSON.stringify({ base, kit, fingerprint: sent.key_id, local_rehearsal: 'WORKABLE' }, null, 2));
}

// Only run this on a locally reviewed copy. Importing the candidate runs its code.
async function check(root) {
  const { countPrints } = await import(pathToFileURL(join(root, 'prints.mjs')).href);
  const row = (printer, id, copies) => Object.freeze({ printer, id, copies });
  const a = row('blue', 7, 2);
  const b = row('red', 7, 3);
  const c = row('blue', 8, 11);
  const retry = row('blue', 7, 4);
  for (const [tickets, expected] of [
    [[], 0], [[a, b], 5], [[a, retry], 2], [[retry, a], 4],
    [[a, b, c, retry, b], 16], [[a, a], 2], [[c, a], 13],
  ]) {
    assert.equal(countPrints(Object.freeze(tickets)), expected, JSON.stringify(tickets));
  }
  console.log('Behavior checks passed. Review the regression test, constraints and checkpoint separately.');
}

const [mode, folder] = process.argv.slice(2);
if (mode === 'prepare') prepare(folder ? resolve(folder) : tmpdir());
else if (mode === 'check' && folder) await check(resolve(folder));
else throw new Error('Usage: node scripts/cold-start.mjs prepare [existing-parent] | check <reviewed-project>');
