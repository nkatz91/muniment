// Read-only MCP server: protocol, selected fields, and failing closed.
// Synthetic temp projects only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync, symlinkSync, unlinkSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRegistry, saveRegistry } from '../src/qtr-identity.mjs';
import { saveIntent, checkpoint } from '../src/qtr-continuity.mjs';
import { serveMcp } from '../src/qtr-mcp.mjs';

const CLI = join(dirname(dirname(fileURLToPath(import.meta.url))), 'qtr.mjs');
const MODERN = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientCapabilities': {} };

function temp(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'qtr-mcp-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function project(t, id = 'queue') {
  const root = temp(t);
  saveRegistry(createRegistry({ projectId: id, name: 'Queue', root }), join(root, 'state', 'registry.json'));
  return root;
}
const rpc = (id, method, params) => ({ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), method, ...(params ? { params } : {}) });
const call = (id, name, extra = {}) => rpc(id, 'tools/call', { name, ...extra });
const hello = [
  rpc(1, 'initialize', { protocolVersion: '2099-01-01', capabilities: {}, clientInfo: { name: 't', version: '1' } }),
  rpc(undefined, 'notifications/initialized'),
];

function serve(t, root, lines, args = ['--project', root], elsewhere = temp(t)) {
  const input = lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n';
  const run = spawnSync(process.execPath, [CLI, 'mcp', ...args], {
    input, encoding: 'utf8', cwd: elsewhere, env: { ...process.env, QTR_ROOT: elsewhere }, timeout: 10000,
  });
  return { ...run, replies: run.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}
const text = (reply) => reply.result.content[0].text;
const snapshot = (root) => readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile()).map((e) => `${e.name}:${readFileSync(join(e.parentPath, e.name)).toString('base64')}`).sort().join('\n');

test('base zero lists the same schema without inheriting a project or selecting one on a later call', (t) => {
  const root = project(t, 'private-one');
  saveIntent(root, 'private-one', { objective: 'SENTINEL-ONE' });
  const other = project(t, 'private-two');
  saveIntent(other, 'private-two', { objective: 'SENTINEL-TWO' });
  const before = [snapshot(root), snapshot(other)];
  const names = ['quittary_resume', 'quittary_decisions', 'quittary_evaluate_project', 'quittary_interrupt'];
  const tools = names.map((name, i) => call(10 + i, name, { arguments: i === 3 ? { revision: '0'.repeat(64), action: 'SENTINEL-ACTION' } : {} }));
  const run = serve(t, root, [...hello, rpc(2, 'tools/list'), ...tools,
    rpc(3, 'server/discover', { _meta: META }), rpc(4, 'tools/list', { _meta: META }),
    call(5, 'quittary_resume', { arguments: { path: other } }),
    call(6, 'quittary_resume', { _meta: { ...META, project_id: 'private-two', roots: [{ uri: other }] } }),
    call(7, 'quittary_begin_intake'), rpc(8, 'tools/list')], [], root);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, '');
  const [init, list, ...rest] = run.replies;
  const [resume, decisions, evaluation, interrupt, discovery, modern, badPath, hint, intake, again] = rest;
  assert.equal(init.result.serverInfo.name, 'quittary');
  assert.match(init.result.instructions, /No project connected/);
  assert.equal(discovery.result.instructions, init.result.instructions);
  assert.deepEqual(list.result.tools.map((x) => x.name), names);
  assert.deepEqual(list.result.tools, modern.result.tools);
  assert.deepEqual(list.result, again.result);
  for (const r of [resume, decisions, evaluation, interrupt, hint]) {
    assert.equal(r.result.isError, true);
    assert.equal(text(r), init.result.instructions);
  }
  assert.equal(badPath.error.code, -32602);
  assert.equal(intake.error.code, -32602);
  assert.doesNotMatch(run.stdout, /private-one|private-two|SENTINEL|qtr-mcp-/);
  assert.deepEqual([snapshot(root), snapshot(other)], before);
});

