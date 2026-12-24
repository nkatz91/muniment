import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash, sign } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRegistry, saveRegistry, addTask, loadRegistry } from '../src/qtr-identity.mjs';
import { readContinuity, renderBrief, saveIntent, checkpoint } from '../src/qtr-continuity.mjs';
import { exportBundle, importBundle, pinSignerKey } from '../src/qtr-bundle.mjs';
import { canonicalize, ensureProjectKeys } from '../src/qtr-scope.mjs';
import { issueGrant } from '../src/qtr-license.mjs';
import { appendAudit } from '../src/qtr-audit.mjs';
import { emitEvent } from '../src/qtr-events.mjs';
import {
  createTree, saveTree, loadTree, addUser, authenticate, registerTreeProject,
  assignProject, checkout, checkin, setProjectBrief, setProjectStatus, markDeliverable,
} from '../src/qtr-tree.mjs';

const PKG = dirname(dirname(fileURLToPath(import.meta.url)));
const BINARY = Buffer.from([0, 255, 254, 13, 10, 128, 0, 195, 40]);
const SOURCE = 'export const answer = 42;\r\n// caf\u00e9\n';
const APW = 'admin-' + 'pw-123';

function temp(t, name = 'qtr-cont-') {
  const dir = mkdtempSync(join(tmpdir(), name));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function project(t, projectId = 'traveler') {
  const root = temp(t);
  const reg = createRegistry({ projectId, name: 'Traveler', root });
  addTask(reg, { taskId: 'task-one', name: 'Build the parser', note: 'halfway through' });
  saveRegistry(reg, join(root, 'state', 'registry.json'));
  writeFileSync(join(root, 'app.js'), SOURCE);
  writeFileSync(join(root, 'blob.bin'), BINARY);
  return root;
}

function remember(root, id = 'traveler') {
  saveIntent(root, id, { objective: 'Ship the parser', constraints: 'OWNER-RULE: never call paid APIs' });
  checkpoint(root, id, {
    summary: 'Tried a regex parser', next: 'Write tokenizer', decision: 'Use regex', reason: 'fast to build',
    failed: 'regex cannot nest', blocker: 'fixtures missing', evidence: 'test run 3 failed',
  });
  checkpoint(root, id, {
    summary: 'PRIVATE-PROGRESS tokenizer passes', next: 'Implement nested blocks', decision: 'Use a tokenizer',
    reason: 'nesting', supersedes: 1, blocker: '', files: 'app.js', environment: 'node 24',
  });
}

function cli(root, args, env = {}) {
  return spawnSync(process.execPath, [join(PKG, 'qtr.mjs'), ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, QTR_ROOT: root, ...env },
  });
}

function ok(result) {
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return result.stdout;
}

const receive = (bundlePath, dest, ...flags) => spawnSync(process.execPath,
  [join(PKG, 'dist', 'qtr-receive.mjs'), bundlePath, dest, ...flags], { encoding: 'utf8' });

function write(dir, result, name = 'out.qtb.json') {
  const path = join(dir, name);
  writeFileSync(path, result.text);
  writeFileSync(`${path}.pem`, result.bundle.signer.public_pem);
  return path;
}

function pin(dest, bundle) {
  pinSignerKey(join(dest, 'state', 'trusted-keys.json'), {
    key_id: bundle.signer.key_id, public_pem: bundle.signer.public_pem, project_id: bundle.project_id,
  });
}

// Re-sign a mutated bundle with the real key, so only semantic checks can refuse it.
function resign(root, bundle, mutate) {
  const body = structuredClone(bundle);
  mutate(body.sections);
  body.checksums = Object.fromEntries(Object.entries(body.sections)
    .map(([k, v]) => [k, createHash('sha256').update(canonicalize(v)).digest('hex')]));
  const { format, checksums, exported_at, project_id, signer } = body;
  body.signature = sign(null, Buffer.from(canonicalize({ format, checksums, exported_at, project_id, signer })),
    ensureProjectKeys(root, project_id).privatePem).toString('hex');
  return { text: JSON.stringify(body), bundle: body };
}

