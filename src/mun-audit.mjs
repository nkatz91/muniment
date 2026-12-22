// mun-audit.mjs - hash-chained append-only audit log. Each entry commits
// to the previous entry's hash, so silent edits or deletions break the
// chain detectably. Where the project signing key is available, entries are
// additionally Ed25519-signed over their full content - the hash chain
// alone is forgeable by anyone who can rewrite the file (recompute every
// hash), so signing is what makes rewriting HISTORY require the key.
//
// A signed head anchor (<log>.head) records the latest seq+hash under the
// project key: truncating the tail requires forging a signature, not just
// deleting lines.
//
// Separate from events.jsonl: events are coordination metadata; audit is
// accountability metadata.

import {
  readFileSync, writeFileSync, existsSync, mkdirSync, openSync, writeSync,
  fsyncSync, closeSync, rmSync, statSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { createHash, sign, verify } from 'node:crypto';
import { canonicalize } from './mun-scope.mjs';

const GENESIS = '0'.repeat(64);
// A writelock older than this is a crash leftover, not a live writer -
// break it rather than DoS every future append.
const STALE_LOCK_MS = 5 * 60 * 1000;

function fail(message) {
  throw new Error(`mun-audit: ${message}`);
}

// Chain hash: legacy field set, unchanged for backward compatibility with
// chains written before signing existed. The signature (sig) covers the
// FULL entry, so fields outside this set are still tamper-evident wherever
// entries are signed.
function entryHash(e) {
  return createHash('sha256').update(canonicalize({
    seq: e.seq, ts: e.ts, actor: e.actor, action: e.action,
    target: e.target, prev_hash: e.prev_hash,
  })).digest('hex');
}

// Signature covers every field except sig itself - splicing an extra key
// into an entry invalidates it.
function entrySignature(e, privatePem) {
  const { sig, ...rest } = e;
  return sign(null, Buffer.from(canonicalize(rest)), privatePem).toString('hex');
}

function verifyEntrySignature(e, publicPem) {
  if (!e.sig) return null;
  const { sig, ...rest } = e;
  try {
    return verify(null, Buffer.from(canonicalize(rest)), publicPem, Buffer.from(sig, 'hex'));
  } catch { return false; }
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

function acquireLock(path) {
  const lock = `${path}.writelock`;
  let lfd;
  try { lfd = openSync(lock, 'wx'); }
  catch {
    try {
      if (Date.now() - statSync(lock).mtimeMs > STALE_LOCK_MS) {
        rmSync(lock, { force: true });
        lfd = openSync(lock, 'wx');
      }
    } catch { /* fall through to fail */ }
    if (lfd === undefined) fail(`locked: ${lock} exists (concurrent audit writer)`);
  }
  return { lock, lfd };
}

// signingKey: {privatePem, key_id} - entries are signed when available.
// Copies that hold no private key (imported worker copies) append unsigned
// entries, which verifiers count separately.
// extra: non-chain fields (visibility, sensitive class, ...) - they do NOT
// alter entryHash (legacy field set) but ARE covered by sig where signed,
// so classification flags are tamper-evident without breaking old chains.
export function appendAudit(path, { actor, action, target, ts, signingKey = null, extra = null } = {}) {
  if (typeof actor !== 'string' || !actor.trim()) fail('actor required');
  if (typeof action !== 'string' || !action.trim()) fail('action required');
  // The lock file lives next to the log - its parent may not exist yet on
  // a fresh root (ENOENT would otherwise masquerade as contention).
  mkdirSync(dirname(path), { recursive: true });
  // Exclusive lock serializes read-modify-write so concurrent appends
  // cannot fork the chain.
  const { lock, lfd } = acquireLock(path);
  try {
    writeSync(lfd, `${process.pid}\n`);
    closeSync(lfd);
  } catch (e) { try { rmSync(lock, { force: true }); } catch { /* noop */ } throw e; }
  try {
    return appendLocked(path, { actor, action, target, ts, signingKey, extra });
  } finally {
    rmSync(lock, { force: true });
  }
}

function appendLocked(path, { actor, action, target, ts, signingKey, extra }) {
  const { entries } = readAudit(path);
  const prev = entries.length ? entries[entries.length - 1] : null;
  const e = {
    seq: prev ? prev.seq + 1 : 0,
    ts: ts || new Date().toISOString(),
    actor, action, target: target || null,
    prev_hash: prev ? prev.hash : GENESIS,
  };
  e.hash = entryHash(e);
  if (extra && typeof extra === 'object') {
    for (const [k, v] of Object.entries(extra)) {
      if (k in e || k === 'sig' || k === 'signer') continue; // no field clobber
      e[k] = v;
    }
  }
  if (signingKey && signingKey.privatePem) {
    e.signer = signingKey.key_id;
    e.sig = entrySignature(e, signingKey.privatePem);
  }
  mkdirSync(dirname(path), { recursive: true });
  const fd = openSync(path, 'a');
  try {
    writeSync(fd, JSON.stringify(e) + '\n');
    fsyncSync(fd);
  } finally { closeSync(fd); }
  // Signed head anchor: the latest seq+hash, so tail truncation is
  // detectable without an external anchor. Unsigned on keyless copies -
  // still catches naive truncation even though it is forgeable there.
  const head = { seq: e.seq, hash: e.hash };
  if (signingKey && signingKey.privatePem)
    head.sig = sign(null, Buffer.from(canonicalize(head)), signingKey.privatePem).toString('hex');
  try { writeFileSync(`${path}.head`, JSON.stringify(head) + '\n', 'utf8'); }
  catch { /* head anchor is advisory - never block the append itself */ }
  return e;
}

// Replays the chain. Options:
//   publicPem - when provided, every signed entry is signature-checked
//               against it (unsigned entries are counted, not failed:
//               imported copies legitimately append them).
// Returns { ok, checked, first_bad_seq, signed, unsigned, sMUN_failures,
//           dropped, truncated }.
export function verifyAudit(path, { publicPem = null } = {}) {
  const { entries, dropped } = readAudit(path);
  let prev = GENESIS, signed = 0, unsigned = 0, sMUN_failures = 0;
  for (const e of entries) {
    if (e.prev_hash !== prev || entryHash(e) !== e.hash)
      return { ok: false, checked: e.seq, first_bad_seq: e.seq,
               signed, unsigned, sMUN_failures, dropped, truncated: false };
    if (e.sig) {
      signed++;
      if (publicPem && verifyEntrySignature(e, publicPem) === false) {
        sMUN_failures++;
        return { ok: false, checked: e.seq, first_bad_seq: e.seq,
                 signed, unsigned, sMUN_failures, dropped, truncated: false };
      }
    } else unsigned++;
    prev = e.hash;
  }
  // Head anchor: if a sibling <log>.head exists, the last entry must match
  // it - otherwise the tail was truncated (or the log appended around the
  // audit API).
  let truncated = false;
  const headPath = `${path}.head`;
  if (existsSync(headPath)) {
    try {
      const head = JSON.parse(readFileSync(headPath, 'utf8'));
      const last = entries[entries.length - 1];
      truncated = !last || last.seq !== head.seq || last.hash !== head.hash;
      if (head.sig && publicPem) {
        const { sig, ...rest } = head;
        if (!verify(null, Buffer.from(canonicalize(rest)), publicPem, Buffer.from(sig, 'hex')))
          truncated = true;
      }
    } catch { truncated = true; }
  }
  return {
    ok: !truncated && sMUN_failures === 0, checked: entries.length,
    first_bad_seq: null, signed, unsigned, sMUN_failures, dropped, truncated,
  };
}
