// giant-audit.mjs - hash-chained append-only audit log. Each entry commits
// to the previous entry's hash, so silent edits or deletions break the
// chain detectably. Separate from events.jsonl: events are coordination
// metadata; audit is accountability metadata.

import {
  readFileSync, existsSync, mkdirSync, openSync, writeSync, fsyncSync,
  closeSync, rmSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { canonicalize } from './giant-scope.mjs';

const GENESIS = '0'.repeat(64);

function fail(message) {
  throw new Error(`giant-audit: ${message}`);
}

function entryHash(e) {
  return createHash('sha256').update(canonicalize({
    seq: e.seq, ts: e.ts, actor: e.actor, action: e.action,
    target: e.target, prev_hash: e.prev_hash,
  })).digest('hex');
}

export function readAudit(path) {
  if (!existsSync(path)) return { entries: [], dropped: 0 };
  const entries = [];
  let dropped = 0;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (e && Number.isInteger(e.seq) && typeof e.hash === 'string'
          && typeof e.prev_hash === 'string') entries.push(e);
      else dropped++;
    } catch { dropped++; }
  }
  return { entries, dropped };
}

export function appendAudit(path, { actor, action, target, ts } = {}) {
  if (typeof actor !== 'string' || !actor.trim()) fail('actor required');
  if (typeof action !== 'string' || !action.trim()) fail('action required');
  // Exclusive lock serializes read-modify-write so concurrent appends
  // cannot fork the chain.
  const lock = `${path}.writelock`;
  let lfd;
  try { lfd = openSync(lock, 'wx'); }
  catch { fail(`locked: ${lock} exists (concurrent audit writer)`); }
  try {
    writeSync(lfd, `${process.pid}\n`);
    closeSync(lfd);
  } catch (e) { try { rmSync(lock, { force: true }); } catch { /* noop */ } throw e; }
  try {
    return appendLocked(path, { actor, action, target, ts });
  } finally {
    rmSync(lock, { force: true });
  }
}

function appendLocked(path, { actor, action, target, ts }) {
  const { entries } = readAudit(path);
  const prev = entries.length ? entries[entries.length - 1] : null;
  const e = {
    seq: prev ? prev.seq + 1 : 0,
    ts: ts || new Date().toISOString(),
    actor, action, target: target || null,
    prev_hash: prev ? prev.hash : GENESIS,
  };
  e.hash = entryHash(e);
  mkdirSync(dirname(path), { recursive: true });
  const fd = openSync(path, 'a');
  try {
    writeSync(fd, JSON.stringify(e) + '\n');
    fsyncSync(fd);
  } finally { closeSync(fd); }
  return e;
}

// Replays the chain; returns { ok, checked, first_bad_seq }.
export function verifyAudit(path) {
  const { entries } = readAudit(path);
  let prev = GENESIS;
  for (const e of entries) {
    if (e.prev_hash !== prev || entryHash(e) !== e.hash)
      return { ok: false, checked: e.seq, first_bad_seq: e.seq };
    prev = e.hash;
  }
  return { ok: true, checked: entries.length, first_bad_seq: null };
}