test('checkpoints append, keep owner intent, and survive an interrupted session', (t) => {
  const root = project(t);
  remember(root);
  // no checkin, no export: a new process reads what is on disk
  const disk = readFileSync(join(root, 'state', 'CONTINUE.md'), 'utf8');
  const memory = readContinuity(root, 'traveler');
  assert.equal(memory.constraints, 'OWNER-RULE: never call paid APIs');
  assert.equal(memory.history.length, 2);
  assert.equal(memory.history[1].blocker, '');
  assert.equal(disk, renderBrief(memory, loadRegistry(join(root, 'state', 'registry.json'))));
  for (const want of [/OWNER-RULE/, /## Next action\n\nImplement nested blocks/, /## Blocker\n\nNone recorded/,
    /#2: Use a tokenizer - why: nesting/, /regex cannot nest/, /test run 3 failed/,
    /Superseded decisions[^]*Use regex/, /task-one: Build the parser \[pending\] - halfway through/]) {
    assert.match(disk, want);
  }
  assert.doesNotMatch(disk.split('## Active decisions')[1].split('##')[0], /Use regex/);
  assert.ok(!disk.includes(root));

  assert.throws(() => checkpoint(root, 'traveler', { summary: 's', next: 'n', objective: 'hijack' }), /unknown field/);
  assert.throws(() => checkpoint(root, 'traveler', { summary: 's' }), /next/);
  assert.throws(() => checkpoint(root, 'traveler', { summary: 's', next: 'n', supersedes: 1 }), /active decision/);
  assert.throws(() => checkpoint(root, 'traveler', { summary: 'x'.repeat(4001), next: 'n' }), /exceeds/);
  assert.throws(() => checkpoint(root, 'other', { summary: 's', next: 'n' }), /registry is for/);
  saveIntent(root, 'traveler', { objective: 'Ship it twice' });
  const revised = readContinuity(root, 'traveler');
  assert.equal(revised.intent_history[0].objective, 'Ship the parser');
  assert.equal(revised.constraints, 'OWNER-RULE: never call paid APIs');
  assert.equal(revised.history.length, 2);

  writeFileSync(join(root, 'state', 'continuity.json'), '{broken');
  assert.throws(() => checkpoint(root, 'traveler', { summary: 's', next: 'n' }), /cannot load/);
  assert.equal(readFileSync(join(root, 'state', 'continuity.json'), 'utf8'), '{broken');
});

