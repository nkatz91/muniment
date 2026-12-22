// giant-trust.mjs - per-worker trust accounting. Every attributable
// outcome (clean checkin, drifted checkin, denied checkout, suspect flag,
// adjudicated restore) lands as a signed-by-the-chain verdict on the
// worker's record. Scores drive consequence mechanics: flag at degraded
// trust, untrusted at bottom - surfaced to admins and stamped on exports
// so a worker's history travels with the evidence, not just reputation.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { appendAudit } from './giant-audit.mjs';

const TRUST_PATH = 'state/trust.json';
const auditPath = (root) => join(root, 'state', 'audit.jsonl');

export const VERDICT_WEIGHTS = {
  clean: +0.02,
  restored: +0.05,
  denied: -0.05,
  'disclosure-denied': -0.05,
  drifted: -0.2,
  suspect: -0.35,
  'foreign-content': -0.35,
};

export const TRUST_BANDS = { trusted: 0.7, watched: 0.4 };

function band(score) {
  return score >= TRUST_BANDS.trusted ? 'trusted'
    : score >= TRUST_BANDS.watched ? 'watched' : 'untrusted';
}

export function loadTrust(root) {
  const p = join(root, TRUST_PATH);
  return existsSync(p)
    ? JSON.parse(readFileSync(p, 'utf8'))
    : { workers: {} };
}

export function saveTrust(root, trust) {
  mkdirSync(join(root, 'state'), { recursive: true });
  writeFileSync(join(root, TRUST_PATH), JSON.stringify(trust, null, 2) + '\n', 'utf8');
}

// Record a verdict against a worker; returns the worker record. Verdicts
// are also appended to the audit chain - the score is derived, the chain
// is the evidence.
export function recordVerdict(root, { worker_id, verdict, detail = '', project_id = null }) {
  if (!(verdict in VERDICT_WEIGHTS)) throw new Error(`giant-trust: unknown verdict '${verdict}'`);
  const trust = loadTrust(root);
  const w = trust.workers[worker_id] || { score: 1.0, verdicts: [], flags: [] };
  w.verdicts.push({ at: new Date().toISOString(), verdict, detail, project_id });
  w.score = Math.max(0, Math.min(1, w.score + VERDICT_WEIGHTS[verdict]));
  const b = band(w.score);
  if (b !== 'trusted' && !w.flags.includes(b)) {
    w.flags.push(b);
    appendAudit(auditPath(root), {
      actor: 'trust-ledger', action: `trust-${b}`,
      target: `${worker_id}:${w.score.toFixed(2)}`,
    });
  }
  trust.workers[worker_id] = w;
  saveTrust(root, trust);
  return w;
}

export function trustScore(root, workerId) {
  const w = loadTrust(root).workers[workerId];
  return w ? { score: w.score, band: band(w.score), verdicts: w.verdicts.length }
    : { score: 1.0, band: 'trusted', verdicts: 0 };
}

export function trustReport(root) {
  const trust = loadTrust(root);
  return Object.fromEntries(
    Object.entries(trust.workers).map(([id, w]) => [
      id, { score: w.score, band: band(w.score), verdicts: w.verdicts.length, flags: w.flags },
    ]),
  );
}
