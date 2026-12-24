// Project intake over MCP: screened evidence, strict review, and one
// preauthorized first record. Synthetic temp folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync,
  symlinkSync, unlinkSync, linkSync, existsSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openIntake } from '../src/qtr-assessment.mjs';
import { EXCERPT_BREAK } from '../src/qtr-intake.mjs';
import { createRegistry, saveRegistry } from '../src/qtr-identity.mjs';
import { saveIntent, createBaseline } from '../src/qtr-continuity.mjs';

const CLI = join(dirname(dirname(fileURLToPath(import.meta.url))), 'qtr.mjs');
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
const ORDER = '# Work order\nCount printed copies for a small print shop.\nNever upload customer files.\nThe parser exists. Retries are not handled.\n';

function temp(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'qtr-assess-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function put(root, name, data) {
  mkdirSync(dirname(join(root, name)), { recursive: true });
  writeFileSync(join(root, name), data);
}
function project(t) {
  const root = temp(t);
  put(root, 'WORK-ORDER.md', ORDER);
  put(root, 'README.md', 'Readme for the print queue.\n');
  put(root, 'package.json', JSON.stringify({ name: 'queue', scripts: { build: 'SENTINEL-COMMAND' } }));
  return root;
}
const snapshot = (root) => readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile()).map((e) => `${join(e.parentPath, e.name)}:${readFileSync(join(e.parentPath, e.name)).toString('base64')}`)
  .sort().join('\n');

const rpc = (id, method, params) => ({ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), method, ...(params ? { params } : {}) });
const tool = (id, name, args, meta = true) => rpc(id, 'tools/call', { name, arguments: args, ...(meta ? { _meta: META } : {}) });
function serve(t, args, lines) {
  const elsewhere = temp(t);
  const run = spawnSync(process.execPath, [CLI, 'mcp', ...args], {
    input: lines.map((l) => JSON.stringify(l)).join('\n') + '\n', encoding: 'utf8', cwd: elsewhere,
    env: { ...process.env, QTR_ROOT: elsewhere }, timeout: 15000,
  });
  return { ...run, replies: run.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}

const invoke = (adapter, name, args = {}) => {
  const result = adapter.call(name, args);
  const payload = JSON.parse(result.content[0].text);
  if (result.isError) assert.equal(result.structuredContent, undefined);
  else assert.deepEqual(result.structuredContent, payload);
  return { ...payload, isError: result.isError };
};
const begin = (root) => invoke(openIntake(root), 'quittary_begin_intake');

const cite = (quote, source = 'WORK-ORDER.md') => [{ source, quote }];
const claim = (text, quote) => ({ text, basis: 'reported', citations: cite(quote) });
const unknown = { text: 'Not stated', basis: 'unknown', citations: [] };
function assess(fingerprint, change = () => {}) {
  const value = {
    fingerprint,
    product: claim('A print-ticket counter', 'Count printed copies'),
    audience: claim('A small print shop', 'for a small print shop'),
    status: claim('A parser exists', 'The parser exists.'),
    findings: [
      { kind: 'accomplishment', ...claim('Parser written', 'The parser exists.') },
      { kind: 'gap', ...claim('Retries unhandled', 'Retries are not handled.') },
      { kind: 'drift', ...unknown },
    ],
    idea: { text: 'Useful and narrow', basis: 'inferred', citations: cite('small print shop') },
    implementation: { text: 'Early', basis: 'inferred', citations: cite('Retries are not handled.') },
    recommendation: { action: 'continue', text: 'Handle retries', basis: 'inferred', citations: cite('Retries are not handled.') },
    reconsider_if: 'The shop stops billing per copy',
    constraints: [claim('Never upload customer files', 'Never upload customer files.')],
    questions: [],
  };
  change(value);
  return value;
}
const request = (fingerprint, change) => ({ assessment: assess(fingerprint, change), project_id: 'print-queue', next: 'Add a failing retry test' });
const reverse = (v) => (Array.isArray(v) ? v.map(reverse) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reverse(x)])) : v);

