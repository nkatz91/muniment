# Quittary

A local-first control plane for AI-assisted work. Quittary gives
projects a verified identity, tasks a bounded lifecycle, handoffs a
structured event log, threads a legitimate launch point, and you a
single dashboard that answers: what is happening, what is blocked, and
what should happen next.

No cloud. No telemetry. No dependencies beyond Node 22+.

## Try it — name a leaker in 90 seconds

```bash
npm install -g quittary
cd demo
qtr verify-suspect leaked-report.txt
```

The kit in [`demo/`](demo/DEMO.md) contains a real marked copy pulled from
a signed traveler — `verify-suspect` decodes its invisible watermark and
scores it against the delivery registry, naming the recipient it was
licensed to. Edit the file first; attribution survives.

## Why it exists

"New chat" is not a valid entry point for serious agent work. A fresh
thread knows nothing; a stale thread may be carrying the wrong project
entirely. Quittary replaces ad-hoc threads with launched threads:
every thread is created against a signed project perimeter, seeded with
the right context, watched for foreign content, and quarantined when
something doesn't belong.

## What it does

- **Verified project identity** - serialized project/task IDs, canonical
  roots, fail-closed wrong-directory rejection
- **Bounded task lifecycle** - pending/active/completed/blocked/
  decision/review/failed with explicit legal transitions (incl. rework)
- **Structured handoff events** - append-only JSONL, fsync'd, fixed
  fields only; no freeform text can leak into the record
- **Safe status summaries** - fixed English labels; refs, paths, and
  private IDs are never echoed
- **Context launchers** - per-project launch manifests, launch/resume
  packs, thread registry, suspect-context quarantine, master launcher
- **Durable supervisor** - file-backed watcher survives restarts,
  detects stale threads, refuses duplicate instances, backs off when idle
- **Signed scope perimeter** - Ed25519-signed manifests declaring
  allowed dirs/tools/models, network/paid flags, never-include rules
- **Tamper-evident audit** - hash-chained append-only log; edits and
  truncation break the chain detectably
- **Portable bundles** - signed, checksummed project bundles that move
  work between machines and agents; import verifies everything and
  clamps trust until the signer fingerprint is confirmed
- **Licensing stack** - serialized signed grants (rights, holders,
  expiry), checkout TTL, a cumulative-disclosure ledger that blocks
  piecemeal reconstruction, a per-worker trust ledger, client-bound
  AES-256-GCM payload sealing, and external audit-chain anchoring
- **Forensic watermarking** - licensed exports embed invisible
  per-recipient marks in every shipped file; `qtr verify-suspect <file>`
  decodes a surviving mark to name the recipient, or falls back to
  mark-free shingle similarity against the delivery registry - every
  copy is attributable, every leak provable
- **Dashboard** - read-only local web UI at http://127.0.0.1:4173

## Quick start

```powershell
# from the project root - qtr.mjs is the single entry point
node qtr.mjs init                 # seed registry + launcher + scope
node qtr.mjs demo                 # prove the closed loop
node qtr.mjs serve                # dashboard at http://127.0.0.1:4173
node qtr.mjs status               # what is happening / blocked / next
node qtr.mjs launch list          # master launcher view
node qtr.mjs test                 # full test suite
```

Send a licensed bundle to another machine:

```powershell
# sender                                        receiver
node qtr.mjs send out --licensee client-x --content --delivery-pub their-x25519.pub
# -> Quittary.qtb.json + signer.pub.pem + pin instructions
#                                               node qtr-receive.mjs Quittary.qtb.json target \
#                                                 --pin <key_id> --pubkey signer.pub.pem
#                                               node qtr-receive.mjs Quittary.qtb.json target \
#                                                 --confirm --delivery-key my-x25519.pem
```

Or run `Quittary.ps1` for the guided first-run. See
`docs/live-testing.md` for the full tester runbook.

## Access + run policy

Five-level clearance (`viewer < operator < admin < master < owner`) plus
grantable capabilities. `admin` is project-scoped; `master` is global;
`owner` is the tree root and sole granter of master.

```powershell
node qtr.mjs tree roster                          # seats: humans used vs plan cap
node qtr.mjs tree invite <id> -c viewer --projects a -u nate -p <pw>
node qtr.mjs tree grant <id> --cap invite-users --project a -u nate -p <pw>
node qtr.mjs tree master <id> --acknowledge-master -u nate -p <pw>
node qtr.mjs tree remove <id> -u nate -p <pw>     # tombstone, audit survives
node qtr.mjs locker list|declare|request|decide|checkout -u u -p <pw>
node qtr.mjs comment add|moderate|queue ...       # hand-in moderation queue
node qtr.mjs changelog view|download|retention|sweep -u u -p <pw>
node qtr.mjs perf report <user>|team -u u -p <pw> # manager-only
node qtr.mjs scope policy --project a --mode auto-skip --skip decision,review
node qtr.mjs scope deliverables --project a --file deliverables.json
node qtr.mjs run <project> -u u -p <pw>           # bounded coordinator pass
node qtr.mjs hand-in <task> --completed --comment "..." --request-tool <id>
```

Design: `docs/design-access-and-run-policy.md`. Exports anonymize human
identity automatically - travelers carry role labels + `orig_hash`
commitments, never names.

## Layout

```
qtr.mjs  the CLI - single entry point for everything
src/    core modules (identity, events, status, coordinator, launcher,
        watcher, scope, audit, bundle, license, disclosure, trust,
        seal, anchor, serve, view, isolation, metrics)
dist/   standalone zero-dep tools: qtr-receive, qtr-verify, qtr-probe
state/  live project state (registry, events, launcher, scope, audit,
        keys/) - keys never leave this directory, and it is gitignored
tests/  node:test suites, synthetic fixtures only
scripts/ init-state, demo-loop
docs/   design specs + live-testing runbook
research/ competitive landscape dossier
reviews/ Gemini checkpoint packets + verdicts
metrics/ append-only experiment ledger
provenance/ imports.json - Steel Trap-derived components (none)
```

## Boundaries

- Everything is local files + Node builtins. No network, no installs.
- Steel Trap (`C:\Games\vodka-run\agent-bridge`) is never read, imported,
  or depended on at runtime; `src/qtr-isolation.mjs` enforces this.
- Secrets never enter bundles, events, manifests, or metrics. The audit
  chain and signature checks fail closed.

## Status

Gates G0-G8 implemented and test-verified (68/68). G9 packaging: this
README + first-run; external validation pending.

## License

Quittary is **source-available**, not open source.

- **`src/` and everything else: Business Source License 1.1** — read,
  audit, modify, and evaluate freely; production use requires a
  commercial license (or falls under the Additional Use Grant, which
  covers deliverable *recipients* and evaluation). Each release
  converts to Apache 2.0 two years after publication. See `LICENSE`.
- **`dist/` (the recipient tools): Apache 2.0** — anyone who receives a
  protected deliverable may use, copy, and distribute `qtr-receive`,
  `qtr-verify`, `qtr-probe`, and `qtr-sink` freely, forever.
  See `dist/LICENSE`.

In plain terms: you can verify everything we claim; you can't take the
toolkit and compete with it without a license.
