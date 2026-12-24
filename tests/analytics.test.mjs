import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PassThrough, Readable } from 'node:stream';
import { permission, sendOnce, sendEvent } from '../src/qtr-analytics.mjs';
import { reportEvents, reportingBase } from '../src/qtr-report-events.mjs';
import { scanProjectFiles } from '../src/qtr-files.mjs';
import { checkpoint, saveIntent } from '../src/qtr-continuity.mjs';
import { serveMcp } from '../src/qtr-mcp.mjs';
import { createRegistry, saveRegistry } from '../src/qtr-identity.mjs';
import worker from '../worker.js';

const endpoint = 'https://quittary.app/api/analytics/v1/mcp-resume';
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-wave-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('no permission, withdrawal, expiry and a clock rollback all stay local', async (t) => {
  const home = temp(t);
  const pref = permission(home);
  const forbidden = () => assert.fail('unexpected request');
  await sendOnce(pref, forbidden);
  assert.deepEqual(readdirSync(home), []);
  pref.arm();
  const end = pref.expiry();
  assert.ok(end > Date.now());
  await sendOnce(permission(home, () => end), forbidden);
  await sendOnce(permission(home, () => end - 86400001), forbidden);
  pref.clear();
  await sendOnce(pref, forbidden);
});

test('two processes sharing a permission can make only one attempt, even when offline', async (t) => {
  const home = temp(t);
  const first = permission(home);
  const second = permission(home);
  first.arm();
  let attempts = 0;
  const offline = async () => { attempts++; throw new Error('offline'); };
  const a = sendOnce(first, offline);
  const b = sendOnce(second, offline);
  await assert.rejects(a, /offline/);
  await b;
  await sendOnce(first, offline);
  assert.equal(attempts, 1);
  assert.equal(second.expiry(), null);
});

