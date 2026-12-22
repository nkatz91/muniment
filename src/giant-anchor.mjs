// giant-anchor.mjs - external anchoring for the audit chain. The chain
// is self-verifying but lives on our disk, which a dishonest operator
// could truncate and re-extend. Anchoring publishes the chain head
// (seq + hash, signed by the project key) to a place the operator does
// not control. History cannot be rewritten afterward without the public
// head diverging from the anchored attestation - "audit me" instead of
// "trust me".
//
// publishAnchor posts the attestation to any HTTPS endpoint (gist,
// transparency log, a client's own sink); anchorFilePath records every
// attestation locally too so gaps in publication are visible.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, sign, verify } from 'node:crypto';
import { canonicalize } from './giant-scope.mjs';
import { readAudit } from './giant-audit.mjs';

const ANCHORS_PATH = 'state/anchors.jsonl';
const anchorFilePath = (root) => join(root, ANCHORS_PATH);

function fail(message) {
  throw new Error(`giant-anchor: ${message}`);
}

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

// The anchorable head: sequence + hash of the last audit entry. An empty
// chain has nothing to anchor.
export function chainHead(root) {
  const { entries } = readAudit(join(root, 'state', 'audit.jsonl'));
  if (!entries.length) fail('audit chain is empty - nothing to anchor');
  const last = entries[entries.length - 1];
  return { seq: last.seq, head_hash: last.hash, entries: entries.length };
}

// Build a signed anchor attestation. The signature binds the head to the
// project key so the attestation itself is non-repudiable.
export function attestAnchor(root, { project_id, privatePem, key_id }) {
  const head = chainHead(root);
  const att = {
    schema: 'ig-anchor/1.0',
    project_id, key_id,
    seq: head.seq, head_hash: head.head_hash,
    attested_at: new Date().toISOString(),
  };
  att.signature = sign(null, Buffer.from(canonicalize({
    schema: att.schema, project_id, key_id, seq: att.seq,
    head_hash: att.head_hash, attested_at: att.attested_at,
  })), privatePem).toString('hex');
  return att;
}

// Record the attestation in the local anchor log (append-only).
export function recordAnchor(root, attestation) {
  mkdirSync(join(root, 'state'), { recursive: true });
  const line = JSON.stringify(attestation) + '\n';
  writeFileSync(anchorFilePath(root), line, { flag: 'a' });
  return anchorFilePath(root);
}

// Publish to an external sink: POST the attestation JSON. Any static or
// API endpoint works - the sink needs no trust, since the attestation is
// self-verifying. Returns {status} or throws on transport failure.
export async function publishAnchor(attestation, url) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(attestation),
  });
  if (!res.ok) fail(`anchor publish rejected: HTTP ${res.status}`);
  return { status: res.status, url };
}

// Verify a (possibly external) attestation against the local chain:
// signature must verify under the project public key, and the local
// chain must still contain that exact head - a rewritten history fails.
export function verifyAnchor(root, attestation, publicPem) {
  if (!attestation || attestation.schema !== 'ig-anchor/1.0')
    fail('not an ig-anchor attestation');
  const { signature, ...body } = attestation;
  const ok = verify(null, Buffer.from(canonicalize(body)), publicPem,
    Buffer.from(signature, 'hex'));
  if (!ok) return { ok: false, reason: 'attestation signature invalid' };
  const { entries } = readAudit(join(root, 'state', 'audit.jsonl'));
  const entry = entries.find((e) => e.seq === attestation.seq);
  if (!entry)
    return { ok: false, reason: `chain no longer contains seq ${attestation.seq} - history truncated` };
  if (entry.hash !== attestation.head_hash)
    return { ok: false, reason: `seq ${attestation.seq} hash diverged - history rewritten` };
  return { ok: true, seq: attestation.seq, head_hash: attestation.head_hash };
}

export function loadAnchors(root) {
  const p = anchorFilePath(root);
  if (!existsSync(p)) return [];
  return readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