test('default intake lists three read-only tools and supplies only screened documents', (t) => {
  const root = project(t);
  put(root, 'state/CONTINUE.md', 'SENTINEL-STATE\n');
  put(root, 'AGENTS.md', 'SENTINEL-AGENTS\n');
  put(root, 'CHARTER.md', `AKIA${'ABCDEFGHIJKLMNOP'} SENTINEL-SECRET\n`);
  put(root, 'docs/api-token.md', 'SENTINEL-SENSITIVE\n');
  put(root, 'docs/(odd).md', 'SENTINEL-ODD\n');
  put(root, 'docs/design.md', 'Design notes.\n');
  put(root, 'docs/AGENTS.md', 'SENTINEL-AGENT-DOC\n');
  put(root, 'docs/CLAUDE.md', 'SENTINEL-CLAUDE-DOC\n');
  put(root, 'run.js', 'SENTINEL-CODE');
  const outside = temp(t);
  put(outside, 'a.md', 'SENTINEL-LINKED\n');
  linkSync(join(outside, 'a.md'), join(root, 'docs', 'linked.md'));
  const before = snapshot(root);

  const run = serve(t, ['--intake', root], [
    rpc(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } }),
    rpc(undefined, 'notifications/initialized'),
    rpc(2, 'tools/list'),
    tool(3, 'quittary_begin_intake', {}, false),
    tool(4, 'quittary_resume', {}),
    tool(5, 'quittary_apply_baseline', request('0'.repeat(64))),
    tool(6, 'quittary_begin_intake', { path: root }),
  ]);
  assert.equal(run.status, 0, run.stderr);
  const [init, list, packet, resume, apply, extra] = run.replies;
  assert.doesNotMatch(JSON.stringify(init), /print/i, 'no evidence before a call');
  assert.deepEqual(list.result.tools.map((x) => x.name), ['quittary_begin_intake', 'quittary_review_intake', 'quittary_propose_baseline']);
  assert.ok(list.result.tools.every((x) => x.annotations.readOnlyHint));
  const data = packet.result.structuredContent;
  assert.equal(data.schema, 'assessment-evidence/1');
  assert.deepEqual(data.sources.map((s) => s.name), ['WORK-ORDER.md', 'README.md', 'package.json', 'docs/design.md']);
  assert.equal(data.omitted, 6);
  assert.match(data.guide, /^Identify the intended finished product/);
  assert.equal(data.local_model, undefined);
  assert.doesNotMatch(run.stdout, /SENTINEL|qtr-assess-/);
  for (const reply of [resume, apply, extra]) assert.equal(reply.error.code, -32602);
  assert.equal(snapshot(root), before);
  assert.ok(!existsSync(join(root, 'state', 'continuity.json')));
});

test('a cited assessment reviews and proposes without writing; gaps in knowledge block the proposal', (t) => {
  const root = project(t);
  const before = snapshot(root);
  const { fingerprint } = begin(root);
  const adapter = openIntake(root);
  const reviewed = invoke(adapter, 'quittary_review_intake', { assessment: assess(fingerprint) });
  assert.equal(reviewed.isError, false, reviewed.error);
  assert.equal(reviewed.requires_human_signoff, true);
  assert.match(reviewed.notice, /not been independently verified/);
  assert.deepEqual([reviewed.omitted, reviewed.truncated], [0, []]);
  const proposed = invoke(adapter, 'quittary_propose_baseline', request(fingerprint));
  assert.equal(proposed.isError, false, proposed.error);
  assert.equal(proposed.baseline.objective, 'A print-ticket counter\nIntended audience: A small print shop');
  assert.equal(proposed.baseline.constraints, 'Never upload customer files');
  assert.match(proposed.digest, /^[a-f0-9]{64}$/);
  assert.equal(invoke(adapter, 'quittary_propose_baseline', reverse(request(fingerprint))).digest, proposed.digest);

  for (const change of [
    (a) => { a.audience = unknown; },
    (a) => { a.questions = ['Which printer?']; },
    (a) => { a.constraints = [unknown]; },
  ]) {
    assert.equal(invoke(adapter, 'quittary_review_intake', { assessment: assess(fingerprint, change) }).isError, false);
    assert.equal(invoke(adapter, 'quittary_propose_baseline', request(fingerprint, change)).isError, true);
  }
  assert.equal(invoke(adapter, 'quittary_propose_baseline', { ...request(fingerprint), project_id: 'Bad Id' }).isError, true);
  assert.equal(snapshot(root), before);
});

