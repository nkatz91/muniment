// mun-mark.mjs - forensic watermarking, interface v1. Two channels:
//
//   CHANNEL A - embedded marks. A per-recipient mark_id (derived from
//   grant serial + licensee + project) is encoded into invisible
//   zero-width characters injected at keyed, deterministic positions in
//   delivered text. Survives copy-paste, re-save, and repo commits;
//   decodes back to the recipient. Redundant placement means a partial
//   leak still carries the mark. Honest limit: retyped text and
//   whitespace-normalizing formatters can strip marks - that is what
//   channel B exists for.
//
//   CHANNEL B - mark-free similarity. Shingle fingerprints compare a
//   suspect file against the delivery registry even when the mark was
//   stripped (or two recipients colluded to locate marks - diffing finds
//   ZW chars but cannot hide content similarity).
//
// The evidence registry lives at <root>/state/marks.json - it records
// mark_id -> {serial, licensee, file, clean_sha256, at} and NEVER
// travels (state/ is already export-excluded). That registry plus the
// signed audit chain is the chain-of-custody substrate a court needs:
// registered uniqueness + deterministic decode + provable history.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, createHmac } from 'node:crypto';

function fail(message) {
  throw new Error(`mun-mark: ${message}`);
}

const ZW = ['​', '‌', '‍', '﻿']; // ZWSP, ZWNJ, ZWJ, BOM - base-4 alphabet
const ZW_SET = new Set(ZW);
const MAGIC = ZW[0] + ZW[0] + ZW[1]; // mark preamble
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

// ---- mark identity ----------------------------------------------------------------

// Per-recipient mark: who got THIS copy, bound to the license itself.
export function markFor({ serial, licensee_id, project_id }) {
  return sha256(`mun-mark:${serial}:${licensee_id}:${project_id}`).slice(0, 16);
}

function encodeMark(markId) {
  // markId: 16 hex chars = 16 nibbles + checksum nibble; each nibble is
  // TWO base-4 symbols (a single ZW char only carries 2 bits)
  const nibbles = [...markId].map((c) => parseInt(c, 16));
  nibbles.push(nibbles.reduce((a, b) => a ^ b, 0)); // checksum nibble
  const symbols = nibbles.flatMap((n) => [ZW[n >> 2], ZW[n & 3]]);
  return MAGIC + symbols.join('');
}

function decodeMarks(text) {
  const found = [];
  let i = 0;
  while (true) {
    const start = text.indexOf(MAGIC, i);
    if (start === -1) break;
    // read the run of ZW chars following the magic (17 nibbles = 34 symbols)
    let j = start + MAGIC.length;
    const syms = [];
    while (j < text.length && ZW_SET.has(text[j]) && syms.length < 34) {
      syms.push(ZW.indexOf(text[j])); j++;
    }
    if (syms.length === 34) {
      const nibbles = [];
      for (let k = 0; k < 34; k += 2) nibbles.push(syms[k] * 4 + syms[k + 1]);
      const check = nibbles.pop();
      if (nibbles.reduce((a, b) => a ^ b, 0) === check) {
        found.push(nibbles.map((n) => n.toString(16)).join(''));
      }
    }
    i = start + MAGIC.length;
  }
  return [...new Set(found)];
}

// ---- channel A: embed / extract ----------------------------------------------------

// Keyed deterministic placement: which line ends get the mark run.
// Positions are stable for (markId, fileSha) so verification and later
// re-embed are reproducible without storing a position map.
function markPositions(lines, markId, fileSha) {
  const positions = [];
  const span = Math.max(4, Math.floor(lines.length / 6));
  for (let i = span; i < lines.length; i += span) {
    const h = createHmac('sha256', markId).update(`${fileSha}:${i}`).digest()[0];
    if (h % 3 !== 0) positions.push(i); // ~2/3 of candidate lines
  }
  // Never ship an unmarked file: if keying rejected every candidate,
  // anchor the middle (and a second point) deterministically.
  if (positions.length === 0) positions.push(Math.floor(lines.length / 2));
  if (positions.length === 1 && lines.length > 8)
    positions.push(Math.floor(lines.length / 4) === positions[0]
      ? Math.floor(lines.length * 0.75) : Math.floor(lines.length / 4));
  return positions.slice(0, 12);
}