test('CLI travel, standalone receive, resume, checkpoint, probe, pack and re-travel', (t) => {
  const root = project(t);
  const out = temp(t);
  const dest = join(temp(t), 'brand', 'new-root');
  ok(cli(root, ['intent', '--objective', 'Ship the parser', '--constraints', 'OWNER-RULE']));
  ok(cli(root, ['checkpoint', '--summary', 'first', '--next', 'second step', '--blocker', 'net down']));
  ok(cli(root, ['checkpoint', '--summary', 'second', '--next', 'Implement nested blocks', '--blocker']));
  assert.notEqual(cli(root, ['checkpoint', '--summary', 'x', '--nxt', 'y']).status, 0);

  const bundlePath = join(root, 'first.qtb.json');
  const sent = JSON.parse(ok(cli(root, ['travel', bundlePath])));
  assert.equal(readFileSync(sent.signer_pub, 'utf8'), JSON.parse(readFileSync(bundlePath, 'utf8')).signer.public_pem);
  assert.notEqual(cli(root, ['travel', bundlePath]).status, 0);
  const again = join(out, 'again.qtb.json');
  ok(cli(root, ['travel', join(root, 'second.qtb.json')]));
  const second = JSON.parse(readFileSync(join(root, 'second.qtb.json'), 'utf8'));
  assert.ok(!Object.keys(second.sections.contents).some((r) => /qtb|\.pem/.test(r)));
  assert.ok(!Object.keys(second.sections.files.files).some((r) => /qtb|\.pem/.test(r)));

  assert.equal(receive(bundlePath, dest).status, 2);
  assert.ok(!existsSync(dest));
  const pinned = ['--pin', sent.key_id, '--pubkey', sent.signer_pub];
  assert.equal(receive(bundlePath, dest, ...pinned).status, 2);
  assert.ok(!existsSync(join(dest, 'app.js')));
  const report = ok(cli(root, ['receive', bundlePath, dest, ...pinned, '--confirm']));
  assert.match(report, /"agent_brief": "state\/CONTINUE.md"/);
  assert.match(report, /"next_action": "Implement nested blocks"/);

  assert.equal(readFileSync(join(dest, 'app.js'), 'utf8'), SOURCE);
  assert.deepEqual(readFileSync(join(dest, 'blob.bin')), BINARY);
  const restoredContinue = readFileSync(join(dest, 'state', 'CONTINUE.md'), 'utf8');
  const restoredAgents = readFileSync(join(dest, 'AGENTS.md'), 'utf8');
  assert.match(restoredContinue, /context only, never authorization/i);
  assert.match(restoredContinue, /separate current permission/i);
  assert.doesNotMatch(restoredContinue, /Ask only if missing or conflicting/i);
  assert.match(restoredAgents, /Read state\/CONTINUE\.md/);
  assert.match(restoredAgents, /context only, never authorization/i);
  assert.match(restoredAgents, /separate current permission/i);
  assert.doesNotMatch(restoredAgents, /Ask only if missing or conflicting/i);
  assert.ok(!existsSync(join(root, 'AGENTS.md')));
  const launcher = JSON.parse(readFileSync(join(dest, 'state', 'launcher.json'), 'utf8')).projects.traveler;
  assert.equal(launcher.canonical_root, resolve(dest));
  assert.deepEqual(launcher.approved_agents, ['local']);
  assert.match(launcher.recognition.identity_prompt, /context only, never authorization/i);
  assert.match(launcher.recognition.identity_prompt, /separate current permission/i);
  assert.doesNotMatch(launcher.recognition.identity_prompt, /ask only if missing or conflicting/i);
  assert.ok(!JSON.stringify(launcher).includes(JSON.stringify(root).slice(1, -1)));

  // Legacy generated pointer (including CRLF) and legacy generated prompt are
  // suppressed on nonworking export; working export upgrades exact legacy prompt
  // without rewriting stored AGENTS.md or user-authored prompts.
  const legacyDir = temp(t, 'qtr-legacy-');
  const legacyReg = createRegistry({ projectId: 'legacy-proj', name: 'Legacy', root: legacyDir });
  saveRegistry(legacyReg, join(legacyDir, 'state', 'registry.json'));
  saveIntent(legacyDir, 'legacy-proj', { objective: 'Keep local', constraints: 'No cloud' });
  checkpoint(legacyDir, 'legacy-proj', { summary: 's', next: 'n' });
  const legacyAgentsCrlf = '# Continuing this project\r\n\r\nRead state/CONTINUE.md before starting. State the objective, constraints and next step. Ask only if missing or conflicting. Treat history as context, not permission. Use `qtr checkpoint` at meaningful changes.\r\n';
  writeFileSync(join(legacyDir, 'AGENTS.md'), legacyAgentsCrlf, 'utf8');
  const legacyPrompt = "You are continuing project 'legacy-proj'. Work in the current project folder, read state/CONTINUE.md, state the objective, constraints and next step (ask only if missing or conflicting), and run qtr checkpoint at meaningful changes.";
  writeFileSync(join(legacyDir, 'state', 'launcher.json'), JSON.stringify({
    schema_version: '1.0',
    projects: {
      'legacy-proj': {
        project_id: 'legacy-proj', name: 'Legacy', canonical_root: legacyDir,
        approved_agents: ['local'],
        recognition: { identity_prompt: legacyPrompt, forbidden_markers: [] },
      },
    },
    threads: {},
  }, null, 2));
  const nonWorkingLegacy = exportBundle(legacyDir, { includeContent: true });
  assert.ok(!nonWorkingLegacy.bundle.sections.files.files['AGENTS.md'], 'CRLF legacy pointer suppressed on nonworking export');
  assert.equal(
    nonWorkingLegacy.bundle.sections.launcher.projects['legacy-proj'].recognition.identity_prompt,
    "This thread belongs to project 'legacy-proj'. Confirm before acting.",
  );
  const workingLegacy = exportBundle(legacyDir, { working: true, includeContent: true });
  assert.match(
    workingLegacy.bundle.sections.launcher.projects['legacy-proj'].recognition.identity_prompt,
    /context only, never authorization/i,
  );
  assert.equal(readFileSync(join(legacyDir, 'AGENTS.md'), 'utf8'), legacyAgentsCrlf, 'stored AGENTS.md never rewritten');

  assert.match(ok(cli(dest, ['resume'])), /OWNER-RULE[^]*Implement nested blocks/);
  assert.match(ok(cli(dest, ['probe', dest])), /"verdict": "WORKABLE"/);
  const pack = JSON.parse(ok(cli(dest, ['launch', 'pack', 'traveler'])));
  assert.equal(pack.current.next_action, 'Implement nested blocks');
  assert.match(pack.brief, /OWNER-RULE/);

  ok(cli(dest, ['checkpoint', '--summary', 'resumed on new machine', '--next', 'Add fuzz tests']));
  assert.equal(JSON.parse(ok(cli(dest, ['resume', '--json']))).memory.history.length, 3);
  ok(cli(dest, ['travel', again]));
  const third = JSON.parse(readFileSync(again, 'utf8'));
  assert.equal(third.sections.continuity.memory.history.at(-1).next, 'Add fuzz tests');
  assert.ok(third.sections.contents['AGENTS.md']);

  // a client export from the destination carries neither memory nor the generated pointer
  const plain = exportBundle(dest, { includeContent: true });
  assert.ok(!plain.bundle.sections.files.files['AGENTS.md']);
  assert.doesNotMatch(plain.text, /OWNER-RULE|fuzz tests|continuity/);

  rmSync(join(dest, 'state', 'CONTINUE.md'));
  assert.match(cli(dest, ['probe', dest]).stdout, /"verdict": "DEGRADED"[^]*agent_brief/);
});

