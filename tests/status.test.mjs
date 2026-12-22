import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize, nextAction } from '../src/giant-status.mjs';

function row(overrides = {}) {
  return {
    time: '2025-01-01T00:00:00Z',
    source: 'devin',
    ref: '0000000000000001',
    kind: 'completed',
    task_id: 'task-one',
    ...overrides,
  };
}

test('empty or malformed input returns empty array', () => {
  assert.deepEqual(summarize([]), []);
  assert.deepEqual(summarize(null), []);
  assert.deepEqual(summarize('x'), []);
  assert.deepEqual(summarize([null, 42, 'row', {}]), []);
});

test('newest five, newest first', () => {
  const rows = [
    row({ time: '2025-01-03T00:00:00Z', ref: '0000000000000003', kind: 'decision' }),
    row({ time: '2025-01-06T00:00:00Z', ref: '0000000000000006', kind: 'failed', source: 'coordinator' }),
    row({ time: '2025-01-01T00:00:00Z', ref: '0000000000000001', kind: 'completed' }),
    row({ time: '2025-01-05T00:00:00Z', ref: '0000000000000005', kind: 'blocked', source: 'gemini-checkpoint' }),
    row({ time: '2025-01-04T00:00:00Z', ref: '0000000000000004', kind: 'review' }),
    row({ time: '2025-01-02T00:00:00Z', ref: '0000000000000002', kind: 'completed' }),
  ];
  const out = summarize(rows);
  assert.equal(out.length, 5);
  assert.match(out[0], /^Coordinator failed a task/);
  assert.match(out[1], /^Gemini checkpoint hit a blocker/);
  assert.match(out[2], /submitted work for review/);
  assert.match(out[3], /requested a decision/);
  assert.match(out[4], /2025-01-02T00:00:00\.000Z/);
});

test('dedupe by ref+kind keeps newest', () => {
  const rows = [
    row({ time: '2025-02-01T00:00:00Z', ref: 'abcdefabcdefabcd', kind: 'blocked' }),
    row({ time: '2025-02-03T00:00:00Z', ref: 'abcdefabcdefabcd', kind: 'blocked' }),
    row({ time: '2025-02-02T00:00:00Z', ref: 'abcdefabcdefabcd', kind: 'completed' }),
  ];
  const out = summarize(rows);
  assert.equal(out.length, 2);
  assert.match(out[0], /2025-02-03/);
  assert.match(out[1], /2025-02-02/);
});

test('every kind maps to a fixed safe label and next action', () => {
  const kinds = ['completed', 'blocked', 'decision', 'review', 'failed'];
  const rows = kinds.map((k, i) => row({ kind: k, ref: `100000000000000${i}`, time: `2025-03-0${i + 1}T00:00:00Z` }));
  const out = summarize(rows);
  assert.equal(out.length, 5);
  for (const line of out) {
    assert.match(line, /Next action: (review the finished work|inspect the blocker|decide how to proceed|review the submission|inspect the failure)\./);
  }
});

test('malformed rows and non-UTC times are dropped', () => {
  const rows = [
    row({ time: 'not a date', ref: '2000000000000001' }),
    row({ time: '2025-04-01T00:00:00+01:00', ref: '2000000000000002' }),
    row({ ref: 'ABCDEFABCDEFABCD' }),
    row({ ref: 'short' }),
    row({ source: 'elsewhere', ref: '2000000000000005' }),
    row({ kind: 'unknown', ref: '2000000000000006' }),
    row({ time: '2025-04-02T12:30:00Z', ref: '2000000000000007' }),
  ];
  const out = summarize(rows);
  assert.equal(out.length, 1);
  assert.match(out[0], /2025-04-02T12:30:00\.000Z/);
});

test('never echoes refs or freeform text', () => {
  const ref = '1234567890abcdef';
  const out = summarize([row({ ref, task_id: 'secret-task' })]).join('\n');
  assert.equal(out.includes(ref), false);
});

test('task slugs appear only when safe', () => {
  const out = summarize([row({ task_id: 'g1-baseline' })]);
  assert.match(out[0], /on 'g1-baseline'/);
  const unsafe = summarize([row({ task_id: 'C:\\secret\\path' })]);
  assert.equal(unsafe[0].includes('secret'), false);
});

test('nextAction handles empty history', () => {
  assert.equal(nextAction([]), 'No Iron Giant handoff events recorded.');
  assert.match(nextAction([row({ kind: 'decision' })]), /decide how to proceed/);
});