export function embedMark(text, markId) {
  if (!/^[0-9a-f]{16}$/.test(markId)) fail(`bad mark_id '${markId}'`);
  const fileSha = sha256(text);
  const lines = text.split('\n');
  if (lines.length < 8) return { text, embedded: 0 }; // too small to mark honestly
  const seq = encodeMark(markId);
  const positions = markPositions(lines, markId, fileSha);
  const out = [...lines];
  for (const i of positions) {
    // append at end-of-line - invisible in renderers, preserved by copy-paste
    out[i] = out[i] + seq;
  }
  return { text: out.join('\n'), embedded: positions.length };
}

export function extractMark(text) {
  const marks = decodeMarks(text);
  return { marks, found: marks.length > 0 };
}

// ---- channel B: mark-free similarity -------------------------------------------------

// 12-char shingles, winnowed to every 5th hash - robust to reordering and
// light edits; the collusion fallback when marks are stripped.
function shingles(text, k = 12) {
  // Strip the mark alphabet before shingling: \s does not match ZW
  // chars, so a marked original would shingle differently from its
  // stripped copy - a leaker who removes marks would defeat BOTH
  // channels. Normalizing ZW out aligns channel B with what it must
  // catch (content identity), not byte identity.
  const norm = text.split('').filter((c) => !ZW_SET.has(c)).join('').replace(/\s+/g, ' ');
  const set = new Set();
  // step by 1: an odd-length edit flips window parity and a stride of 2
  // would miss every downstream shingle
  for (let i = 0; i + k <= norm.length; i++) {
    set.add(createHash('sha1').update(norm.slice(i, i + k)).digest().readBigUInt64LE());
  }
  return set;
}

export function similarity(a, b) {
  const A = shingles(a), B = shingles(b);
  if (!A.size || !B.size) return { score: 0, shared: 0 };
  let shared = 0;
  for (const s of A) if (B.has(s)) shared++;
  return { score: +(shared / Math.min(A.size, B.size)).toFixed(4), shared, shingles: A.size };
}

// ---- evidence registry --------------------------------------------------------------

function marksPath(root) { return join(root, 'state', 'marks.json'); }

export function loadMarks(root) {
  if (!existsSync(marksPath(root))) return { schema: 'marks/1.0', deliveries: [] };
  return JSON.parse(readFileSync(marksPath(root), 'utf8'));
}

// Record a delivery: mark_id -> recipient/file/clean hash. Stays HOME.
export function recordDelivery(root, { mark_id, serial, licensee_id, project_id, file, clean_sha256, content_b64 = null }) {
  const data = loadMarks(root);
  data.deliveries.push({
    mark_id, serial, licensee_id, project_id, file, clean_sha256,
    content_b64, at: new Date().toISOString(),
  });
  mkdirSync(join(root, 'state'), { recursive: true });
  writeFileSync(marksPath(root), JSON.stringify(data, null, 2) + '\n');
  return data.deliveries.length;
}

// ---- suspect check --------------------------------------------------------------------

// mun verify-suspect <file>: decode any surviving mark (identity answer),
// then similarity-score against the registry (collusion/stripped answer).
export function verifySuspect(root, suspectText) {
  const reg = loadMarks(root);
  const direct = extractMark(suspectText);
  const hits = [];
  for (const m of direct.marks) {
    const rec = reg.deliveries.find((d) => d.mark_id === m);
    hits.push({ mark_id: m, recipient: rec ? { serial: rec.serial, licensee_id: rec.licensee_id, file: rec.file, delivered_at: rec.at } : 'unregistered mark' });
  }
  const sims = [];
  for (const d of reg.deliveries) {
    if (!d.content_b64) continue;
    const orig = Buffer.from(d.content_b64, 'base64').toString('utf8');
    const s = similarity(suspectText, orig);
    if (s.score >= 0.5) sims.push({ file: d.file, licensee_id: d.licensee_id, serial: d.serial, score: s.score });
  }
  sims.sort((a, b) => b.score - a.score);
  return {
    marks_found: hits,
    similarity_matches: sims.slice(0, 5),
    verdict: hits.length ? 'marked-copy-identified'
      : sims.length ? `similarity-match:${sims[0].file}`
      : 'no-match',
  };
}
