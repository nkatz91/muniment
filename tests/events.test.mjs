import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  makeEvent, emitEvent, replay, validateEventRow, contentRef, REF_PATTERN,
} from '../src/giant-events.mjs';

function tmp() {
  return mkdtempSync(join(tmpdir(), 'giant-ev-'));
}

test('makeEvent builds a structured event with content ref', () => {
  const e = makeEvent({ source: 'devin', kind: 'completed', task_id: 'task-one' });
  assert.equal(e.source, 'devin');
  assert.equal(e.kind, 'completed');
  assert.match(e.ref, REF_PATTERN);
  assert.match(e.time, /Z$/);
});

test('makeEvent rejects unknown kind/source and bad fields', () => {
  assert.throws(() => makeEvent({ source: 'nobody', kind: 'completed', task_id: 't1' }), /unknown event source/);
  assert.throws(() => makeEvent({ source: 'devin', kind: 'meeting', task_id: 't1' }), /unknown event kind/);
  assert.throws(() => makeEvent({ source: 'devin', kind: 'completed', task_id: 'BAD' }), /invalid task_id/);
  assert.throws(() => makeEvent({ source: 'devin', kind: 'completed', task_id: 't1', ref: 'xyz' }), /invalid ref/);
  assert.throws(() => makeEvent({ source: 'devin', kind: 'completed', task_id: 't1', time: 'not a date' }), /invalid UTC/);
});

test('impossible dates rejected strictly', () => {
  assert.throws(
    () => makeEvent({ source: 'devin', kind: 'completed', task_id: 't1', time: '2025-02-30T00:00:00Z' }),
    /invalid UTC/,
  );
  assert.throws(
    () => makeEvent({ source: 'devin', kind: 'completed', task_id: 't1', time: '2025-04-01T25:00:00Z' }),
    /invalid UTC/,
  );
  // valid UTC accepted
  assert.doesNotThrow(() =>
    makeEvent({ source: 'devin', kind: 'completed', task_id: 't1', time: '2025-04-01T12:00:00Z' }));
});

test('emitEvent appends and replay reads in file order', () => {
  const dir = tmp();
  try {
    const p = join(dir, 'events.jsonl');
    emitEvent(p, { source: 'devin', kind: 'review', task_id: 't1', time: '2025-01-02T00:00:00Z' });
    emitEvent(p, { source: 'coordinator', kind: 'completed', task_id: 't1', time: '2025-01-03T00:00:00Z' });
    const { rows, dropped } = replay(p);
    assert.equal(dropped, 0);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].kind, 'review');
    assert.equal(rows[1].kind, 'completed');
    assert.equal(rows[1].source, 'coordinator');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('replay tolerates malformed lines and counts drops', () => {
  const dir = tmp();
  try {
    const p = join(dir, 'events.jsonl');
    emitEvent(p, { source: 'devin', kind: 'blocked', task_id: 't1', time: '2025-01-02T00:00:00Z' });
    appendFileSync(p, 'not json\n{"kind":"completed"}\n{"source":"devin","kind":"completed","task_id":"t1","ref":"bad","time":"2025-01-03T00:00:00Z"}\n');
    const { rows, dropped } = replay(p);
    assert.equal(rows.length, 1);
    assert.equal(dropped, 3);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('validateEventRow drops freeform/private fields', () => {
  const base = {
    time: '2025-01-02T00:00:00.000Z', source: 'devin', kind: 'completed',
    task_id: 't1', ref: 'abcdefabcdefabcd',
  };
  assert.ok(validateEventRow({ ...base }));
  for (const bad of ['action', 'recipient', 'note', 'message', 'path', 'prompt', 'secret']) {
    assert.equal(validateEventRow({ ...base, [bad]: 'x' }), null, `field ${bad}`);
  }
  assert.equal(validateEventRow('nope'), null);
  assert.equal(validateEventRow({ ...base, ref: 'XYZ' }), null);
});

test('leap-second and out-of-range times rejected, out-of-order arrivals preserved', () => {
  assert.throws(
    () => makeEvent({ source: 'devin', kind: 'completed', task_id: 't1', time: '2025-06-30T23:59:60Z' }),
    /invalid UTC/,
  );
  const dir = tmp();
  try {
    const p = join(dir, 'events.jsonl');
    // events may arrive out of clock order; replay must preserve file order
    emitEvent(p, { source: 'devin', kind: 'review', task_id: 't1', time: '2025-01-05T00:00:00Z' });
    emitEvent(p, { source: 'devin', kind: 'completed', task_id: 't1', time: '2025-01-03T00:00:00Z' });
    const { rows } = replay(p);
    assert.equal(rows[0].kind, 'review');
    assert.equal(rows[1].kind, 'completed');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('contentRef is deterministic for same payload', () => {
  const a = contentRef({ b: 2, a: 1 });
  const c = contentRef({ a: 1, b: 2 });
  assert.equal(a, c);
  assert.match(a, REF_PATTERN);
});

test('replay on missing file returns empty', () => {
  const dir = tmp();
  try {
    const { rows, dropped } = replay(join(dir, 'none.jsonl'));
    assert.deepEqual(rows, []);
    assert.equal(dropped, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
