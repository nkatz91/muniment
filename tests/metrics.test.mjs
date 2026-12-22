import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { recordMetric, readMetrics, summarizeMetrics } from '../src/giant-metrics.mjs';

function tmp() {
  return mkdtempSync(join(tmpdir(), 'giant-met-'));
}

test('recordMetric appends structured entries', () => {
  const dir = tmp();
  try {
    const p = join(dir, 'events.jsonl');
    recordMetric(p, 'session_start', { note: 'kickoff' });
    recordMetric(p, 'test_run', { suite: 'all', pass: 40, fail: 0, command: 'node --test' });
    const { entries, dropped } = readMetrics(p);
    assert.equal(dropped, 0);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].kind, 'session_start');
    assert.equal(entries[1].data.pass, 40);
    assert.match(entries[1].ts, /Z$/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('recordMetric rejects unknown kinds and non-object data', () => {
  const dir = tmp();
  try {
    const p = join(dir, 'events.jsonl');
    assert.throws(() => recordMetric(p, 'vibes', {}), /unknown metric kind/);
    assert.throws(() => recordMetric(p, 'gate', 'nope'), /object/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('readMetrics tolerates malformed lines', () => {
  const dir = tmp();
  try {
    const p = join(dir, 'events.jsonl');
    recordMetric(p, 'gate', { gate: 'G0', outcome: 'pending', evidence: 'x' });
    appendFileSync(p, 'garbage\n{"kind":"bogus"}\n');
    const { entries, dropped } = readMetrics(p);
    assert.equal(entries.length, 1);
    assert.equal(dropped, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('summarizeMetrics counts by kind with bounds', () => {
  const dir = tmp();
  try {
    const p = join(dir, 'events.jsonl');
    recordMetric(p, 'session_start', {});
    recordMetric(p, 'intervention', { reason: 'kickoff prompt' });
    recordMetric(p, 'test_run', { suite: 'x', pass: 1, fail: 0 });
    recordMetric(p, 'test_run', { suite: 'x', pass: 2, fail: 0 });
    const s = summarizeMetrics(p);
    assert.equal(s.counts.test_run, 2);
    assert.equal(s.counts.intervention, 1);
    assert.equal(s.counts.defect_gemini, 0);
    assert.equal(s.total, 4);
    assert.ok(s.first_ts <= s.last_ts);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('summarizeMetrics on missing file is empty', () => {
  const dir = tmp();
  try {
    const s = summarizeMetrics(join(dir, 'none.jsonl'));
    assert.equal(s.total, 0);
    assert.equal(s.first_ts, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
