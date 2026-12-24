// qtr-events.mjs - durable structured handoff/status events for quittary.
// Append-only JSONL. Events carry structured metadata only - never freeform
// conversation text, recipients, paths, or private IDs.

import { readFileSync, existsSync, mkdirSync, openSync, writeSync, fsyncSync, closeSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';

export const EVENT_KINDS = [
  'assigned', 'executing', 'delivered', 'verified', 'accepted',
  'launched', 'completed', 'blocked', 'decision', 'review',
  'verdict', 'failed',
];
export const EVENT_SOURCES = [
  'devin', 'gemini-checkpoint', 'coordinator', 'launcher', 'watcher', 'human',
];
export const REF_PATTERN = /^[0-9a-f]{16}$/;
export const ISO_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

// Fields that must never appear in an event - freeform or private surfaces.
const FORBIDDEN_FIELDS = new Set([
  'action', 'recipient', 'note', 'message', 'text', 'body', 'content',
  'path', 'cwd', 'prompt', 'secret', 'token',
]);

function fail(message) {
  throw new Error(`qtr-events: ${message}`);
}

function isValidUtcTime(value) {
  if (typeof value !== 'string' || !ISO_UTC_PATTERN.test(value)) return false;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return false;
  // Strict round-trip: Date.parse silently normalizes impossible dates like
  // 2025-02-30, so re-render and compare the calendar portion.
  const back = new Date(ms).toISOString();
  const want = value.length === 20 ? value.replace('Z', '.000Z') : value;
  return back.slice(0, want.length) === want.slice(0, back.length)
    || back === want;
}

export function contentRef(payload) {
  const canonical = JSON.stringify(payload, Object.keys(payload).sort());
  return createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

export function makeEvent({ source, kind, task_id, ref, time }) {
  if (!EVENT_SOURCES.includes(source)) fail(`unknown event source '${source}'`);
  if (!EVENT_KINDS.includes(kind)) fail(`unknown event kind '${kind}'`);
  if (typeof task_id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,60}$/.test(task_id))
    fail(`invalid task_id '${task_id}'`);
  if (ref !== undefined && (typeof ref !== 'string' || !REF_PATTERN.test(ref)))
    fail(`invalid ref '${ref}' (16 lowercase hex expected)`);
  const ts = time === undefined ? new Date().toISOString() : time;
  if (!isValidUtcTime(ts)) fail(`invalid UTC time '${ts}'`);
  const event = {
    time: typeof ts === 'string' && !ts.includes('.') ? ts.replace('Z', '.000Z') : ts,
    source,
    kind,
    task_id,
    ref: ref || contentRef({ source, kind, task_id, time: ts }),
  };
  return event;
}

export function validateEventRow(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  for (const key of Object.keys(row)) {
    if (FORBIDDEN_FIELDS.has(key)) return null;
  }
  if (!EVENT_SOURCES.includes(row.source)) return null;
  if (!EVENT_KINDS.includes(row.kind)) return null;
  if (typeof row.task_id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,60}$/.test(row.task_id))
    return null;
  if (typeof row.ref !== 'string' || !REF_PATTERN.test(row.ref)) return null;
  if (!isValidUtcTime(row.time)) return null;
  return {
    time: row.time,
    source: row.source,
    kind: row.kind,
    task_id: row.task_id,
    ref: row.ref,
  };
}

export function emitEvent(eventsPath, fields) {
  const event = makeEvent(fields);
  mkdirSync(dirname(eventsPath), { recursive: true });
  // fd append + fsync so a crash immediately after emit cannot leave a torn
  // tail as easily; replay() still drops malformed trailing lines.
  const fd = openSync(eventsPath, 'a');
  try {
    writeSync(fd, JSON.stringify(event) + '\n');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return event;
}

// Returns { rows, dropped } - only structurally valid rows, in file order.
export function replay(eventsPath) {
  if (!existsSync(eventsPath)) return { rows: [], dropped: 0 };
  const text = readFileSync(eventsPath, 'utf8');
  const rows = [];
  let dropped = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      dropped++;
      continue;
    }
    const row = validateEventRow(parsed);
    if (row) rows.push(row);
    else dropped++;
  }
  return { rows, dropped };
}
