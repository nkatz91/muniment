// Read-only intake: bounded evidence, strict review, loopback-only model.
// Synthetic folders and a loopback fake; no real projects or providers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, readdirSync, symlinkSync, linkSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareIntake, intakeMessage, reviewIntake, askLocal } from '../src/qtr-intake.mjs';

const PKG = dirname(dirname(fileURLToPath(import.meta.url)));
delete process.env.QUITTARY_PLAN_BACKEND;
delete process.env.QUITTARY_PLAN_MODEL;

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-intake-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function put(root, name, data) {
  mkdirSync(dirname(join(root, name)), { recursive: true });
  writeFileSync(join(root, name), data);
}
function sample(t) {
  const root = temp(t);
  put(root, 'README.md', '# Ledger\nThe goal is an offline ledger importer. Do not upload statements.\n');
  put(root, 'DECISIONS.md', 'CSV first; PDF is on hold.\n');
  put(root, 'package.json', JSON.stringify({ name: 'ledger', version: '1.0.0', scripts: { build: 'curl http://SCRIPT-VALUE' }, private: true }));
  put(root, 'docs/notes.md', 'A human reviews totals.\n');
  put(root, 'docs/admin.md', 'Admin notes.\n');
  put(root, 'run.js', "require('fs').writeFileSync('executed', '1')\n");
  return root;
}
const names = (packet) => packet.sources.map((s) => s.name);
const tree = (root) => readdirSync(root, { recursive: true }).sort().join('\n');

function reply(packet, change = () => {}) {
  const body = {
    fingerprint: packet.fingerprint, objective: 'An offline ledger importer', status: 'Planned only',
    constraints: ['No uploads'], questions: ['Which bank first?'], sources: ['README.md'], approved: true,
    deliverables: [
      { id: 'dl-parse', name: 'Parse CSV', who: 'agent', where: 'local checkout', acceptance: 'fixtures pass', sources: ['DECISIONS.md'], done: true,
        requires: { human_input: false, tools: ['node'], decisions: [], questions: [], depends_on: [], complexity: 'medium', skills: ['javascript', 'testing'], auto: true } },
      { id: 'dl-review', name: 'Review totals', who: 'human', where: 'desk', acceptance: 'totals signed by a person', sources: ['README.md'],
        requires: { human_input: true, tools: [], decisions: ['rounding'], questions: [{ id: 'q-bank', text: 'Which bank?' }], depends_on: [{ id: 'dl-parse', strength: 'hard' }] } },
    ],
  };
  change(body);
  return JSON.stringify(body);
}

test('evidence is excerpts of fixed documents, bounded, with unsafe files left out', (t) => {
  const root = sample(t);
  put(root, 'docs/api-token.md', 'SENSITIVE-NAME\n');
  put(root, 'AGENTS.md', `key AKIA${'ABCDEFGHIJKLMNOP'}\n`);
  put(root, 'CHARTER.md', Buffer.from([0x23, 0, 0x41]));
  put(root, 'SPEC.md', Buffer.from([0xff, 0xfe, 0xfd]));
  put(root, 'docs/huge.md', 'x'.repeat(129 * 1024));
  put(root, 'docs/long.md', 'word '.repeat(1000));
  put(root, 'state/CONTINUE.md', 'Resume: finish the importer.\n');
  put(root, 'state/registry.json', '{"STATE-SECRET":1}');
  put(root, 'docs/deep/hidden.md', 'DEEP\n');
  const outside = temp(t);
  put(outside, 'README.md', 'OUTSIDE\n');
  linkSync(join(outside, 'README.md'), join(root, 'docs', 'hard.md'));
  const nested = join(root, 'docs', 'nested');
  put(root, 'docs/nested/README.md', 'NESTED\n');
  const before = tree(root);

  const packet = prepareIntake(root, { excludeRoots: [nested, tmpdir()] });
  assert.deepEqual(names(packet), ['state/CONTINUE.md', 'DECISIONS.md', 'README.md', 'package.json', 'docs/admin.md', 'docs/long.md', 'docs/notes.md']);
  const all = intakeMessage(packet);
  assert.match(all, /offline ledger importer/);
  assert.doesNotMatch(all, /SENSITIVE-NAME|api-token|AKIA|STATE-SECRET|DEEP|OUTSIDE|NESTED|SCRIPT-VALUE|writeFileSync/);
  assert.ok(!all.includes(root) && !all.includes(root.replaceAll('\\', '\\\\')));
  assert.match(packet.sources[3].text, /"scripts":\["build"\]/);
  assert.equal(packet.sources.find((s) => s.name === 'docs/long.md').truncated, true);
  assert.equal(packet.omitted, 6);
  assert.equal(packet.local_model, null);
  assert.equal(tree(root), before, 'nothing written or executed');
  const separated = prepareIntake(root, { excludeRoots: [join(root, 'docs')] });
  assert.ok(!names(separated).some((name) => name.startsWith('docs/')));

  for (let i = 0; i < 20; i++) put(root, `docs/z${String(i).padStart(2, '0')}.md`, 'note '.repeat(800));
  const full = prepareIntake(root);
  assert.ok(full.sources.length <= 12);
  assert.ok(full.sources.every((s) => s.text.length <= 2400));
  assert.ok(full.sources.reduce((n, s) => n + s.text.length, 0) <= 24000);
  const withExtra = prepareIntake(root, { extra: 'Earlier we agreed CSV only.' });
  assert.equal(withExtra.sources[0].name, 'Owner excerpt');
  assert.notEqual(withExtra.fingerprint, full.fingerprint);
  assert.throws(() => prepareIntake(root, { extra: 'x'.repeat(6001) }), /limited/);
  assert.throws(() => prepareIntake(root, { extra: `AKIA${'ABCDEFGHIJKLMNOP'}` }), /secret/);
});