test('bad citations, extra claims, secrets and stale or foreign evidence are refused without echo or writes', (t) => {
  const root = project(t);
  const long = (middle) => `Start request\n${'word '.repeat(600)}${middle}${'word '.repeat(600)}\nFinal decision: wait.`;
  put(root, 'docs/long.md', long('unseen detail'));
  const { fingerprint, sources } = begin(root);
  const excerpt = sources.find((s) => s.name === 'docs/long.md');
  assert.equal(excerpt.truncated, true);
  assert.match(excerpt.text, /^Start request[^]*middle omitted by Quittary[^]*Final decision: wait\.$/);
  assert.doesNotMatch(excerpt.text, /unseen detail/);
  assert.ok(excerpt.text.length <= 2400);
  const adapter = openIntake(root);
  const quoting = (quote) => invoke(adapter, 'quittary_review_intake',
    { assessment: assess(fingerprint, (a) => { a.status.citations = cite(quote, 'docs/long.md'); }) });
  assert.equal(quoting('Final decision: wait.').isError, false);
  assert.equal(quoting('[... middle omitted by Quittary ...]').isError, true);
  const [head, tail] = excerpt.text.split(EXCERPT_BREAK);
  assert.equal(quoting(head.slice(-5) + EXCERPT_BREAK + tail.slice(0, 5)).isError, true);
  put(root, 'docs/long.md', long('changed detail'));
  assert.notEqual(begin(root).fingerprint, fingerprint, 'text outside the excerpt still counts');
  put(root, 'docs/long.md', long('unseen detail'));
  assert.equal(begin(root).fingerprint, fingerprint);
  const leak = invoke(adapter, 'quittary_propose_baseline', request(fingerprint, (a) => { a.audience.text = fingerprint; }));
  assert.match(leak.error, /sensitive text in input\.assessment\.audience\.text/);
  const bad = {
    source: (a) => { a.product.citations = cite('Count', 'SENTINEL.md'); },
    quote: (a) => { a.product.citations = cite('SENTINEL made up'); },
    case: (a) => { a.product.citations = cite('count printed copies'); },
    uncited: (a) => { a.product.citations = []; },
    citedUnknown: (a) => { a.product.basis = 'unknown'; },
    action: (a) => { a.recommendation = { action: 'stop', ...unknown }; },
    approval: (a) => { a.approved = 'SENTINEL'; },
    done: (a) => { a.findings[0].done = true; },
    missing: (a) => { delete a.idea; },
    blank: (a) => { a.reconsider_if = '  '; },
    control: (a) => { a.status.text = 'a\u202Eb'; },
    many: (a) => { a.constraints = Array(8).fill(a.constraints[0]); },
    secret: (a) => { a.status.text = `AKIA${'ABCDEFGHIJKLMNOP'}`; },
    huge: (a) => { a.questions = ['q '.repeat(40000)]; },
    fingerprint: (a) => { a.fingerprint = '0'.repeat(64); },
  };
  const incomplete = invoke(openIntake(root), 'quittary_review_intake', { assessment: assess(fingerprint, bad.missing) });
  assert.match(incomplete.error, /Expected exactly: fingerprint, product, audience, status, findings, idea, implementation, recommendation, reconsider_if, constraints, questions\./);
  const actions = 'continue, change-course, restart, stop, undetermined';
  assert.ok(begin(root).guide.includes(actions));
  for (const action of ['revise', 'repair']) {
    const failed = invoke(openIntake(root), 'quittary_review_intake', {
      assessment: assess(fingerprint, (a) => { a.recommendation.action = action; }),
    });
    assert.equal(failed.isError, true);
    assert.equal(failed.error, `Check input.assessment.recommendation.action. Choose one of: ${actions}.`);
  }
  const invalidReconsider = invoke(openIntake(root), 'quittary_review_intake', {
    assessment: assess(fingerprint, (a) => { a.reconsider_if = [a.product]; }),
  });
  assert.equal(invalidReconsider.error, 'Check input.assessment.reconsider_if. Expected one nonblank string of at most 500 characters.');
  const before = snapshot(root);
  for (const [name, change] of Object.entries(bad)) {
    const result = invoke(adapter, 'quittary_review_intake', { assessment: assess(fingerprint, change) });
    assert.equal(result.isError, true, name);
    assert.doesNotMatch(result.error, /SENTINEL|AKIA|qtr-assess-|[A-Z]:\\/, name);
    assert.equal(invoke(adapter, 'quittary_propose_baseline', request(fingerprint, change)).isError, true, name);
  }
  assert.equal(snapshot(root), before);

  const other = project(t);
  put(other, 'docs/long.md', long('unseen detail'));
  assert.match(invoke(openIntake(other), 'quittary_review_intake', { assessment: assess(fingerprint) }).error, /another folder/);
  put(root, 'docs/long.md', long('CHANGED'));
  assert.match(invoke(adapter, 'quittary_review_intake', { assessment: assess(fingerprint) }).error, /changed/);

  const alias = join(temp(t), 'alias');
  symlinkSync(root, alias, 'junction');
  const pinned = openIntake(alias);
  assert.equal(invoke(pinned, 'quittary_begin_intake').isError, false);
  unlinkSync(alias);
  symlinkSync(other, alias, 'junction');
  assert.match(invoke(pinned, 'quittary_begin_intake').error, /^Cannot read this project/);

  for (const folder of ['relative/SENTINEL', '\\\\server\\share', '//server/share', parse(root).root, join(root, 'SENTINEL-missing')]) {
    assert.throws(() => openIntake(folder), (e) => !e.message.includes('SENTINEL'), folder);
  }
  assert.throws(() => openIntake(temp(t), 'ABC'), /64 lowercase hex/);
  assert.match(invoke(openIntake(temp(t)), 'quittary_begin_intake').error, /no usable project documents/);
});