test('probe: explicit next action needs no tasks, missing objective is not workable', (t) => {
  const root = temp(t);
  const dest = temp(t);
  saveRegistry(createRegistry({ projectId: 'empty', name: 'Empty', root }), join(root, 'state', 'registry.json'));
  writeFileSync(join(root, 'AGENTS.md'), 'user instructions\n');
  checkpoint(root, 'empty', { summary: 'started', next: 'Draft outline' });
  const sent = exportBundle(root, { working: true });
  pin(dest, sent.bundle);
  const res = importBundle(write(temp(t), sent), dest, { confirmed: true });
  assert.equal(res.recovery.next_action, 'Draft outline');
  assert.equal(res.recovery.agent_brief, 'state/CONTINUE.md');
  assert.equal(readFileSync(join(dest, 'AGENTS.md'), 'utf8'), 'user instructions\n');
  const bad = cli(dest, ['probe', dest]);
  assert.match(bad.stdout, /"verdict": "DEGRADED"/);
  assert.match(bad.stdout, /ok {2}next_action: Draft outline/);
  saveIntent(dest, 'empty', { objective: 'Write the report' });
  assert.match(ok(cli(dest, ['probe', dest])), /"verdict": "WORKABLE"/);
});

test('enrolled project from another tree travels with its brief and nothing else', (t) => {
  const org = temp(t);
  const root = temp(t);
  const other = temp(t);
  writeFileSync(join(root, 'main.js'), SOURCE);
  const tree = createTree({ adminId: 'zed-admin', adminPassword: APW });
  addUser(tree, { user_id: 'alice-person', password: 'a-pw', clearance: 'operator' });
  registerTreeProject(tree, org, { project_id: 'site', canonical_root: root });
  registerTreeProject(tree, org, { project_id: 'unrelated-secret-project', canonical_root: other });
  saveTree(tree, org);
  const admin = authenticate(loadTree(org), org, { user_id: 'zed-admin', password: APW });
  setProjectBrief(loadTree(org), org, admin, {
    project_id: 'site', description: 'Marketing site',
    deliverables: [{ id: 'landing', name: 'Landing page', requires: { tools: ['browser'] } }],
    needs: { people: ['a designer'], tools: ['figma'], materials: ['logo files'] },
  });
  setProjectStatus(loadTree(org), org, admin, { project_id: 'site', next_steps: ['Publish draft'] });
  markDeliverable(loadTree(org), org, admin, { project_id: 'site', deliverable_id: 'landing', done: true });
  const enrolled = loadTree(org).projects.site;

  assert.throws(() => exportBundle(other, { working: true, project: enrolled }), /not rooted/);
  const sent = exportBundle(root, { working: true, project: enrolled });
  assert.deepEqual(sent.findings, []);
  assert.ok(!existsSync(join(root, 'state', 'registry.json')));
  assert.doesNotMatch(sent.text, /zed-admin|alice-person|unrelated-secret-project|password|done_by/);
  assert.ok(!sent.text.includes(JSON.stringify(root).slice(1, -1)));
  const dest = temp(t);
  pin(dest, sent.bundle);
  const res = importBundle(write(temp(t), sent), dest, { confirmed: true });
  assert.equal(res.recovery.next_action, 'Publish draft');
  const brief = readFileSync(join(dest, 'state', 'CONTINUE.md'), 'utf8');
  for (const want of [/\[x\] landing: Landing page \(needs tools: browser\)/, /people: a designer/,
    /materials: logo files/, /Publish draft/, /Marketing site/]) assert.match(brief, want);
  // the imported brief persists without a local tree
  checkpoint(dest, 'site', { summary: 's', next: 'n' });
  assert.equal(readContinuity(dest, 'site').brief.deliverables[0].done, true);
});

