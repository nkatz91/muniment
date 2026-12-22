import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { inspectCandidate, discover } from '../src/giant-discover.mjs';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'igdisc-'));
  // a real project: manifest + src + docs
  const p1 = join(root, 'my-app');
  mkdirSync(join(p1, 'src'), { recursive: true });
  mkdirSync(join(p1, 'docs'));
  writeFileSync(join(p1, 'package.json'), '{}');
  writeFileSync(join(p1, 'src', 'a.mjs'), 'x');
  writeFileSync(join(p1, 'src', 'b.mjs'), 'x');
  writeFileSync(join(p1, 'src', 'c.mjs'), 'x');
  // a git repo with code
  const p2 = join(root, 'repo-two');
  mkdirSync(join(p2, '.git'), { recursive: true });
  mkdirSync(join(p2, 'src'));
  writeFileSync(join(p2, 'src', 'x.py'), 'x');
  // a junk dir - not a project
  mkdirSync(join(root, 'Downloads'));
  writeFileSync(join(root, 'Downloads', 'x.zip'), 'z');
  // managed project: state/registry.json
  const p3 = join(root, 'managed-proj');
  mkdirSync(join(p3, 'state'), { recursive: true });
  writeFileSync(join(p3, 'state', 'registry.json'), '{}');
  return root;
}

test('inspectCandidate scores manifest+src as high', () => {
  const root = fixture();
  try {
    const c = inspectCandidate(join(root, 'my-app'));
    assert.equal(c.confidence, 'high');
    assert.ok(c.signals.includes('manifest: package.json'));
    assert.ok(c.signals.includes('source dir'));
    assert.equal(c.suggested_id, 'my-app');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('inspectCandidate flags managed projects', () => {
  const root = fixture();
  try {
    const c = inspectCandidate(join(root, 'managed-proj'));
    assert.equal(c.confidence, 'managed');
    assert.ok(c.signals.includes('iron giant registry'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('discover finds candidates and skips non-projects', () => {
  const root = fixture();
  try {
    const r = discover(root);
    const ids = r.candidates.map((c) => c.suggested_id);
    assert.ok(ids.includes('my-app'));
    assert.ok(ids.includes('repo-two'));
    assert.ok(ids.includes('managed-proj'));
    assert.ok(!r.candidates.some((c) => c.dir.endsWith('Downloads')));
    // managed sorts first
    assert.equal(r.candidates[0].confidence, 'managed');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('discover fails closed on missing path', () => {
  const r = discover(join(tmpdir(), 'definitely-not-here-xyz'));
  assert.equal(r.error, 'path does not exist');
});

test('verify details: deps, goal, exposure proposal', () => {
  const root = mkdtempSync(join(tmpdir(), 'igdisc-'));
  try {
    const p = join(root, 'svc');
    mkdirSync(join(p, 'src'), { recursive: true });
    writeFileSync(join(p, 'package.json'), JSON.stringify({
      description: 'test service goal',
      dependencies: { express: '^4', zod: '^3' },
    }));
    writeFileSync(join(p, '.env'), 'SECRET=1');
    writeFileSync(join(p, 'src', 'a.mjs'), 'x');
    writeFileSync(join(p, 'src', 'b.mjs'), 'x');
    writeFileSync(join(p, 'src', 'c.mjs'), 'x');
    const c = inspectCandidate(p);
    assert.equal(c.confidence, 'high');
    assert.ok(c.dependencies.includes('express'));
    assert.equal(c.goal, 'test service goal');
    assert.equal(c.exposure.secrets_found, 1);
    assert.ok(c.exposure.suggested_policy.some((r) => r.pattern === '.env' && r.tier === 'restricted'));
    assert.equal(c.suggested_status, 'active');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('nested subdirs of a found project are not separate candidates', () => {
  const root = fixture();
  try {
    const r = discover(root);
    assert.ok(!r.candidates.some((c) => c.dir.endsWith('\\src')));
    assert.ok(!r.candidates.some((c) => c.dir.endsWith('\\state')));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
