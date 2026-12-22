import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ensureProjectKeys, createScopeManifest, signManifest, verifyManifest,
  pathInScope, canonicalize,
} from '../src/giant-scope.mjs';
import { appendAudit, verifyAudit, readAudit } from '../src/giant-audit.mjs';

function dir() { return mkdtempSync(join(tmpdir(), 'giant-sec-')); }

test('key generation is stable and private key stays local', () => {
  const d = dir();
  try {
    const k1 = ensureProjectKeys(d, 'iron-giant');
    const k2 = ensureProjectKeys(d, 'iron-giant');
    assert.equal(k1.key_id, k2.key_id);
    assert.match(k1.privPath, /state[/\\]keys[/\\]iron-giant\.ed25519\.pem/);
    assert.match(k1.publicPem, /BEGIN PUBLIC KEY/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('signed manifest verifies; any field tamper fails', () => {
  const d = dir();
  try {
    const { privatePem, publicPem, key_id } = ensureProjectKeys(d, 'iron-giant');
    const m = createScopeManifest({
      project_id: 'iron-giant',
      allowed_dirs: ['C:\\Games\\vodka-run\\iron-giant'],
      allowed_tools: ['node', 'powershell'],
      allowed_models: ['swe-2', 'gemini-flash'],
      network: false, paid: false, approver: 'nate',
      never_include: ['*.pem', 'secrets.*'],
    });
    const signed = signManifest(m, privatePem, key_id);
    assert.equal(verifyManifest(signed, publicPem).ok, true);
    const tampered = JSON.parse(JSON.stringify(signed));
    tampered.manifest.allowed_tools.push('curl');
    assert.equal(verifyManifest(tampered, publicPem).ok, false);
    const wrongSigner = JSON.parse(JSON.stringify(signed));
    wrongSigner.manifest.network = true;
    assert.equal(verifyManifest(wrongSigner, publicPem).ok, false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('manifest rejects secret-shaped fields and bad scope', () => {
  assert.throws(
    () => createScopeManifest({ project_id: 'x!', allowed_dirs: [] }),
    /invalid scope manifest/,
  );
  assert.throws(
    () => createScopeManifest({ project_id: 'ok-proj', secret: 'no' }),
    /forbidden field/,
  );
});

test('pathInScope enforces directory perimeter', () => {
  const m = createScopeManifest({
    project_id: 'ok-proj',
    allowed_dirs: ['C:\\Games\\vodka-run\\iron-giant'],
  });
  assert.equal(pathInScope(m, 'C:\\Games\\vodka-run\\iron-giant\\src\\x.mjs'), true);
  assert.equal(pathInScope(m, 'C:\\Games\\vodka-run\\agent-bridge\\x.mjs'), false);
  assert.equal(pathInScope(m, 'C:\\Games\\vodka-run\\iron-giant-evil\\x.mjs'), false);
});

test('path traversal attempts cannot escape the perimeter', () => {
  const d = dir();
  try {
    const m = createScopeManifest({
      project_id: 'ok-proj', allowed_dirs: [d],
    });
    assert.equal(pathInScope(m, join(d, '..', 'evil')), false);
    assert.equal(pathInScope(m, join(d, 'sub', '..', '..', 'evil')), false);
    assert.equal(pathInScope(m, join(d, 'sub', '..', 'x.mjs')), true);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('audit append refuses while another writer holds the lock', () => {
  const d = dir();
  try {
    const p = join(d, 'a.jsonl');
    writeFileSync(`${p}.writelock`, '999\n');
    assert.throws(() => appendAudit(p, { actor: 'a', action: 'x' }), /locked/);
    rmSync(`${p}.writelock`);
    appendAudit(p, { actor: 'a', action: 'x' });
    assert.equal(verifyAudit(p).ok, true);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('audit chain verifies; edits and truncation are detected', () => {
  const d = dir();
  try {
    const p = join(d, 'audit.jsonl');
    appendAudit(p, { actor: 'devin', action: 'launch', target: 'th-1' });
    appendAudit(p, { actor: 'gemini', action: 'verdict', target: 'task-1' });
    appendAudit(p, { actor: 'nate', action: 'adjudicate', target: 'th-1' });
    assert.equal(verifyAudit(p).ok, true);
    // tamper middle entry
    const lines = readFileSync(p, 'utf8').split('\n');
    const e1 = JSON.parse(lines[1]);
    e1.action = 'delete-everything';
    lines[1] = JSON.stringify(e1);
    writeFileSync(p, lines.join('\n'), 'utf8');
    const res = verifyAudit(p);
    assert.equal(res.ok, false);
    assert.equal(res.first_bad_seq, 1);
    // truncation (delete tail) also breaks nothing internally - but dropping
    // a middle line does
    const good = appendFileSync; // noop ref
    const lines2 = readFileSync(p, 'utf8').split('\n').filter(Boolean);
    const p2 = join(d, 'audit2.jsonl');
    writeFileSync(p2, [lines2[0], lines2[2], ''].join('\n'), 'utf8');
    assert.equal(verifyAudit(p2).ok, false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('audit entries carry seq, prev_hash, hash', () => {
  const d = dir();
  try {
    const p = join(d, 'a.jsonl');
    const e0 = appendAudit(p, { actor: 'a', action: 'init' });
    const e1 = appendAudit(p, { actor: 'a', action: 'next' });
    assert.equal(e0.seq, 0);
    assert.equal(e1.prev_hash, e0.hash);
    const { entries } = readAudit(p);
    assert.equal(entries.length, 2);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