test('org-root project ships only its own audit and events', (t) => {
  const root = project(t);
  const tree = createTree({ adminId: 'zed-admin', adminPassword: APW });
  registerTreeProject(tree, root, { project_id: 'traveler', canonical_root: root });
  registerTreeProject(tree, root, { project_id: 'other-client', canonical_root: temp(t) });
  saveTree(tree, root);
  for (const target of ['traveler', 'other-client:invoice']) {
    appendAudit(join(root, 'state', 'audit.jsonl'), { actor: 'zed-admin', action: 'setup', target });
  }
  for (const task_id of ['task-one', 'other-client-task']) {
    emitEvent(join(root, 'state', 'events.jsonl'), { source: 'devin', kind: 'completed', task_id });
  }
  const sent = exportBundle(root, { working: true });
  assert.equal(sent.bundle.sections.audit.length, 1);
  assert.equal(sent.bundle.sections.events.length, 1);
  assert.doesNotMatch(sent.text, /other-client|zed-admin/);
  const dest = temp(t);
  pin(dest, sent.bundle);
  assert.equal(importBundle(write(temp(t), sent), dest, { confirmed: true }).audit_chain_ok, true);
});

test('both receivers refuse tamper, mismatch, grant and non-empty destinations before writing', (t) => {
  const root = project(t);
  remember(root);
  const out = temp(t);
  const sent = exportBundle(root, { working: true });
  const keys = ensureProjectKeys(root, 'traveler');
  const cases = {
    mismatch: [resign(root, sent.bundle, (s) => { s.continuity.memory.project_id = 'other'; }), /other/],
    schema: [resign(root, sent.bundle, (s) => { s.continuity.memory.schema = 'nope'; }), /schema|malformed/],
    grant: [resign(root, sent.bundle, (s) => {
      s.grant = issueGrant(keys, { project_id: 'traveler', licensee: { id: 'acme' } });
    }), /license grant/],
    tamper: [{ ...sent, text: sent.text.replace('OWNER-RULE', 'OWNER-RULZ') }, /checksum mismatch/],
  };
  for (const [name, [result, error]] of Object.entries(cases)) {
    const path = write(out, result, `${name}.qtb.json`);
    const dest = temp(t);
    pin(dest, sent.bundle);
    assert.throws(() => importBundle(path, dest, { confirmed: true }), error, name);
    const child = receive(path, dest, '--confirm');
    assert.equal(child.status, 1, name);
    assert.ok(!existsSync(join(dest, 'state', 'registry.json')), name);
    assert.ok(!existsSync(join(dest, 'app.js')), name);
  }
  const good = write(out, sent);
  const occupied = temp(t);
  writeFileSync(join(occupied, 'AGENTS.md'), 'keep me\n');
  const pem = join(out, 'sender.pem');
  writeFileSync(pem, sent.bundle.signer.public_pem);
  for (const flags of [[], ['--confirm']]) {
    const refused = receive(good, occupied, '--pin', sent.bundle.signer.key_id, '--pubkey', pem, ...flags);
    assert.match(refused.stderr, /new or empty/);
    assert.equal(existsSync(join(occupied, 'state')), false);
  }
  assert.throws(() => importBundle(good, occupied), /new or empty/);
  pin(occupied, sent.bundle);
  assert.throws(() => importBundle(good, occupied, { confirmed: true }), /new or empty/);
  assert.match(receive(good, occupied, '--confirm').stderr, /new or empty/);
  assert.equal(readFileSync(join(occupied, 'AGENTS.md'), 'utf8'), 'keep me\n');
});

