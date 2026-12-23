// qtr-disclosure.mjs - cumulative disclosure accounting. Per worker, the
// union of every project path ever served across ALL their checkouts is
// tracked. A visibility manifest that is safe in isolation becomes unsafe
// in aggregate: serve files 1-10 today, 11-20 next week, and the worker
// reconstructs the full proprietary structure without ever holding it.
//
// The ledger makes the aggregate visible and the cap makes it enforceable:
// checkout is refused once cumulative coverage would cross the project's
// disclosure_cap fraction of the manifest. Fail-closed, audit-recorded.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { appendAudit } from './qtr-audit.mjs';

const DISCLOSURE_PATH = 'state/disclosure.json';
const auditPath = (root) => join(root, 'state', 'audit.jsonl');

function fail(message) {
  throw new Error(`qtr-disclosure: ${message}`);
}

export function loadDisclosure(root) {
  const p = join(root, DISCLOSURE_PATH);
  return existsSync(p)
    ? JSON.parse(readFileSync(p, 'utf8'))
    : { workers: {} };
}

export function saveDisclosure(root, ledger) {
  mkdirSync(join(root, 'state'), { recursive: true });
  writeFileSync(join(root, DISCLOSURE_PATH), JSON.stringify(ledger, null, 2) + '\n', 'utf8');
}

// Current cumulative coverage for a worker, as a set of paths.
export function servedPaths(ledger, userId) {
  return new Set(ledger.workers[userId]?.paths || []);
}

// Would serving `paths` to `userId` push cumulative coverage past `cap`
// (a fraction 0..1 of manifestCount)? Returns the post-merge picture.
export function checkDisclosureCap(ledger, userId, paths, manifestCount, cap = 1) {
  const served = servedPaths(ledger, userId);
  const next = new Set([...served, ...paths]);
  const coverage = manifestCount ? next.size / manifestCount : 0;
  return {
    allowed: coverage <= cap,
    served_before: served.size,
    would_serve: next.size,
    manifest_count: manifestCount,
    coverage,
    cap,
    new_paths: [...next].filter((p) => !served.has(p)),
  };
}

// Record a served set against a worker's cumulative ledger. Called only
// after the cap check passes; the union is the disclosure accounting.
export function recordDisclosure(root, userId, paths) {
  const ledger = loadDisclosure(root);
  const rec = ledger.workers[userId] || { paths: [], first_served_at: null, total_served: 0 };
  const served = new Set([...rec.paths, ...paths]);
  ledger.workers[userId] = {
    paths: [...served].sort(),
    total_served: (rec.total_served || 0) + paths.length,
    first_served_at: rec.first_served_at || new Date().toISOString(),
    last_served_at: new Date().toISOString(),
  };
  saveDisclosure(root, ledger);
  return ledger.workers[userId];
}

// Enforce at checkout: computes would-be coverage, refuses past cap and
// audits the refusal. Returns the coverage picture when allowed.
export function enforceDisclosureCap(root, { userId, projectId, allowedPaths, manifestCount, cap }) {
  const ledger = loadDisclosure(root);
  const chk = checkDisclosureCap(ledger, userId, allowedPaths, manifestCount, cap);
  if (!chk.allowed) {
    appendAudit(auditPath(root), {
      actor: userId, action: 'checkout-denied-disclosure',
      target: `${projectId}:${(chk.coverage * 100).toFixed(1)}%>${(cap * 100).toFixed(0)}%`,
    });
    fail(
      `cumulative disclosure limit: serving would bring '${userId}' to ` +
      `${(chk.coverage * 100).toFixed(1)}% of project manifest (cap ${(cap * 100).toFixed(0)}%) - ` +
      `piecemeal reconstruction refused`,
    );
  }
  recordDisclosure(root, userId, allowedPaths);
  return chk;
}
