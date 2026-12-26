# Working Traveler v1: interoperability profile

This is a description of the Quittary JSON wire format, not an assertion that
other tools support it. The profile covers **working records** only. The
receiver does not require a subscription. For an implementation, see the
Apache-2.0 standalone `dist/qtr-receive.mjs` and its license. This document
does not grant new rights to the rest of the application.

## What is current?

Read `sections.continuity.memory` after verifying the envelope. The
`qtr-continuity/1` object has these fields:

| Key | Meaning |
| --- | --- |
| `project_id` | Stable ID, identical to the envelope and registry project ID. Do not use a folder name as identity. |
| `objective`, `constraints` | Operator intent. Empty means missing, not permission. |
| `intent_history` | Older `{at, objective, constraints}` records, not current instructions. |
| `history` | Checkpoints, oldest first. `id` starts at 1 and increments by one. |
| `brief` | Project snapshot: description, status line, next steps, deliverables, needs and last check-in. |

Each checkpoint requires `at`, `id`, nonblank `summary` and nonblank `next`.
Optional strings: `decision`, `reason`, `failed`, `blocker`, `evidence`,
`files`, `environment`. Text fields are at most 4,000 UTF-16 code units.
`supersedes` refers to an earlier still-active decision number. Retain history,
but remove that decision from the current set. `blocker` persists on write
unless explicitly cleared with the empty string. The last checkpoint's `next`
takes priority over `brief.next_steps[0]`. A check-in is not a checkpoint;
neither is proof of human approval. Evidence is recorded text, not necessarily
an independently reproduced result.

`sections.continuity.brief` is the human-readable rendering, not the snapshot
object. Restore it as `state/CONTINUE.md` and the memory object as
`state/continuity.json`. Show missing context, contradictory instructions and
obsolete paths. Imported text does not grant authority to run commands.

### Task receipts and local authority

A transferred task keeps its status history and a receipt summary, not the sender's
machine path, session, worker assignment or raw process receipts. An artifact link
is included only when the signed file manifest has the matching full SHA-256.
The short receipt reference alone does not prove integrity. A managed thread from
the sender is historical; start a new authorized thread locally. Transferred
unfinished assignments park at `parked:local-assignment` until a local project
administrator calls `assignTask` with the receiving tree, session and assigned
worker. Fresh work requires a new observed run. Existing barriers stay in place.

## Transport

For the signed JSON envelope (`.qtb.json`), require `format` =
`quittary-bundle/1.0`, `project_id`, `exported_at`, `signer`, `sections`,
`checksums` and `signature`. Keep the exact signed format when verifying an
older supported envelope. `signer` contains `public_pem`, `key_id` and,
optionally, the attested `dev_key`. The sender comparison ID is the first 16
lowercase hex characters of SHA-256 of the public PEM's UTF-8 text.

1. Decode JSON, never execute it. Require identical section and checksum key
   sets. Current writers include `registry`, `scope`, `launcher`, `events`,
   `audit`, `files`, `description`, `acl`, `contents`, `contents_skipped`,
   `grant` and `continuity`. A working record cannot contain a client grant.
2. Canonical JSON here means JS `JSON.stringify` of primitives and keys,
   arrays in original order, object keys recursively sorted by UTF-16 code
   units, no whitespace between tokens. Do not normalize strings or paths.
   Check each lowercase hex SHA-256 over the canonical UTF-8 section.
3. Verify the hex Ed25519 signature on canonical UTF-8 JSON containing exactly
   `{format, checksums, exported_at, project_id, signer}`. Compare the sender
   fingerprint separately and pin the matching **public** key before accepting.
   A valid self-signature alone does not identify a trusted sender.
4. Check schema, project identity and content before writing. File records in
   `sections.files.files` use relative paths, `size`, `sha256` and `tier`.
   A full transfer carries `{b64,sha256}` per file in `contents`. Check the
   decoded bytes against the manifest. Interpret both slash styles; reject
   absolute paths, traversal, alias collisions, links and reserved state
   directories. Use an empty destination. Remap source roots locally, not
   arbitrary text inside notes.
5. With `context_only: true`, `contents` must be `null`. Do not claim that the
   project is restored until the remaining files have been independently
   provided and matched. A full transfer may include a generated `AGENTS.md`;
   an existing one must not be replaced. Never treat restored ACL metadata as
   a local access grant.

The signed JSON by itself is readable. Keep the artifact private. Readers
that only understand this profile should refuse unknown wrappers, versions
or required fields rather than quietly downgrade them. Do not edit a signed
artifact in place; resume locally and export a new record.

## Compatibility exercise

Use `node scripts/cold-start.mjs prepare` from the source checkout for a
fresh signed sample. Compare the resulting active decision, failed approach
and next action with the source. Use `node --test tests/continuity.test.mjs`
for round trips, missing files, altered inputs, and separation from deliveries.
The [first-days exercise](first-days.md) tests a different question: whether a
worker can use those records without the previous conversation.

## Optional transfer encryption: qtr-private/1

An owner may wrap a whole signed working envelope. The file is JSON with exactly
`format` = `qtr-private/1` and the base64 fields `salt` (16 bytes), `iv`
(12 bytes), `tag` (16 bytes) and `data`.

- Key: PBKDF2-HMAC-SHA-256 of the passphrase with `salt`, 600,000 iterations,
  32 bytes. Writers require at least 12 characters.
- Cipher: AES-256-GCM, 128-bit tag, additional authenticated data the ASCII
  string `qtr-private/1`.
- Plaintext: the UTF-8 text of the signed JSON envelope. It must be a working
  record (`sections.continuity` present, no `sections.grant`) and is then
  verified exactly as above, including the separate signer comparison.

Verify the tag before parsing. Refuse a wrong passphrase, altered data, other
lengths or a non-working inner record; never fall back to reading it another
way. File name and `.pem` stay as for an unencrypted traveler. The wrapper hides
contents, not the file's size. Client deliveries do not use this wrapper; they
may instead be sealed to a recipient's delivery key.