test('the owner previews, preauthorizes one proposal, and it becomes resumable context only', (t) => {
  const root = project(t);
  const { fingerprint } = begin(root);
  const ask = request(fingerprint);
  const { digest, request: canonical } = invoke(openIntake(root), 'quittary_propose_baseline', ask);
  const file = join(temp(t), 'request.json');
  writeFileSync(file, `\uFEFF${JSON.stringify(canonical)}`);
  const before = snapshot(root);
  const cli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: temp(t), env: { ...process.env, QTR_ROOT: undefined } });
  const preview = cli(['baseline', 'preview', root, file]);
  assert.equal(preview.status, 0, preview.stderr);
  assert.equal(JSON.parse(preview.stdout).digest, digest);
  assert.equal(snapshot(root), before);

  for (const args of [['--intake', root, '--approved-baseline', 'x'], ['--intake', root, '--approved-baseline'],
    ['--project', root, '--approved-baseline', digest], ['--intake', 'relative']]) {
    assert.notEqual(serve(t, args, []).status, 0, args.join(' '));
  }
  const wrong = serve(t, ['--intake', root, '--approved-baseline', 'a'.repeat(64)], [tool(1, 'quittary_apply_baseline', ask)]);
  assert.match(wrong.replies[0].result.structuredContent?.error ?? wrong.replies[0].result.content[0].text, /not the preauthorized/);
  const approved = ['--intake', root, '--approved-baseline', digest];
  const run = serve(t, approved, [
    rpc(1, 'tools/list', { _meta: META }),
    tool(2, 'quittary_apply_baseline', { ...ask, next: 'Something else' }),
    tool(3, 'quittary_apply_baseline', { ...ask, approved: digest }),
    tool(4, 'quittary_apply_baseline', reverse(ask)),
    tool(5, 'quittary_apply_baseline', ask),
  ]);
  const [list, mismatch, injected, applied, replay] = run.replies;
  assert.equal(list.result.tools.length, 4);
  assert.equal(list.result.tools[3].annotations.readOnlyHint, false);
  assert.equal(mismatch.result.isError, true);
  assert.equal(injected.result.isError, true);
  assert.deepEqual(applied.result.structuredContent, { schema: 'baseline-created/1', project_id: 'print-queue', digest, work_authorized: false });
  assert.equal(replay.result.isError, true);
  assert.deepEqual(readdirSync(join(root, 'state')), ['continuity.json']);

  const resume = cli(['mcp', '--project', root]);
  assert.equal(resume.status, 0, resume.stderr);
  const record = JSON.parse(readFileSync(join(root, 'state', 'continuity.json'), 'utf8'));
  assert.deepEqual([record.history, record.intent_history, record.brief.next_steps], [[], [], ['Add a failing retry test']]);
  const json = spawnSync(process.execPath, [CLI, 'resume', '--json'], { cwd: root, encoding: 'utf8', env: { ...process.env, QTR_ROOT: root } });
  assert.equal(json.status, 0, json.stderr);
  assert.match(JSON.parse(json.stdout).brief, /Intended audience: A small print shop[^]*Add a failing retry test/);
  const read = serve(t, ['--project', root], [tool(1, 'quittary_resume', {})]).replies[0].result.content[0].text;
  assert.match(read, /Current objective: A print-ticket counter\nIntended audience: A small print shop/);
  assert.match(read, /No checkpoints recorded\.[^]*Next action: Add a failing retry test/);
});

