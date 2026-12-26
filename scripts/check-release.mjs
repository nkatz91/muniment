// Acceptance check for the distribution customers get, not the source CLI.
// Pass an extracted package directory for a local check. --public checks the
// deployed assets on the QA hostname only, plus the latest npm version.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const read = (root, path) => readFileSync(join(root, path), 'utf8');
const release = JSON.parse(read(repo, 'package.json'));
const assets = join(repo, 'site');
const origin = 'https://quittary.com';
const qaOrigin = 'https://quittary.io';
const productPath = '/travelers';
const installerPaths = ['/quittary-setup.bat', '/quittary-setup.sh'];
const share = '/handoff.png';
const routes = [productPath, '/', '/about', '/accessibility', '/howto', '/contact', '/contact.js', '/mcp', '/terms', '/privacy', '/refund',
  '/recover', '/success', '/pickup', '/verify', '/site.css', '/checkout.js', '/order.js',
  '/catalog.js', '/demo.js', '/pickup.js', '/verify.js', '/favicon.svg', '/sitemap.xml', ...installerPaths];
const artifact = process.argv[2];
const normalize = (s) => s.replaceAll('\r\n', '\n');

function assetName(route) {
  if (route === '/' || route === productPath) return 'index.html';
  return route.slice(1) + (route.includes('.') ? '' : '.html');
}

async function checkRoute(base, route) {
  const url = base + route;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Quittary-Release-Check/1.0' },
    redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  assert.equal(res.status, 200, `GET ${url}`);
  if (installerPaths.includes(route)) {
    assert.match(res.headers.get('content-disposition') || '', /^attachment\b/i, url);
    assert.doesNotMatch(res.headers.get('content-type') || '', /html/i, url);
  }
  if (route === share) {
    assert.match(res.headers.get('content-type') || '', /^image\/png\b/i, url);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), readFileSync(join(assets, assetName(route))), url);
    console.log(`OK ${url}`);
    return;
  }
  const body = await res.text();
  assert.ok(normalize(body) === normalize(read(assets, assetName(route))), `${url} differs from the release asset`);
  console.log(`OK ${url}`);
}