test('startup, inspection and refused calls never touch project state or use the network', (t) => {
  const root = project(t, 'private-one');
  const other = project(t, 'private-two');
  saveIntent(root, 'private-one', { objective: 'SENTINEL-ONE' });
  saveIntent(other, 'private-two', { objective: 'SENTINEL-TWO' });
  const preload = `import fs from 'node:fs';import {syncBuiltinESMExports} from 'node:module';
    const deny=()=>{process.stderr.write('unexpected access');process.exit(82)};
    for(const k of ['existsSync','lstatSync','statSync','readFileSync','readdirSync','openSync','realpathSync']) {
      const original=fs[k]; fs[k]=Object.assign(function(file,...rest){
        if (String(file).replaceAll(String.fromCharCode(92),'/').split('/').includes('state')) deny();
        return original.call(fs,file,...rest);
      },original);
    }
    syncBuiltinESMExports();globalThis.fetch=deny;`;
  const exec = (args, input = '') => {
    const r = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(preload), CLI, 'mcp', ...args], {
      cwd: root, env: { ...process.env, QTR_ROOT: other, HOME: other, USERPROFILE: other }, encoding: 'utf8', input, timeout: 10000,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, '');
    assert.doesNotMatch(r.stdout, /private-one|private-two|SENTINEL/);
    return r.stdout;
  };
  const catalog = JSON.parse(exec(['--list-tools']));
  assert.equal(catalog.project, null);
  assert.equal(catalog.name, 'quittary');
  const messages = [...hello, rpc(2, 'tools/list'), call(3, 'quittary_resume')].map((m) => JSON.stringify(m)).join('\n') + '\n';
  const [, list, refusal] = exec([], messages).trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(catalog.tools, list.result.tools);
  assert.equal(refusal.result.isError, true);
});

