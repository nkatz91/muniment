// qtr-status.mjs - safe fixed-label English summaries of handoff events.
// Deterministic; echoes only fixed labels, source names, task slugs and
// timestamps - never refs or freeform text.

import { EVENT_KINDS, EVENT_SOURCES, REF_PATTERN } from './qtr-events.mjs';

const SOURCE_LABELS = new Map([
  ['devin', 'Devin'],
  ['gemini-checkpoint', 'Gemini checkpoint'],
  ['coordinator', 'Coordinator'],
  ['launcher', 'Launcher'],
  ['watcher', 'Watcher'],
  ['human', 'Nate'],
]);

const KIND_TEXT = new Map([
  ['assigned', { event: 'was assigned a task', next: 'start demonstrable execution' }],
  ['executing', { event: 'finished an observed execution run', next: 'deliver work with evidence (awaiting delivery)' }],
  ['delivered', { event: 'delivered work with evidence', next: 'run independent verification' }],
  ['verified', { event: 'independently verified a delivery', next: 'present for authority acceptance' }],
  ['accepted', { event: 'accepted verified work', next: 'advance dependent work' }],
  ['launched', { event: 'launched a thread', next: 'await the first report' }],
  ['completed', { event: 'completed a task', next: 'review the finished work' }],
  ['blocked', { event: 'hit a blocker', next: 'inspect the blocker' }],
  ['decision', { event: 'requested a decision', next: 'decide how to proceed' }],
  ['review', { event: 'submitted work for review', next: 'review the submission' }],
  ['verdict', { event: 'returned a review verdict', next: 'advance or rework the task' }],
  ['failed', { event: 'failed a task', next: 'inspect the failure' }],
]);

const TASK_SLUG = /^[a-z0-9][a-z0-9-]{1,60}$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

function parseRow(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const source = SOURCE_LABELS.get(row.source);
  const kind = KIND_TEXT.get(row.kind);
  if (!source || !kind) return null;
  if (typeof row.time !== 'string' || !ISO_UTC.test(row.time)) return null;
  const ms = Date.parse(row.time);
  if (!Number.isFinite(ms)) return null;
  if (typeof row.ref !== 'string' || !REF_PATTERN.test(row.ref)) return null;
  const taskId = typeof row.task_id === 'string' && TASK_SLUG.test(row.task_id)
    ? row.task_id
    : null;
  return {
    ms,
    iso: new Date(ms).toISOString(),
    source,
    event: kind.event,
    next: kind.next,
    taskId,
    dedupe: `${row.ref}:${row.kind}`,
  };
}

export function summarize(rows, limit = 5) {
  if (!Array.isArray(rows)) return [];
  const seen = new Set();
  return rows
    .map(parseRow)
    .filter((r) => r !== null)
    .sort((a, b) => b.ms - a.ms)
    .filter((r) => {
      if (seen.has(r.dedupe)) return false;
      seen.add(r.dedupe);
      return true;
    })
    .slice(0, limit)
    .map((r) => {
      const task = r.taskId ? ` on '${r.taskId}'` : '';
      return `${r.source} ${r.event}${task} at ${r.iso} UTC. Next action: ${r.next}.`;
    });
}

export function nextAction(rows) {
  const lines = summarize(rows, 1);
  if (!lines.length) return 'No quittary handoff events recorded.';
  return lines[0];
}