async function verifyPublic() {
  const checks = [...routes, share].map((route) => () => checkRoute(qaOrigin, route));
  const failures = [];
  try {
    const latest = await fetch('https://registry.npmjs.org/quittary/latest', {
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(latest.status, 200, 'npm metadata unavailable');
    assert.equal((await latest.json()).version, release.version, 'npm latest differs from the advertised release');
  } catch (error) { failures.push(error.message); }
  for (const check of checks) {
    try { await check(); } catch (error) { failures.push(error.message); }
  }
  if (failures.length) throw new Error(failures.join('\n'));
}

function verifyPackage(dir) {
  const pkg = JSON.parse(read(dir, 'package.json'));
  assert.equal(pkg.name, release.name);
  assert.equal(pkg.version, release.version);
  assert.equal(pkg.bin.qtr.replace(/^\.\//, ''), 'qtr.mjs');
  for (const file of readdirSync(dir, { recursive: true })) {
    assert.ok(!/(^|[\\/])(?:\.env[^\\/]*|\.wrangler|state|exports|provenance|metrics|transfer|.*\.(?:pem|key|qtb\.json|qtbck))$/i.test(file),
      `Private or runtime data in package: ${file}`);
  }
  for (const file of ['qtr.mjs', 'LICENSE', 'dist/LICENSE', 'scripts/init-state.mjs',
    'scripts/cold-start.mjs', 'scripts/demo-loop.mjs', 'docs/continuity.md', 'docs/mcp.md', 'docs/agent-hooks.md',
    'docs/traveler-format.md', 'docs/first-days.md', ...['src', 'dist'].flatMap((folder) =>
      readdirSync(join(repo, folder)).filter((name) => name.endsWith('.mjs')).map((name) => `${folder}/${name}`))]) {
    assert.ok(normalize(read(dir, file)) === normalize(read(repo, file)), `Stale package file: ${file}`);
  }
  const sandbox = mkdtempSync(join(tmpdir(), 'quittary-release-'));
  try {
    const run = (file, args, cwd) => execFileSync(process.execPath, [join(dir, file), ...args], {
      cwd, env: { ...process.env, QTR_ROOT: cwd, DO_NOT_TRACK: '1' }, encoding: 'utf8', timeout: 60000,
    });
    const result = JSON.parse(run('scripts/cold-start.mjs', ['prepare', sandbox], sandbox));
    assert.equal(result.local_rehearsal, 'WORKABLE');
    const restored = join(result.base, 'local-rehearsal');
    const before = JSON.parse(run('qtr.mjs', ['resume', '--json'], restored));
    assert.equal(before.memory.history.at(-1).id, 3);
    const catalog = JSON.parse(run('qtr.mjs', ['mcp', '--list-tools'], restored));
    assert.equal(catalog.name, 'quittary');
    assert.equal(catalog.project, null);
    assert.deepEqual(catalog.tools.map(t => t.name), ['quittary_resume', 'quittary_decisions', 'quittary_evaluate_project', 'quittary_interrupt']);
    const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
    const input = [{ id: 1, method: 'tools/list', params: { _meta: meta } },
      { id: 2, method: 'tools/call', params: { _meta: meta, name: 'quittary_resume' } }]
      .map(m => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\n';
    const [listing, denied] = execFileSync(process.execPath, [join(dir, 'qtr.mjs'), 'mcp'], {
      cwd: restored, env: { ...process.env, QTR_ROOT: restored, DO_NOT_TRACK: '1' }, input, encoding: 'utf8', timeout: 15000,
    }).trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(listing.result.tools, catalog.tools);
    assert.equal(denied.result.isError, true);
    assert.equal(denied.result.content[0].text, catalog.instructions);
    console.log('OK packed MCP: project-free inspection and refusal in an initialized project');
    const mcp = (mode, folder, calls) => {
      const input = calls.map(([name, args = {}], i) => JSON.stringify({ jsonrpc: '2.0', id: i + 1,
        method: 'tools/call', params: { name, arguments: args, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } } })).join('\n') + '\n';
      const lines = execFileSync(process.execPath, [join(dir, 'qtr.mjs'), 'mcp', mode, folder], { cwd: sandbox, env: { ...process.env, DO_NOT_TRACK: '1' }, input, encoding: 'utf8', timeout: 15000 }).trim().split('\n');
      assert.equal(lines.length, calls.length);
      return lines.map((line, i) => {
        const reply = JSON.parse(line);
        assert.equal(reply.id, i + 1);
        assert.equal(reply.result.isError, false);
        return reply.result.content[0].text;
      });
    };
    const [resume, decisions, evaluation] = mcp('--project', restored, [['quittary_resume'], ['quittary_decisions'], ['quittary_evaluate_project']]);
    assert.match(resume, /Checkpoint #3/);
    assert.match(decisions, /first arrival only/);
    const { revision, recorded } = JSON.parse(evaluation);
    const [same, changed] = mcp('--project', restored, [['quittary_interrupt', { revision, action: recorded.next_action }], ['quittary_interrupt', { revision, action: 'Different plan' }]]).map(line => JSON.parse(line));
    assert.equal(same.status, 'no-signal');
    assert.equal(changed.status, 'pause');
    assert.equal(changed.authorized, false);
    const [packet] = mcp('--intake', dir, [['quittary_begin_intake']]);
    assert.ok(JSON.parse(packet).sources.some(s => s.name === 'README.md'));
    console.log('OK packed MCP: resume, decisions, evaluation, interruption and intake');
    run('qtr.mjs', ['checkpoint', '--summary', 'Restored on a clean install', '--next', 'Reproduce retry'], restored);
    const after = JSON.parse(run('qtr.mjs', ['resume', '--json'], restored));
    assert.deepEqual(after.memory.history.slice(0, 3), before.memory.history);
    assert.equal(after.memory.history.at(-1).next, 'Reproduce retry');
    const demoCaller = join(sandbox, 'empty-caller');
    mkdirSync(demoCaller, { recursive: true });
    const demoOut = run('qtr.mjs', ['demo'], demoCaller);
    assert.match(demoOut, /\bstatus:\s*verified\b/);
    assert.match(demoOut, /next:.*present for authority acceptance/i);
    assert.doesNotMatch(demoOut, /\bstatus:\s*accepted\b/i);
    assert.deepEqual(readdirSync(demoCaller), [], 'qtr demo must not write any state into caller project');
    console.log('OK packed CLI demo: disposable verified run with no caller state written');
    console.log(`OK ${pkg.name}@${pkg.version}: receive, probe, resume, append, reopen`);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}

if (!artifact) throw new Error('Pass an extracted package folder, or --public after publication.');
const home = read(assets, 'index.html');
assert.ok(home.includes(`rel="canonical" href="${origin}${productPath}"`), 'Wrong canonical product URL');
assert.ok(home.includes(`property="og:image" content="${origin}${share}"`), 'Missing share image');
const card = readFileSync(join(assets, assetName(share)));
assert.equal(card.subarray(0,8).toString('hex'), '89504e470d0a1a0a');
assert.equal(card.readUInt32BE(16), 1200);
assert.equal(card.readUInt32BE(20), 630);
assert.ok(read(assets, 'sitemap.xml').includes(`<loc>${origin}${productPath}</loc>`), 'Missing product sitemap entry');
for (const route of routes) assert.ok(read(assets, assetName(route)).trim(), `Empty asset: ${route}`);
for (const action of ['init', 'serve --open']) {
  assert.ok(home.includes(`npx quittary@${release.version} ${action}`), `Missing setup command: ${action}`);
}
assert.ok(!home.includes('quittary-setup.bat'), 'Do not promote the unsigned Windows batch download');
assert.ok(home.includes('href="/quittary-setup.sh"'), 'Missing optional shell installer');
for (const route of installerPaths) {
  assert.ok(read(assets, route.slice(1)).includes(`quittary@${release.version}`), `${route} does not pin this version`);
}
if (artifact === '--public') await verifyPublic();
else verifyPackage(resolve(artifact));