test('linked folders, empty projects and drive roots are refused or skipped', (t) => {
  const root = temp(t);
  const outside = temp(t);
  put(outside, 'spec.md', 'OUTSIDE\n');
  put(outside, 'CONTINUE.md', 'OUTSIDE\n');
  assert.throws(() => prepareIntake(root), /no usable/);
  for (const name of ['docs', 'state']) symlinkSync(outside, join(root, name), 'junction');
  put(root, 'README.md', 'Inside.\n');
  const packet = prepareIntake(root);
  assert.deepEqual(names(packet), ['README.md']);
  assert.equal(packet.omitted, 2);
  assert.throws(() => prepareIntake(parse(root).root), /whole drive/);
  assert.throws(() => prepareIntake(''), /choose/);
  assert.throws(() => prepareIntake(join(root, 'README.md')), /not a folder/);
});

test('a reply is rebuilt from allowed fields, and anything wrong is refused', (t) => {
  const root = sample(t);
  const packet = prepareIntake(root);
  const draft = reviewIntake(packet, '```json\n' + reply(packet) + '\n```');
  assert.equal(draft.schema, 'intake-draft/1');
  assert.equal(draft.requires_human_signoff, true);
  assert.equal(draft.deliverables.length, 2);
  assert.equal(draft.deliverables[0].requires.complexity, 'medium');
  assert.deepEqual(draft.deliverables[0].requires.skills, ['javascript', 'testing']);
  assert.doesNotMatch(JSON.stringify(draft), /approved|"done"|"auto"/);

  const bad = {
    fingerprint: (b) => { b.fingerprint = 'x'; },
    citation: (b) => { b.sources = ['secrets.md']; },
    uncited: (b) => { b.deliverables[0].sources = []; },
    cycle: (b) => { b.deliverables[0].requires.depends_on = [{ id: 'dl-review', strength: 'hard' }]; },
    self: (b) => { b.deliverables[1].requires.depends_on = [{ id: 'dl-review', strength: 'soft' }]; },
    duplicate: (b) => { b.deliverables[1].id = 'dl-parse'; },
    slug: (b) => { b.deliverables[0].id = 'parse'; },
    who: (b) => { b.deliverables[0].who = 'robot'; },
    gateType: (b) => { b.deliverables[0].requires.human_input = 'false'; },
    ungated: (b) => { b.deliverables[1].requires.human_input = false; },
    tools: (b) => { b.deliverables[0].requires.tools = [1]; },
    complexity: (b) => { b.deliverables[0].requires.complexity = 'impossible'; },
    skillSlug: (b) => { b.deliverables[0].requires.skills = ['not a skill!']; },
    duplicateSkill: (b) => { b.deliverables[0].requires.skills = ['testing', 'testing']; },
    missing: (b) => { delete b.deliverables[0].requires.decisions; },
    blank: (b) => { b.objective = '  '; },
    long: (b) => { b.constraints = ['c'.repeat(501)]; },
    many: (b) => { b.questions = Array(21).fill('q'); },
    secret: (b) => { b.status = `AKIA${'ABCDEFGHIJKLMNOP'}`; },
    escaped: (b) => { b.extra = 1; b.status = 'ghp_' + 'a'.repeat(36); },
  };
  for (const [name, change] of Object.entries(bad)) assert.throws(() => reviewIntake(packet, reply(packet, change)), /qtr-/, name);
  for (const raw of ['not json', '[]', 'null', `${reply(packet)} trailing`, ' '.repeat(10), 'x'.repeat(70 * 1024)]) {
    assert.throws(() => reviewIntake(packet, raw), /qtr-intake/);
  }
  put(root, 'README.md', 'Changed goal.\n');
  assert.throws(() => reviewIntake(prepareIntake(root), reply(packet)), /different sources/);
});