test('handshake clients get the read-only tools with selected fields only, and nothing is written', (t) => {
  const root = project(t);
  saveIntent(root, 'queue', { objective: 'Bill the first receipt', constraints: 'No paid APIs' });
  saveIntent(root, 'queue', { objective: 'Also report retries', constraints: 'No paid APIs' });
  checkpoint(root, 'queue', { summary: 'Used ticket ID', next: 'Check printers', decision: 'OLD-DECISION', reason: 'r1', failed: 'ID alone lost a job' });
  checkpoint(root, 'queue', {
    summary: 'IDs repeat', next: 'Add retry test', decision: 'Use printer and ID', reason: 'IDs repeat across printers',
    supersedes: 1, blocker: 'Need a printer log', evidence: 'SENTINEL-EVIDENCE', files: 'SENTINEL-FILES',
  });
  checkpoint(root, 'queue', { summary: 'Wrote the test', next: 'Review the receipt' });
  writeFileSync(join(root, 'state', 'tree.json'), '{"x":"SENTINEL-TREE"}');
  writeFileSync(join(root, 'state', 'checkpoint-draft.json'), '{"summary":"SENTINEL-DRAFT"}');
  writeFileSync(join(root, 'state', 'CONTINUE.md'), 'SENTINEL-BRIEF\n');
  const other = project(t, 'other');
  saveIntent(other, 'other', { objective: 'SENTINEL-OTHER' });
  const before = snapshot(root);

  const run = serve(t, root, [
    rpc(5, 'tools/list'), ...hello, rpc(0, 'ping'), rpc(2, 'tools/list'),
    call(3, 'quittary_resume', { arguments: {} }), call(4, 'quittary_decisions'),
  ], undefined, other);
  assert.equal(run.status, 0, run.stderr);
  const [early, init, ping, list, resume, decisions] = run.replies;
  assert.equal(run.replies.length, 6, 'the notification gets no reply');
  assert.equal(early.error.code, -32002);
  assert.equal(init.result.protocolVersion, '2025-11-25');
  assert.equal(init.result.serverInfo.name, 'quittary');
  assert.deepEqual([ping.id, ping.result], [0, {}]);
  assert.deepEqual(list.result.tools.map((x) => x.name),
    ['quittary_resume', 'quittary_decisions', 'quittary_evaluate_project', 'quittary_interrupt']);
  for (const tool of list.result.tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.inputSchema.additionalProperties, false);
  }
  for (const tool of list.result.tools.slice(0, 3)) assert.deepEqual(tool.inputSchema.properties, {});
  assert.deepEqual(list.result.tools[3].inputSchema.required, ['revision', 'action']);
  assert.equal(resume.result.isError, false);
  for (const want of [/Project: queue/, /Original objective: Bill the first receipt/, /Current objective: Also report retries/,
    /Checkpoint #3 [^\n]*Wrote the test/, /Blocker: Need a printer log/, /Next action: Review the receipt/]) assert.match(text(resume), want);
  assert.match(text(decisions), /Use printer and ID \| Why: IDs repeat across printers/);
  assert.match(text(decisions), /#1: ID alone lost a job/);
  assert.doesNotMatch(text(decisions), /OLD-DECISION/);
  assert.doesNotMatch(run.stdout, /SENTINEL/);
  assert.equal(snapshot(root), before);
});

test('modern requests carry their protocol metadata and need no handshake', (t) => {
  const root = project(t);
  saveIntent(root, 'queue', { objective: 'Modern goal' });
  const { replies } = serve(t, root, [
    rpc('a', 'server/discover', { _meta: META }),
    call('b', 'quittary_resume', { _meta: META }),
    rpc('c', 'tools/list', { _meta: { ...META, 'io.modelcontextprotocol/protocolVersion': '1999-01-01' } }),
    rpc('d', 'tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN } }),
    rpc('e', 'tools/list'),
    rpc('f', 'tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': 'x'.repeat(100) } }),
  ]);
  const [discover, resume, unknown, bare, plain, long] = replies;
  assert.deepEqual(discover.result.supportedVersions, [MODERN]);
  assert.equal(discover.result.resultType, 'complete');
  assert.equal(resume.result.resultType, 'complete');
  assert.match(text(resume), /Modern goal/);
  assert.deepEqual([unknown.error.code, unknown.error.data.requested], [-32022, '1999-01-01']);
  assert.equal(bare.error.code, -32602);
  assert.equal(plain.error.code, -32002);
  assert.equal(long.error.code, -32602);
});

test('bad input is refused and the next request still works', (t) => {
  const root = project(t);
  saveIntent(root, 'queue', { objective: 'Still here' });
  const { replies, stdout } = serve(t, root, [
    ...hello,
    'not json SENTINEL-INPUT',
    `{"jsonrpc":"2.0","id":2,"method":"ping","pad":"${'x'.repeat(300 * 1024)}"}`,
    '{"jsonrpc":"2.0","id":null,"method":"ping"}',
    '{"jsonrpc":"2.0","id":1.5,"method":"ping"}',
    '[]',
    rpc(3, 'resources/read', { uri: 'SENTINEL-URI' }),
    call(4, 'quittary_write'),
    call(5, 'quittary_resume', { arguments: { path: 'SENTINEL-PATH' } }),
    `${JSON.stringify(call(6, 'quittary_resume'))}\r`,
  ]);
  assert.deepEqual(replies.slice(1, -1).map((r) => [r.id, r.error.code]),
    [[null, -32700], [null, -32600], [null, -32600], [null, -32600], [null, -32600], [3, -32601], [4, -32602], [5, -32602]]);
  assert.match(text(replies.at(-1)), /Still here/);
  assert.doesNotMatch(stdout, /SENTINEL/);
});

test('a wrong, malformed or linked project fails closed without leaking; a folder without a registry works', (t) => {
  const bad = (root, args) => {
    const run = serve(t, root, [...hello], args);
    assert.notEqual(run.status, 0);
    assert.equal(run.stdout, '');
    assert.doesNotMatch(run.stderr, /SENTINEL/);
    return run;
  };
  const good = project(t);
  bad(good, ['--project']);
  bad(good, ['--list-tools', '--project', good]);
  bad(good, ['--list-tools', '--intake', good]);
  bad(good, ['--list-tools', 'SENTINEL']);
  bad(good, ['--project', 'relative/SENTINEL']);
  bad(good, ['--project', join(good, 'SENTINEL-missing')]);
  bad(good, ['--project', good, '--extra']);
  assert.ok(!bad(temp(t)).stderr.includes(tmpdir()));

  const mismatch = project(t);
  saveIntent(mismatch, 'queue', { objective: 'SENTINEL' });
  const memory = join(mismatch, 'state', 'continuity.json');
  writeFileSync(memory, readFileSync(memory, 'utf8').replace('"queue"', '"another"'));
  bad(mismatch);
  writeFileSync(memory, '{"objective":"SENTINEL", broken');
  bad(mismatch);

  const moved = project(t);
  const copy = temp(t);
  mkdirSync(join(copy, 'state'));
  writeFileSync(join(copy, 'state', 'registry.json'), readFileSync(join(moved, 'state', 'registry.json')));
  bad(copy);

  const linked = temp(t);
  symlinkSync(join(good, 'state'), join(linked, 'state'), 'junction');
  bad(linked);

  const enrolled = temp(t);
  saveIntent(enrolled, 'enrolled', { objective: 'No registry here' });
  const run = serve(t, enrolled, [...hello, call(2, 'quittary_resume')]);
  assert.equal(run.status, 0, run.stderr);
  assert.match(text(run.replies[1]), /Project: enrolled[^]*No registry here/);

  const physical = temp(t);
  const alias = join(temp(t), 'project-alias');
  symlinkSync(physical, alias, 'junction');
  saveRegistry(createRegistry({ projectId: 'alias', name: 'Alias', root: alias }), join(alias, 'state', 'registry.json'));
  saveIntent(alias, 'alias', { objective: 'Via alias' });
  const linkedProject = serve(t, alias, [...hello, call(2, 'quittary_resume')]);
  assert.equal(linkedProject.status, 0, linkedProject.stderr);
  assert.match(text(linkedProject.replies[1]), /Via alias/);
  assert.match(text(serve(t, alias, [...hello, call(2, 'quittary_decisions')]).replies[1]), /Active decisions: none recorded\./);
});

test('missing memory, pending restores and secrets are reported, not guessed or echoed', (t) => {
  const empty = project(t);
  const none = serve(t, empty, [...hello, call(2, 'quittary_resume')]).replies[1];
  assert.equal(none.result.isError, true);
  assert.match(text(none), /No saved context yet/);

  const pending = project(t);
  saveIntent(pending, 'queue', { objective: 'Restored' });
  writeFileSync(join(pending, 'state', 'pending-files.json'), '{}');
  assert.match(text(serve(t, pending, [...hello, call(2, 'quittary_resume')]).replies[1]), /qtr probe/);

  const leaky = project(t);
  checkpoint(leaky, 'queue', { summary: `Bearer ${'a'.repeat(14)}`, next: 'n' });
  const run = serve(t, leaky, [...hello, call(2, 'quittary_resume')]);
  assert.equal(run.replies[1].result.isError, true);
  assert.match(text(run.replies[1]), /Withheld/);
  assert.ok(!run.stdout.includes('a'.repeat(14)));
});

const evaluate = call(2, 'quittary_evaluate_project', { _meta: META });
const check = (args, id = 3) => call(id, 'quittary_interrupt', { arguments: args, _meta: META });
const run = (t, root, ...calls) => serve(t, root, calls);
const body = (reply) => JSON.parse(text(reply));
const evaluated = (t, root) => body(run(t, root, evaluate).replies[0]);
const signal = (t, root, args) => body(run(t, root, check(args)).replies[0]);

test('a historical constraint conflict flags aligned work without disclosing hidden checkpoint text', (t) => {
  const root = project(t);
  const action = 'Sort inventory by date';
  saveIntent(root, 'queue', { objective: 'Track inventory', constraints: 'Local-only; no billing' });
  checkpoint(root, 'queue', { summary: 'Uploaded inventory to cloud storage SENTINEL-PRIVATE', next: 'Add headings' });
  checkpoint(root, 'queue', { summary: 'Added headings', next: action });
  const before = snapshot(root);
  const value = evaluated(t, root);
  const advice = signal(t, root, { revision: value.revision, action });
  assert.equal(value.status, 'needs-review');
  assert.deepEqual(value.issues, ['suspected-objective-drift']);
  assert.deepEqual(advice.reasons, value.issues);
  assert.deepEqual([advice.status, advice.scope, advice.advisory, advice.authorized], ['pause', 'project-context', true, false]);
  assert.deepEqual(advice.drift, [{ rule: 'local-only-cloud-sync', checkpoint: 1 }]);
  assert.deepEqual(advice.drift, value.recorded.drift);
  assert.doesNotMatch(JSON.stringify([value, advice]), /SENTINEL-PRIVATE/);
  assert.equal(snapshot(root), before);

  // Keep the visible latest checkpoint identical. Only the historical signal changes.
  const path = join(root, 'state', 'continuity.json');
  const memory = JSON.parse(readFileSync(path, 'utf8'));
  memory.history[0].summary = 'Documented why we do not upload to cloud storage';
  writeFileSync(path, JSON.stringify(memory));
  const clean = evaluated(t, root);
  assert.notEqual(clean.revision, value.revision);
  assert.equal(clean.recorded.drift, undefined);
  assert.deepEqual(signal(t, root, { revision: value.revision, action }).reasons, ['stale-evaluation']);
  assert.equal(signal(t, root, { revision: clean.revision, action }).status, 'no-signal');
});

test('evaluation reports saved direction, and interrupt compares an action with it', (t) => {
  const root = project(t);
  saveIntent(root, 'queue', { objective: 'Bill the first receipt', constraints: 'No paid APIs' });
  saveIntent(root, 'queue', { objective: 'Also report retries', constraints: 'No paid APIs' });
  for (let i = 1; i <= 7; i++) {
    checkpoint(root, 'queue', { summary: `Step ${i}`, next: 'Add retry test', decision: `Decision ${i}`, failed: `Failure ${i}`, evidence: 'SENTINEL-EVIDENCE', files: 'SENTINEL-FILES' });
  }
  checkpoint(root, 'queue', { summary: 'Replaced one', next: 'Add retry test', decision: 'Decision 8', supersedes: 7, reason: 'r8' });
  const before = snapshot(root);
  const first = run(t, root, evaluate);
  const value = body(first.replies[0]);
  assert.deepEqual([value.schema, value.status, value.issues, value.advisory, value.authorized, value.direction_changed],
    ['project-evaluation/1', 'recorded-plan', [], true, false, true]);
  assert.match(value.revision, /^[a-f0-9]{64}$/);
  assert.equal(value.recorded.original.objective, 'Bill the first receipt');
  assert.equal(value.recorded.objective, 'Also report retries');
  assert.equal(value.recorded.checkpoint.id, 8);
  assert.deepEqual(value.recorded.decisions.map((d) => d.checkpoint), [8, 6, 5, 4, 3]);
  assert.deepEqual(value.recorded.failures.map((f) => f.checkpoint), [7, 6, 5, 4, 3]);
  assert.deepEqual(value.recorded.omitted, { decisions: 2, failures: 2 });
  assert.doesNotMatch(first.stdout, /SENTINEL/);
  assert.ok(!first.stdout.includes(root) && !first.stdout.includes(root.replaceAll('\\', '\\\\')));

  const same = run(t, root, check({ revision: value.revision, action: '  Add retry test  ' }));
  assert.deepEqual([body(same.replies[0]).status, body(same.replies[0]).scope, body(same.replies[0]).reasons, body(same.replies[0]).authorized],
    ['no-signal', 'proposed-action', [], false]);
  const other = signal(t, root, { revision: value.revision, action: 'SENTINEL-ACTION rewrite it' });
  assert.deepEqual([other.status, other.scope, other.reasons], ['pause', 'proposed-action', ['different-next-action']]);
  assert.doesNotMatch(JSON.stringify(other), /SENTINEL|Add retry test|[a-f0-9]{64}/);
  const again = signal(t, root, { revision: value.revision, action: 'Failure 6', concern: 'repeat-failure' });
  assert.deepEqual(again.reasons, ['different-next-action', 'matches-recorded-failure', 'caller-reported-concern']);
  assert.deepEqual([again.failure_checkpoint, again.caller_concern], [6, 'repeat-failure']);
  assert.equal(snapshot(root), before);

  checkpoint(root, 'queue', { summary: 'Moved on', next: 'Add retry test' });
  const stale = signal(t, root, { revision: value.revision, action: 'Add retry test' });
  assert.deepEqual([stale.status, stale.scope, stale.reasons], ['pause', 'project-context', ['stale-evaluation']]);
  const fresh = evaluated(t, root).revision;
  saveIntent(root, 'queue', { objective: 'Also report retries', constraints: 'No network' });
  assert.deepEqual(signal(t, root, { revision: fresh, action: 'Add retry test' }).reasons, ['stale-evaluation']);
});

test('gaps, blockers and unchecked restores pause, and bad input is refused without echo', (t) => {
  const bare = project(t);
  checkpoint(bare, 'queue', { summary: 's', next: 'Look', blocker: 'No logs yet' });
  const value = evaluated(t, bare);
  assert.deepEqual([value.status, value.issues], ['needs-review', ['missing-objective', 'recorded-blocker']]);
  assert.equal(signal(t, bare, { revision: value.revision, action: 'Look' }).scope, 'project-context');
  const idle = project(t);
  saveIntent(idle, 'queue', { objective: 'Only a goal' });
  assert.deepEqual(evaluated(t, idle).issues, ['missing-next-action']);
  writeFileSync(join(idle, 'state', 'pending-files.json'), '{}');
  const restored = evaluated(t, idle);
  assert.deepEqual(restored.issues, ['restore-needs-probe', 'missing-next-action']);
  assert.equal(signal(t, idle, { revision: restored.revision, action: 'x' }).scope, 'project-context');

  const revision = value.revision;
  const secret = `Bearer ${'a'.repeat(14)}`;
  const bad = [
    {}, { revision }, { action: 'Look' }, { revision: 'SENTINEL', action: 'Look' }, { revision, action: '  ' },
    { revision, action: 7 }, { revision, action: 'x '.repeat(2001) }, { revision, action: 'SENTINEL\u202E' },
    { revision, action: secret }, { revision, action: 'Look', concern: 'SENTINEL' }, { revision, action: 'Look', approve: 'SENTINEL' },
  ];
  const session = run(t, bare, ...bad.map((args, i) => check(args, i + 1)), check({ revision, action: 'Look' }, 99));
  for (const reply of session.replies.slice(0, -1)) {
    assert.equal(reply.result.isError, true);
    assert.match(text(reply), /^Invalid or sensitive interrupt input/);
  }
  assert.equal(body(session.replies.at(-1)).status, 'pause');
  assert.doesNotMatch(session.stdout, /SENTINEL|a{14}/);

  const none = project(t);
  assert.match(text(run(t, none, check({ revision, action: 'Look' })).replies[0]), /No saved context yet/);
  const leaky = project(t);
  checkpoint(leaky, 'queue', { summary: 'ok', next: 'n', reason: secret, decision: 'd' });
  const refused = run(t, leaky, evaluate, check({ revision, action: 'n' }));
  for (const reply of refused.replies) assert.match(text(reply), /^Withheld/);
  assert.doesNotMatch(refused.stdout, /a{14}/);
});

test('a link retargeted during a session is not followed', async (t) => {
  const first = temp(t);
  const second = temp(t);
  saveIntent(first, 'queue', { objective: 'First folder' });
  saveIntent(second, 'queue', { objective: 'SECOND-FOLDER' });
  const alias = join(temp(t), 'project-alias');
  symlinkSync(first, alias, 'junction');
  const output = new PassThrough();
  const chunks = [];
  output.on('data', (d) => chunks.push(d));
  const ask = (id) => Buffer.from(`${JSON.stringify(call(id, 'quittary_resume', { _meta: META }))}\n`);
  async function* requests() {
    yield ask(1);
    unlinkSync(alias);
    symlinkSync(second, alias, 'junction');
    yield ask(2);
  }
  await serveMcp(alias, requests(), output);
  const replies = Buffer.concat(chunks).toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.match(text(replies[0]), /First folder/);
  assert.equal(replies[1].result.isError, true);
  assert.doesNotMatch(text(replies[1]), /SECOND-FOLDER/);
});

test('each call re-reads: an identity swap fails closed and a new checkpoint appears', async (t) => {
  const root = project(t);
  saveIntent(root, 'queue', { objective: 'Live' });
  const output = new PassThrough();
  const chunks = [];
  output.on('data', (d) => chunks.push(d));
  const registry = join(root, 'state', 'registry.json');
  const original = readFileSync(registry, 'utf8');
  const ask = (id) => {
    const line = Buffer.from(`${JSON.stringify(call(id, 'quittary_resume', { _meta: META }))}\n`);
    return [line.subarray(0, 7), line.subarray(7)];
  };
  async function* requests() {
    yield* ask(1);
    writeFileSync(registry, original.replace('"project_id": "queue"', '"project_id": "other"'));
    yield* ask(2);
    writeFileSync(registry, original);
    checkpoint(root, 'queue', { summary: 'Fresh', next: 'Ship it' });
    yield* ask(3);
  }
  await serveMcp(root, requests(), output);
  await assert.rejects(serveMcp('relative/folder', requests(), output), /Cannot read this project/);
  const replies = Buffer.concat(chunks).toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.match(text(replies[0]), /Live/);
  assert.equal(replies[1].result.isError, true);
  assert.match(text(replies[1]), /^Cannot read this project/);
  assert.match(text(replies[2]), /Next action: Ship it/);
});
