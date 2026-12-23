import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  markFor, embedMark, extractMark, similarity,
  recordDelivery, loadMarks, verifySuspect,
} from '../src/qtr-mark.mjs';
import { exportBundle } from '../src/qtr-bundle.mjs';
import { issueGrant } from '../src/qtr-license.mjs';
import { ensureProjectKeys } from '../src/qtr-scope.mjs';
import { createRegistry, saveRegistry } from '../src/qtr-identity.mjs';

const ZW_RE = /[​‌‍﻿]/;

const BODY = Array.from({ length: 40 }, (_, i) =>
  `// line ${i}\nexport function fn${i}(x) { return x * ${i}; }`).join('\n');

test('markFor is per-recipient and per-serial', () => {
  const base = { serial: 'S-1', licensee_id: 'acme', project_id: 'p' };
  const a = markFor(base);
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.equal(a, markFor(base)); // deterministic
  assert.notEqual(a, markFor({ ...base, licensee_id: 'other' }));
  assert.notEqual(a, markFor({ ...base, serial: 'S-2' }));
});

test('embed + extract round-trips the mark invisibly', () => {
  const mark = markFor({ serial: 'S-9', licensee_id: 'acme', project_id: 'p' });
  const { text, embedded } = embedMark(BODY, mark);
  assert.ok(embedded >= 2); // redundancy guaranteed
  assert.ok(ZW_RE.test(text));
  // invisible: stripping ZW chars restores the original byte-for-byte
  assert.equal(text.replace(new RegExp(ZW_RE.source, 'g'), ''), BODY);
  const found = extractMark(text);
  assert.ok(found.found);
  assert.equal(found.marks[0], mark);
});

test('partial leaks still carry the mark', () => {
  const mark = markFor({ serial: 'S-9', licensee_id: 'acme', project_id: 'p' });
  const { text } = embedMark(BODY, mark);
  // a leaked fragment that still contains one whole mark decodes
  const MAGIC = String.fromCodePoint(0x200B, 0x200B, 0x200C);
  const start = text.indexOf(MAGIC);
  assert.ok(start >= 0);
  const found = extractMark(text.slice(start));
  assert.equal(found.marks[0], mark);
});

test('mark-free similarity scores near-copies and rejects unrelated text', () => {
  const edited = BODY.replace('fn1', 'renamed1').replace('return x * 5', 'return x * 6');
  const close = similarity(BODY, edited);
  assert.ok(close.score > 0.7, `expected high similarity, got ${close.score}`);
  const far = similarity(BODY, 'totally unrelated prose about ships and weather '.repeat(30));
  assert.ok(far.score < 0.5);
});

test('verifySuspect: marked copy names the recipient; stripped copy still matches', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-mark-'));
  try {
    const mark = markFor({ serial: 'S-1', licensee_id: 'acme', project_id: 'p' });
    const { text } = embedMark(BODY, mark);
    recordDelivery(dir, {
      mark_id: mark, serial: 'S-1', licensee_id: 'acme', project_id: 'p',
      file: 'src/core.mjs', clean_sha256: 'x', content_b64: Buffer.from(text, 'utf8').toString('base64'),
    });
    // channel A: leaked marked copy -> recipient named
    const hit = verifySuspect(dir, text);
    assert.equal(hit.verdict, 'marked-copy-identified');
    assert.equal(hit.marks_found[0].recipient.licensee_id, 'acme');
    // channel B: mark stripped (collusion/formatter) -> similarity still binds it
    const stripped = text.replace(new RegExp(ZW_RE.source, 'g'), '');
    const simHit = verifySuspect(dir, stripped);
    assert.equal(simHit.marks_found.length, 0);
    assert.match(simHit.verdict, /^similarity-match:src\/core\.mjs/);
    // unrelated file -> nothing
    assert.equal(verifySuspect(dir, 'unrelated '.repeat(50)).verdict, 'no-match');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('licensed export embeds marks and records the delivery at home', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-mark-lic-'));
  mkdirSync(join(dir, 'state', 'keys'), { recursive: true });
  mkdirSync(join(dir, 'docs'), { recursive: true });
  try {
    const reg = createRegistry({ projectId: 'mark-proj', name: 'Mark Proj', root: dir });
    saveRegistry(reg, join(dir, 'state', 'registry.json'));
    writeFileSync(join(dir, 'deliverable.txt'), BODY);
    writeFileSync(join(dir, 'code.mjs'), BODY);
    const binary = Buffer.from([0, 255, 254, 10, 10, 10, 10, 10, 10, 10, 10, 10, 195]);
    writeFileSync(join(dir, 'blob.bin'), binary);
    writeFileSync(join(dir, 'nul.txt'), binary);
    const { key_id, privatePem } = ensureProjectKeys(dir, 'mark-proj');
    const grant = issueGrant({ privatePem, key_id }, {
      project_id: 'mark-proj', licensee: { id: 'acme' },
    });
    const { bundle, marking } = exportBundle(dir, { includeContent: true, license: grant });
    const bytes = (rel) => Buffer.from(bundle.sections.contents[rel].b64, 'base64');
    assert.deepEqual(marking, { marked: 1, unmarked: 3 });
    assert.deepEqual(bytes('code.mjs'), Buffer.from(BODY));
    assert.deepEqual(bytes('blob.bin'), binary);
    assert.deepEqual(bytes('nul.txt'), binary);
    const payload = bytes('deliverable.txt').toString('utf8');
    // shipped content carries the licensee's mark; marks.json stays home
    const found = extractMark(payload);
    assert.ok(found.found);
    const expected = markFor({ serial: grant.serial, licensee_id: 'acme', project_id: 'mark-proj' });
    assert.equal(found.marks[0], expected);
    const reg_ = loadMarks(dir);
    assert.equal(reg_.deliveries.length, 1);
    assert.equal(reg_.deliveries[0].licensee_id, 'acme');
    // and the exported bundle never carries the evidence registry
    assert.ok(!JSON.stringify(bundle).includes('deliveries'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