test('only a successful resume emits a wave, after writing the reply; no context crosses the boundary', async (t) => {
  const root = temp(t);
  const pref = permission(temp(t));
  const posts = [];
  const output = new PassThrough();
  let replies = '';
  output.on('data', chunk => { replies += chunk; });
  const transport = async (url, init) => {
    posts.push({ url, init, replies });
    return worker.fetch(new Request(url, init), {});
  };
  const pending = [];
  const onResume = (...args) => {
    assert.deepEqual(args, []);
    pending.push(sendOnce(pref, transport));
  };
  const run = async (...tools) => {
    const lines = tools.map((name, id) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call',
      params: { name, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientCapabilities': {} } } }) + '\n');
    await serveMcp(root, Readable.from([Buffer.from(lines.join(''))]), output, onResume);
    await Promise.all(pending);
  };
  saveRegistry(createRegistry({ projectId: 'queue', name: 'Queue', root }), join(root, 'state', 'registry.json'));
  pref.arm();
  await run('quittary_resume', 'unknown');
  assert.equal(posts.length, 0);
  saveIntent(root, 'queue', { objective: 'private-sentinel' });
  await run('quittary_decisions', 'quittary_evaluate_project');
  assert.equal(posts.length, 0);
  await run('quittary_resume', 'quittary_resume');
  assert.equal(posts.length, 1);
  const [{url, init, replies: beforePost}] = posts;
  assert.match(beforePost.split('\n').at(-2), /private-sentinel/);
  assert.equal(url, endpoint);
  assert.deepEqual({ ...init, signal: undefined }, {
    method: 'POST', redirect: 'error', credentials: 'omit', signal: undefined,
    headers: { 'User-Agent': 'Quittary-Wave/1', 'X-Quittary-Wave': '1' },
  });
  assert.ok(init.signal instanceof AbortSignal);
  pref.arm();
  checkpoint(root, 'queue', { summary: `Bearer ${'a'.repeat(14)}`, next: 'n' });
  await run('quittary_resume');
  assert.match(replies.split('\n').at(-2), /Withheld/);
  assert.equal(posts.length, 1);
  assert.ok(pref.expiry());
});

test('only empty, marked app POSTs qualify; standard web traffic cannot count', async () => {
  const options = { method: 'POST', headers: { 'X-Quittary-Wave': '1' } };
  const route = (url, init) => worker.fetch(new Request(url, init), {});
  const ok = await route(endpoint, options);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.equal(ok.headers.has('set-cookie'), false);
  for (const bad of [{}, {method:'POST'}, {...options, body:'not allowed'},
    {...options, headers: {...options.headers, cookie:'example=1'}}]) {
    assert.equal((await route(endpoint, bad)).status, 400);
  }
  for (const url of [endpoint + '?x=1', endpoint.replace('.app', '.io'), endpoint.replace('.app', '.dev')]) {
    assert.equal((await route(url, options)).status, 400);
  }
});

test('ongoing is separate, bounded and withdrawable', async (t) => {
  const home = temp(t), p = permission(home), sent = [];
  const post = async (url, init) => {
    sent.push(url);
    assert.equal(init.body, undefined);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    return worker.fetch(new Request(url, init), {});
  };
  p.arm();
  await sendEvent(p, 'checkpoint-saved', post);
  assert.equal(sent.length, 0);
  assert.ok(p.expiry());
  p.enable();
  assert.equal(p.expiry(), null);
  assert.throws(() => p.arm(), /off first/);
  for (const e of reportEvents) {
    await sendEvent(permission(home), e, post);
    assert.equal(p.last(e), 'accepted (204)');
  }
  await sendEvent(p, 'mcp-resume', post);
  await sendEvent(p, 'not-an-event', post);
  assert.deepEqual(sent, [...reportEvents, 'mcp-resume'].map((e) => reportingBase + e));
  await assert.rejects(sendEvent(p, 'mcp-resume', async () => { throw Error('offline'); }));
  assert.equal(p.last('mcp-resume'), 'no confirmation');
  await sendEvent(p, 'mcp-resume', async () => new Response(null, { status: 400 }));
  assert.equal(p.last('mcp-resume'), 'not accepted');
  p.clear();
  assert.equal(p.enabled(), false);
  for (const e of reportEvents) {
    assert.equal(p.last(e), null);
    await sendEvent(p, e, post);
  }
  assert.equal(sent.length, 6);
});

test('a late answer cannot overwrite a newer attempt or return after off', async (t) => {
  const home = temp(t), p = permission(home);
  p.enable();
  const deferred = () => {
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    return { resolve, post: () => promise };
  };
  const answer = (status) => new Response(null, { status });
  const old = deferred();
  const first = sendEvent(p, 'mcp-resume', old.post);
  assert.equal(p.last('mcp-resume'), 'attempted; result unknown');
  await sendEvent(p, 'mcp-resume', async () => answer(204));
  old.resolve(answer(400));
  await first;
  assert.equal(p.last('mcp-resume'), 'accepted (204)');
  const flying = deferred();
  const inFlight = sendEvent(p, 'course-divergence', flying.post);
  p.clear();
  flying.resolve(answer(204));
  await inFlight;
  assert.equal(p.last('course-divergence'), null);
  assert.deepEqual(readdirSync(join(home, '.quittary')), []);
});

test('unknown analytics paths are refused and local settings are never inventoried', async (t) => {
  const marked = { method: 'POST', headers: { 'X-Quittary-Wave': '1' } };
  const route = (url) => worker.fetch(new Request(url, marked), {});
  for (const e of reportEvents) assert.equal((await route(reportingBase + e)).status, 204);
  for (const path of ['unknown', 'mcp-resume/', '']) assert.equal((await route(reportingBase + path)).status, 400);
  assert.equal((await route('https://quittary.app/api/analytics/v2/mcp-resume')).status, 400);
  const root = temp(t);
  const settings = join(root, '.quittary');
  mkdirSync(join(settings, 'usage-ongoing-v1'), { recursive: true });
  writeFileSync(join(settings, 'usage-ongoing-v1', 'inside'), 'x');
  writeFileSync(join(settings, 'usage-last-v1-mcp-resume'), 'A');
  writeFileSync(join(root, 'USAGE-LAST-V1-course-divergence'), 'A');
  writeFileSync(join(root, 'mcp-resume-once-v1'), '');
  writeFileSync(join(settings, 'kept.txt'), 'x');
  assert.deepEqual(Object.keys(scanProjectFiles(root).files), ['.quittary\\kept.txt']);
});

test('only a different next action marks course divergence, once, after the reply', async (t) => {
  const root = temp(t);
  saveRegistry(createRegistry({ projectId: 'queue', name: 'Queue', root }), join(root, 'state', 'registry.json'));
  saveIntent(root, 'queue', { objective: 'Bill the first receipt' });
  checkpoint(root, 'queue', { summary: 'Counted retries', next: 'Add a retry test' });
  const fired = [];
  const output = new PassThrough();
  let replies = '';
  output.on('data', (chunk) => { replies += chunk; });
  const call = async (name, args) => {
    const line = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args,
      _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } } }) + '\n';
    replies = '';
    await serveMcp(root, Readable.from([Buffer.from(line)]), output, () => {},
      (...args_) => fired.push({ args: args_, replies }));
    return JSON.parse(JSON.parse(replies).result.content[0].text);
  };
  const { revision } = await call('quittary_evaluate_project', {});
  assert.equal((await call('quittary_interrupt', { revision, action: 'Add a retry test' })).status, 'no-signal');
  const stale = await call('quittary_interrupt', { revision: '0'.repeat(64), action: 'Add a retry test' });
  assert.deepEqual(stale.reasons, ['stale-evaluation']);
  assert.equal(fired.length, 0);
  const off = await call('quittary_interrupt', { revision, action: 'Rewrite the billing code' });
  assert.ok(off.reasons.includes('different-next-action'));
  assert.equal(fired.length, 1);
  assert.deepEqual(fired[0].args, []);
  assert.match(fired[0].replies, /different-next-action/);
  assert.ok(!fired[0].replies.includes('course-divergence'));
});

test('withdrawal while opening a result prevents a new submission', async (t) => {
  const p = permission(temp(t));
  p.enable();
  const during = { ...p, begin(event) { const finish = p.begin(event); p.clear(); return finish; } };
  await sendEvent(during, 'checkpoint-saved', () => assert.fail('sent after off'));
  assert.equal(p.last('checkpoint-saved'), null);
});
