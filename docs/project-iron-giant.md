# Iron Giant - Project Description

Owner: Nate (head admin). Root: C:\Games\vodka-run\iron-giant.
Class: local-first agent control plane / context-portability product.

## Mission

Prove a Devin-led production loop can ship a marketable product with no
ChatGPT/Codex in execution or review: verified project identity, bounded
task lifecycle, structured handoffs, context launchers, durable
supervision, signed perimeters, tamper-evident audit, portable bundles,
and an admin dashboard for trees of projects.

## Users and roles

- nate - head admin (human)
- devin-local - builder (model)
- gemini-checkpoint - reviewer (model, pending tree enrollment)

## Power tools (declared, locker v1)

- shell - required - local command execution
- browser - optional - dashboard preview only
- network-read - optional - research only, gated per session

## Key files

- src/*.mjs - core modules (12)
- state/ - live state; state/keys/ never leaves this machine
- docs/ - specs (context-launchers, admin-tree, this file)
- research/ - competitive dossier
- reviews/ - Gemini checkpoint packets + verdicts
- exports/ - signed bundles
- tests/ - 102 node:test cases

## Current status

Gates G0-G8 verified. Admin tree, checkout, and continuity saver under
active build. Second-machine import proven end-to-end on real hardware
(ComPueTor): signed bundle -> untrusted channel -> pin -> confirm ->
restore -> recovery report -> context verify (INTACT) -> workability
probe (WORKABLE).

## Licensing stack (G14-G19)

The ownership layer, all tested:

- **G14 serialized grants** (`giant-license.mjs`) - signed license
  records: licensor key, licensee (id + key + optional delivery pubkey),
  rights (`use`/`work`/`export`/`redistribute`), max_holders, serial,
  expiry. Grants travel inside bundles; `--confirm` records acceptance
  into the far side's audit chain (countersignature-equivalent).
  Re-export from a licensed copy refuses without `redistribute`.
- **G15 checkout TTL** - `igc_` tokens expire; `verifyCheckout` fails
  closed; `sweepExpiredCheckouts` auto-releases holds and audits.
- **G16 cumulative-disclosure ledger** (`giant-disclosure.mjs`) - the
  union of every path a worker has ever been served, across all
  checkouts. Checkout refuses when cumulative coverage would cross the
  project's `disclosure_cap` fraction of the manifest - piecemeal
  reconstruction of proprietary structure is blocked and audited.
- **G17 trust ledger** (`giant-trust.mjs`) - per-worker verdict history
  (clean/drifted/denied/disclosure-denied), weighted score, bands
  (trusted/watched/untrusted), surfaced per-user on the dashboard API.
- **G18 client-bound encryption** (`giant-seal.mjs`) - bundle `contents`
  sealed to the licensee's X25519 delivery key (ephemeral ECDH ->
  HKDF-SHA256 -> AES-256-GCM). A forwarded bundle is ciphertext; resale
  collapses to handing over your own private key.
- **G19 external anchoring** (`giant-anchor.mjs`) - signed attestations
  of the audit chain head, publishable to any HTTP sink. Rewritten or
  truncated history fails `verifyAnchor` - non-repudiable grant history.

Honest boundary: the stack governs the product's cooperation and makes
violations attributable; it cannot physically stop a party holding
plaintext. `max_holders` is declared on grants; concurrent-holder
enforcement requires a shared registry (future work).
