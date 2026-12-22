// giant-metrics.mjs - append-only experiment record for Iron Giant.
// Records metrics events per EXPERIMENT.md; never rewrites prior entries.

import { appendFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const METRIC_KINDS = [
  'session_start', 'gate', 'test_run', 'intervention', 'blocked_idle',
  'defect_devin', 'defect_gemini', 'isolation_violation', 'review_cycle',
  'network_use', 'cost_action', 'component_origin', 'external_validation',
];

function fail(message) {
  throw new Error(`giant-metrics: ${message}`);
}

export function recordMetric(metricsPath, kind, data = {}) {
  if (!METRIC_KINDS.includes(kind)) fail(`unknown metric kind '${kind}'`);
  if (data === null || typeof data !== 'object' || Array.isArray(data))
    fail('metric data must be an object');
  const entry = { ts: new Date().toISOString(), kind, data };
  mkdirSync(dirname(metricsPath), { recursive: true });
  appendFileSync(metricsPath, JSON.stringify(entry) + '\n', 'utf8');
  return entry;
}

export function readMetrics(metricsPath) {
  if (!existsSync(metricsPath)) return { entries: [], dropped: 0 };
  const entries = [];
  let dropped = 0;
  for (const line of readFileSync(metricsPath, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (e && METRIC_KINDS.includes(e.kind) && typeof e.ts === 'string') {
        entries.push(e);
      } else dropped++;
    } catch { dropped++; }
  }
  return { entries, dropped };
}

export function summarizeMetrics(metricsPath) {
  const { entries } = readMetrics(metricsPath);
  const counts = Object.fromEntries(METRIC_KINDS.map((k) => [k, 0]));
  for (const e of entries) counts[e.kind]++;
  const first = entries.length ? entries[0].ts : null;
  const last = entries.length ? entries[entries.length - 1].ts : null;
  return { counts, first_ts: first, last_ts: last, total: entries.length };
}