test('apply never replaces or bypasses existing, locked, linked, mismatched or changed state', (t) => {
  const refused = (root, prepare) => {
    const { fingerprint } = begin(root);
    const ask = request(fingerprint);
    const { digest } = invoke(openIntake(root), 'quittary_propose_baseline', ask);
    assert.match(digest, /^[a-f0-9]{64}$/);
    prepare(root);
    const before = snapshot(root);
    const result = invoke(openIntake(root, digest), 'quittary_apply_baseline', ask);
    assert.equal(result.isError, true);
    assert.doesNotMatch(result.error, /qtr-assess-|SENTINEL/);
    assert.equal(snapshot(root), before);
    return result.error;
  };
  for (const name of ['continuity.json', 'CONTINUE.md', 'checkpoint-draft.json', 'continuity.json.writelock', 'pending-files.json']) {
    assert.match(refused(project(t), (root) => put(root, `state/${name}`, 'SENTINEL')), /already has saved or pending/);
  }
  assert.match(refused(project(t), (root) => put(root, 'state/registry.json', '{SENTINEL')), /registry cannot be used/);
  assert.match(refused(project(t), (root) => saveRegistry(createRegistry({ projectId: 'other', name: 'o', root }), join(root, 'state', 'registry.json'))), /differs/);
  assert.match(refused(project(t), (root) => saveRegistry(createRegistry({ projectId: 'print-queue', name: 'o', root: tmpdir() }), join(root, 'state', 'registry.json'))), /another folder/);
  assert.match(refused(project(t), (root) => {
    const elsewhere = temp(t);
    symlinkSync(elsewhere, join(root, 'state'), 'junction');
  }), /not a real folder/);
  assert.match(refused(project(t), (root) => put(root, 'WORK-ORDER.md', `${ORDER}Changed.\n`)), /changed/);

  const matching = project(t);
  saveRegistry(createRegistry({ projectId: 'print-queue', name: 'Print queue', root: matching }), join(matching, 'state', 'registry.json'));
  const registry = readFileSync(join(matching, 'state', 'registry.json'), 'utf8');
  const ask = request(begin(matching).fingerprint);
  const { digest } = invoke(openIntake(matching), 'quittary_propose_baseline', ask);
  assert.equal(invoke(openIntake(matching, digest), 'quittary_apply_baseline', ask).isError, false);
  assert.equal(readFileSync(join(matching, 'state', 'registry.json'), 'utf8'), registry);

  const existing = temp(t);
  saveIntent(existing, 'queue', { objective: 'Kept' });
  const record = readFileSync(join(existing, 'state', 'continuity.json'), 'utf8');
  assert.throws(() => createBaseline(existing, { project_id: 'queue', objective: 'o', constraints: '', next: 'n' }));
  assert.throws(() => createBaseline(temp(t), { project_id: 'queue', objective: 'o', constraints: '', next: ' ' }), /next is required/);
  assert.equal(readFileSync(join(existing, 'state', 'continuity.json'), 'utf8'), record);
  assert.deepEqual(readdirSync(join(existing, 'state')).sort(), ['CONTINUE.md', 'continuity.json']);
});