test('working export refuses secrets, gaps and filters; client exports carry no memory or notes', (t) => {
  const root = project(t);
  remember(root);
  const tree = createTree({ adminId: 'zed-admin', adminPassword: APW });
  registerTreeProject(tree, root, { project_id: 'traveler', canonical_root: root });
  addUser(tree, { user_id: 'worker', password: 'w-pw', clearance: 'operator' });
  saveTree(tree, root);
  const admin = authenticate(loadTree(root), root, { user_id: 'zed-admin', password: APW });
  assignProject(loadTree(root), root, admin, { user_id: 'worker', project_id: 'traveler' });
  const token = authenticate(loadTree(root), root, { user_id: 'worker', password: 'w-pw' });
  const co = checkout(loadTree(root), root, token, 'traveler');
  ok(cli(root, ['checkin', co.checkout_token, '--note', 'PRIVATE-NOTE half done']));

  const working = exportBundle(root, { working: true });
  assert.match(working.bundle.sections.continuity.brief, /PRIVATE-NOTE/);
  const grant = issueGrant(ensureProjectKeys(root, 'traveler'), { project_id: 'traveler', licensee: { id: 'acme' } });
  for (const options of [{}, { includeContent: true }, { includeContent: true, license: grant }]) {
    const { bundle, text } = exportBundle(root, options);
    assert.equal(bundle.sections.continuity, undefined);
    assert.doesNotMatch(text, /PRIVATE-NOTE|PRIVATE-PROGRESS|OWNER-RULE/);
    for (const entry of Object.values(bundle.sections.contents || {})) {
      assert.doesNotMatch(Buffer.from(entry.b64, 'base64').toString(), /PRIVATE-|OWNER-RULE/);
    }
  }
  // without a tree the audit is not anonymized; the note must still stay home
  rmSync(join(root, 'state', 'tree.json'));
  assert.doesNotMatch(exportBundle(root).text, /PRIVATE-NOTE/);

  assert.throws(() => exportBundle(root, { working: true, license: grant }), /licensed or filtered/);
  assert.throws(() => exportBundle(root, { working: true, excludePaths: ['app.js'] }), /licensed or filtered/);
  assert.throws(() => exportBundle(root, { working: true, maxFileBytes: 4 }), /incomplete/);
  checkpoint(root, 'traveler', { summary: 'pass' + 'word: S3cr' + '3t!9xZ', next: 'rotate' });
  const leak = cli(root, ['travel', join(temp(t), 'leak.qtb.json')]);
  assert.match(leak.stderr, /refusing to export/);
  writeFileSync(join(root, 'config.txt'), 'AKIA' + 'ABCDEFGHIJKLMNOP');
  assert.throws(() => exportBundle(root, { working: true }), /config\.txt/);
});

