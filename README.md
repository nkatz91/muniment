# Quittary

**Give your project a memory of its own.**

Switch agents, close a chat, or move to another computer. A **Traveler** carries
what you record: your objective, decisions, failed attempts, evidence and the
next step. The next person or agent can start from `state/CONTINUE.md` without
the previous conversation. Quittary does not automatically capture every chat.

[Try a handoff](https://quittary.com/travelers#demo) | [Download Quittary](https://quittary.com/travelers#download) | [First days](docs/first-days.md) | [Release notes](https://github.com/quittary/quittary/releases/tag/v0.2.0)

## Start locally

The desktop installer opens a local dashboard. Choose **Try an example** to
see how a decision changes what the next agent should do. No cloud account
or subscription is needed for individual local use.

For the CLI, install with `npm install -g quittary@0.2.0` (Node.js 22+). From
a source checkout, use `node <path-to-this-clone>/qtr.mjs` instead of `qtr`.
In a fresh project folder:

```powershell
qtr init
qtr intent --objective "Ship the parser" --constraints "no paid APIs"
qtr checkpoint --summary "Tokenizer passes" --next "Handle nested blocks"
qtr resume
qtr travel parser.qtb.json        # then: qtr receive, qtr resume
```

Walkthrough and limits: [docs/continuity.md](docs/continuity.md). The working
traveler is private: **signed by default, readable by anyone holding it unless
you add `--encrypt`**. Copies you send to clients are separate exports and never
include working memory.

Local use of your own projects is free, including commercial work. Pro adds
licensed client deliveries and portfolio reporting; shared multi-person use is a
private pilot. See [License](#license).

Around that sits a local-first control plane for AI-assisted work: verified
project identity, a bounded task lifecycle, a structured event log, launched
threads and a dashboard that answers what is happening, what is blocked, and
what should happen next.

No cloud account. No background telemetry. No dependencies beyond Node 22+.
Network use happens only when you ask for it: installing, activating or
re-checking a purchase, publishing an anchor or grant to a registry, hosting a
client delivery for pickup, and the optional planner backend.

More: [first days](docs/first-days.md) · [editor hooks](docs/agent-hooks.md) ·
[traveler format](docs/traveler-format.md).

## Recipient marks: what they can and cannot show

```bash
cd demo
qtr verify-suspect leaked-report.txt
```

The kit in [`demo/`](demo/DEMO.md) holds a marked text copy;
`verify-suspect` decodes its zero-width mark against the local delivery
registry. Only UTF-8 `.txt` files in licensed exports are marked. Retyping or
normalizing the text removes the mark, and the similarity fallback is a lead to
investigate, not proof of who leaked it.

## Why it exists

A fresh chat knows nothing about the project, and a stale one may be carrying
the wrong one. For threads you launch through Quittary, each is created against
a signed project perimeter and seeded with its context, and it can be
quarantined when something does not belong. It does not control chats you start
elsewhere.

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
- **Recipient marks** - licensed exports embed an invisible per-recipient
  mark in UTF-8 `.txt` files; other files ship unmarked.
  `qtr verify-suspect <file>` decodes a surviving mark or reports similarity
  against the delivery registry
- **Dashboard** - local web UI at http://127.0.0.1:4173: continue a project,
  open a traveler, manage access, tools and budgets

## From a source checkout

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
```

## Boundaries

- Project data is local files, using Node builtins. Network use is limited to
  the explicit actions listed at the top; the installers download Node and the
  package when you run them.
- The application does not depend on any other local project.
- Exports refuse when the secret scanner flags something and leave out known
  key and environment files. Screening is best effort, not a guarantee. The audit
  chain and signature checks fail closed.

## License

Quittary is **source-available**, not open source.

- **`src/` and everything else: Business Source License 1.1** — read,
  audit, modify, and evaluate freely. The Additional Use Grant also covers one
  individual's local use for their own projects (commercial included) and
  deliverable *recipients*. Licensed client deliveries, portfolio reporting,
  shared multi-person workspaces and hosted services need a commercial license.
  Licenses are contractual, not metered. Each release converts to Apache 2.0
  two years after publication. See `LICENSE`.
- **`dist/` (the recipient tools): Apache 2.0** — anyone who receives a
  protected deliverable may use, copy, and distribute `qtr-receive`,
  `qtr-verify`, `qtr-probe`, and `qtr-sink` freely, forever.
  See `dist/LICENSE`.

In plain terms: you can verify everything we claim; you can't take the
toolkit and compete with it without a license.
