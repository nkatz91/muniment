# Iron Giant

A local-first control plane for AI-assisted work. Iron Giant gives
projects a verified identity, tasks a bounded lifecycle, handoffs a
structured event log, threads a legitimate launch point, and you a
single dashboard that answers: what is happening, what is blocked, and
what should happen next.

No cloud. No telemetry. No dependencies beyond Node 22+.

## Why it exists

"New chat" is not a valid entry point for serious agent work. A fresh
thread knows nothing; a stale thread may be carrying the wrong project
entirely. Iron Giant replaces ad-hoc threads with launched threads:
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
- **Dashboard** - read-only local web UI at http://127.0.0.1:4173

## Quick start

```powershell
# from the project root
node scripts/init-state.mjs          # seed registry + launcher + scope
node scripts/demo-loop.mjs           # prove the closed loop
node src/giant-serve.mjs             # dashboard at http://127.0.0.1:4173
node src/giant-launch.mjs list       # master launcher view
node --test tests/*.test.mjs         # full test suite
```

Or run `iron-giant.ps1` for the guided first-run.

## Layout

```
src/    core modules (identity, events, status, coordinator, launcher,
        watcher, scope, audit, bundle, serve, view, isolation, metrics)
state/  live project state (registry, events, launcher, scope, audit,
        keys/) - keys never leave this directory
tests/  node:test suites, synthetic fixtures only
scripts/ init-state, demo-loop
docs/   design specs (context-launchers.md)
research/ competitive landscape dossier
reviews/ Gemini checkpoint packets + verdicts
metrics/ append-only experiment ledger
provenance/ imports.json - Steel Trap-derived components (none)
```

## Boundaries

- Everything is local files + Node builtins. No network, no installs.
- Steel Trap (`C:\Games\vodka-run\agent-bridge`) is never read, imported,
  or depended on at runtime; `src/giant-isolation.mjs` enforces this.
- Secrets never enter bundles, events, manifests, or metrics. The audit
  chain and signature checks fail closed.

## Status

Gates G0-G8 implemented and test-verified (68/68). G9 packaging: this
README + first-run; external validation pending.