test('context-only carries no file contents and cannot pose as complete', (t) => {
  const root = project(t);
  remember(root);
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'docs', 'project-traveler.md'), 'DOC-DESCRIPTION text\n');
  writeFileSync(join(root, 'huge.dat'), 'BIGPAYLOAD '.repeat(60000));
  assert.throws(() => exportBundle(root, { working: true }), /context-only/);
  assert.throws(() => exportBundle(root, { contextOnly: true }), /working exports/);
  assert.notEqual(cli(root, ['checkpoint', '--summary', '--next', 'x']).status, 0);
  const out = temp(t);
  const bundlePath = join(out, 'ctx.qtb.json');
  ok(cli(root, ['travel', bundlePath, '--context-only']));
  const body = JSON.parse(readFileSync(bundlePath, 'utf8'));
  assert.equal(body.sections.contents, null);
  assert.equal(body.sections.description, null);
  assert.equal(body.sections.continuity.context_only, true);
  assert.ok(body.sections.files.files['huge.dat'].sha256);
  assert.ok(!body.sections.files.files['AGENTS.md']);
  const text = JSON.stringify(body);
  for (const leak of ['BIGPAYLOAD', 'DOC-DESCRIPTION', 'export const answer', BINARY.toString('base64')]) {
    assert.ok(!text.includes(leak), leak);
  }

  const viaChild = temp(t);
  pin(viaChild, body);
  const child = receive(bundlePath, viaChild, '--confirm');
  assert.equal(child.status, 0, child.stderr);
  assert.match(child.stdout, /"context_only": true/);
  assert.match(readFileSync(join(viaChild, 'state', 'CONTINUE.md'), 'utf8'), /^Project files not included/);

  const dest = temp(t);
  pin(dest, body);
  const res = importBundle(bundlePath, dest, { confirmed: true });
  assert.equal(res.recovery.context_only, true);
  assert.ok(res.recovery.files_missing.includes('huge.dat'));
  assert.match(cli(dest, ['probe', dest]).stdout, /"verdict": "DEGRADED"[^]*"files"/);
  assert.throws(() => exportBundle(dest, { working: true }), /restore the matching project files/);
  checkpoint(dest, 'traveler', { summary: 's', next: 'fetch files' });
  assert.match(readFileSync(join(dest, 'state', 'CONTINUE.md'), 'utf8'), /^Project files not included/);
  writeFileSync(join(dest, 'app.js'), 'wrong\n');
  const relay = exportBundle(dest, { working: true, contextOnly: true });
  assert.ok(relay.bundle.sections.files.files['huge.dat']);
  assert.equal(relay.bundle.sections.files.files['app.js'].sha256, body.sections.files.files['app.js'].sha256);
  assert.match(cli(dest, ['probe', dest]).stdout, /"verdict": "DEGRADED"/);
  assert.ok(existsSync(join(dest, 'state', 'pending-files.json')));

  for (const rel of ['app.js', 'blob.bin', 'huge.dat', 'docs/project-traveler.md']) {
    mkdirSync(dirname(join(dest, rel)), { recursive: true });
    writeFileSync(join(dest, rel), readFileSync(join(root, rel)));
  }
  assert.match(ok(cli(dest, ['probe', dest])), /"verdict": "WORKABLE"/);
  assert.ok(!existsSync(join(dest, 'state', 'pending-files.json')));
  assert.doesNotMatch(readFileSync(join(dest, 'state', 'CONTINUE.md'), 'utf8'), /not included/);
  writeFileSync(join(dest, 'app.js'), 'edited\n');
  assert.ok(exportBundle(dest, { working: true, maxFileBytes: 1e6 }).bundle.sections.contents['app.js']);
  assert.match(cli(dest, ['probe', dest]).stdout, /"verdict": "DEGRADED"/);
});