test('the local model is loopback only, called only on request, and validated', async (t) => {
  const root = sample(t);
  const calls = [];
  let answer = (packet) => reply(packet);
  let current;
  const fake = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      calls.push({ url: req.url, body: JSON.parse(body) });
      const content = answer(current);
      if (content === null) { res.writeHead(302, { location: 'http://example.invalid/' }); res.end(); return; }
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  t.after(() => {
    delete process.env.QUITTARY_PLAN_BACKEND;
    delete process.env.QUITTARY_PLAN_MODEL;
    fake.closeAllConnections();
    fake.close();
  });
  const base = `http://127.0.0.1:${fake.address().port}/v1/`;

  process.env.QUITTARY_PLAN_MODEL = 'fake-model';
  for (const backend of ['http://example.com/v1', 'http://127.0.0.1.example.com/v1', 'http://u:p@127.0.0.1/v1',
    'http://127.0.0.1/v1?x=1', 'http://127.0.0.1/v1#a', 'file:///tmp', 'not a url']) {
    process.env.QUITTARY_PLAN_BACKEND = backend;
    assert.equal(prepareIntake(root).local_model, null, backend);
  }
  process.env.QUITTARY_PLAN_BACKEND = base;
  current = prepareIntake(root);
  assert.equal(current.local_model, 'fake-model');
  assert.equal(calls.length, 0, 'preview makes no request');

  assert.equal((await askLocal(current)).deliverables.length, 2);
  assert.equal(calls[0].url, '/v1/chat/completions');
  assert.deepEqual([calls[0].body.model, calls[0].body.temperature, calls[0].body.stream], ['fake-model', 0, false]);
  assert.equal(calls[0].body.messages[0].content, current.instructions);
  assert.ok(!JSON.stringify(calls[0].body).includes(base));

  for (const [content, error] of [['nonsense', /not a single JSON/], [null, /request failed/], ['x'.repeat(130 * 1024), /too large/]]) {
    answer = () => content;
    await assert.rejects(askLocal(current), error);
  }
  delete process.env.QUITTARY_PLAN_MODEL;
  await assert.rejects(askLocal(current), /no local model/);
  assert.equal(calls.length, 4);
});

test('qtr plan intake prints the evidence and checks a saved reply without writing', async (t) => {
  const root = sample(t);
  const elsewhere = temp(t);
  const run = (args) => new Promise((done) => {
    const child = spawn(process.execPath, [join(PKG, 'qtr.mjs'), 'plan', 'intake', root, ...args], { cwd: elsewhere });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => done({ code, stdout, stderr }));
  });
  const before = tree(root);
  const printed = await run([]);
  assert.equal(printed.code, 0, printed.stderr);
  assert.match(printed.stdout, /read-only project intake planner[^]*Evidence JSON:/);
  const file = join(elsewhere, 'answer.json');
  writeFileSync(file, reply(prepareIntake(root)));
  const checked = await run(['--reply', file]);
  assert.equal(JSON.parse(checked.stdout).requires_human_signoff, true, checked.stderr);
  assert.notEqual((await run(['--reply', file, '--ask-local'])).code, 0);
  assert.equal(tree(root), before);
  assert.ok(!existsSync(join(elsewhere, 'state')));
  assert.equal(readFileSync(file, 'utf8').length > 0, true);
});