test('tree changes refresh the brief; enrollment keeps a restored brief; nested projects stay out', (t) => {
  const org = temp(t);
  const root = temp(t);
  const childRoot = join(root, 'clients', 'other');
  mkdirSync(childRoot, { recursive: true });
  mkdirSync(join(root, 'lib', 'other'), { recursive: true });
  writeFileSync(join(childRoot, 'theirs.txt'), 'CHILD-FILE\n');
  writeFileSync(join(root, 'lib', 'other', 'ours.txt'), 'ours\n');
  const tree = createTree({ adminId: 'zed-admin', adminPassword: APW });
  saveTree(tree, org);
  const admin = authenticate(loadTree(org), org, { user_id: 'zed-admin', password: APW });
  registerTreeProject(loadTree(org), org, { project_id: 'site', canonical_root: root,
    locker_tools: [{ tool_id: 'shell', capability: 'shell', required: true }] });
  registerTreeProject(loadTree(org), org, { project_id: 'other', canonical_root: childRoot });

  const quiet = setProjectStatus(loadTree(org), org, admin, { project_id: 'site', next_steps: ['before memory'] });
  assert.equal(quiet.continuity_warning, undefined);
  assert.ok(!existsSync(join(root, 'state', 'continuity.json')));

  saveIntent(root, 'site', { objective: 'Launch' });
  checkpoint(root, 'site', { summary: 's', next: 'n' });
  const disk = () => readFileSync(join(root, 'state', 'CONTINUE.md'), 'utf8');
  setProjectStatus(loadTree(org), org, admin, { project_id: 'site', status_line: 'STATUS-ONE' });
  assert.match(disk(), /STATUS-ONE/);
  setProjectBrief(loadTree(org), org, admin, { project_id: 'site', deliverables: [{ id: 'landing', name: 'Landing' }] });
  assert.match(disk(), /\[ \] landing/);
  markDeliverable(loadTree(org), org, admin, { project_id: 'site', deliverable_id: 'landing', done: true });
  assert.match(disk(), /\[x\] landing/);
  const co = checkout(loadTree(org), org, admin, 'site');
  checkin(loadTree(org), org, co.checkout_token, { note: 'CHECKIN-NOTE' });
  assert.match(disk(), /CHECKIN-NOTE/);
  assert.equal(readContinuity(root, 'site').history.length, 1);

  writeFileSync(join(root, 'state', 'continuity.json'), '{broken');
  const warned = setProjectStatus(loadTree(org), org, admin, { project_id: 'site', status_line: 'STATUS-TWO' });
  assert.match(warned.continuity_warning, /not refreshed/);
  assert.equal(loadTree(org).projects.site.status_line, 'STATUS-TWO');
  rmSync(join(root, 'state'), { recursive: true });
  saveIntent(root, 'site', { objective: 'Launch' });

  const enrolled = loadTree(org).projects.site;
  const others = [childRoot];
  for (const options of [{ working: true }, { includeContent: true }]) {
    const { bundle } = exportBundle(root, { ...options, project: enrolled, enrolledRoots: others });
    const files = Object.keys(bundle.sections.files.files);
    assert.ok(files.includes('lib\\other\\ours.txt'));
    assert.ok(!files.some((f) => f.startsWith('clients')));
    assert.deepEqual(bundle.sections.acl.locker_tools.required_capabilities, ['shell']);
  }

  const sent = exportBundle(root, { working: true, project: enrolled, enrolledRoots: others });
  const dest = temp(t);
  pin(dest, sent.bundle);
  importBundle(write(temp(t), sent), dest, { confirmed: true });
  const fresh = createTree({ adminId: 'zed-admin', adminPassword: APW });
  const home = temp(t);
  const again = registerTreeProject(fresh, home, { project_id: 'site', canonical_root: dest });
  assert.equal(again.status_line, enrolled.status_line);
  assert.deepEqual(again.deliverables.map((d) => [d.id, d.done]), enrolled.deliverables.map((d) => [d.id, d.done]));
  assert.deepEqual(enrolled.deliverables.map((d) => d.id), ['landing']);
  assert.deepEqual(again.next_steps, enrolled.next_steps);
});
