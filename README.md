# <img src="brand/quittary-kofi.png" width="48" alt=""> Quittary

> [!TIP]
> **[Quittary 0.3.5](https://github.com/quittary/quittary/releases/tag/v0.3.5)** keeps plan notices in Usage, separate from project alerts. [Update an existing workspace](https://quittary.com/travelers#update).
> Connecting a project is a separate choice. Upgrading does not remove existing global connections.
> [MCP setup and limits](https://github.com/quittary/quittary/blob/v0.3.5/docs/mcp.md) · [Reporting choices](https://quittary.com/privacy#waves)

**Your chat ends. Your project continues.**

Quittary is a local dashboard and CLI for handing off work between AI chats,
tools and computers. Save a checkpoint with the decision, what failed and the
next step. A **Traveler** is the signed, portable record you can take with you.
Quittary keeps what you record, not a transcript of your chats.

[Try a handoff in your browser](https://quittary.com/travelers#demo) · [Quickstart](#start-locally) · [All releases](https://github.com/quittary/quittary/releases) · [Report an issue](https://github.com/quittary/quittary/issues)

## What the next chat gets

A printer reports two copies, then four on retry. Should the invoice say two,
four or six? The files show both events. The Traveler records the decision:
bill the first receipt, match by printer **and** ticket ID, and add a failing
retry test before editing the code.

![Print queue example showing the last checkpoint, next step and Copy agent brief action](brand/ko-fi/01-resume.png)

[See the decision history](brand/ko-fi/02-decisions.png) · [See the transfer options](brand/ko-fi/03-traveler.png)

## Update an existing workspace

Already have projects? Save drafts, back up your original workspace (including `state` and `metrics`) and project folders. **Do not run init again.**

**Running 0.3.4?** Sign in as the local owner. Select **Check for updates**, then **Install update**. Save drafts, stop the old dashboard and open the new launcher. Keep the previous shortcut for rollback.

**Manual update or older dashboard:** Stop Quittary. With Node.js 22+ and npm, open a terminal in your original workspace and run the following (on Windows, use `npx.cmd` instead of `npx`):

```sh
npx --prefix . --ignore-scripts quittary@0.3.5 serve --existing --open
```

Keep using the new command or update your shortcut. For a custom port, append `--port` and the original port number. Check your project list and latest checkpoint. To roll back, stop it and use your previous launcher in the same folder.

If the workspace itself is a Quittary source checkout, use the launcher from a separate verified installation. Check the displayed version before resuming work.

Coming from 0.3.3 or earlier? Use the command above once in your original workspace. Sign in as owner at 127.0.0.1, select **Check for updates**, then **Install a local copy**. Future versions offer **Install update**. Save the launcher path, stop the old dashboard and open the new launcher. Keep Node and npm installed. On Windows, look for the new Quittary version on your desktop. Your old shortcut stays in place.

## Start locally

Start in a **new, empty folder**, outside any existing project. You need
Node.js 22+ with npm ([nodejs.org](https://nodejs.org/en/download)).
In Windows PowerShell, use `npx.cmd` in place of `npx` in terminal examples.

Use a lowercase local username such as `alex` and a password of at least eight
characters during setup. Two-factor sign-in is optional. Set up once:

```text
npx quittary@0.3.5 init
```

Then open the dashboard from the same folder. Ctrl+C stops it; to come back
later, run only this command:

```text
npx quittary@0.3.5 serve --open
```

In the dashboard, choose **Try an example**, then **Copy agent brief**. Review
it before pasting it into a new chat, or point a local agent at
`state/CONTINUE.md`.

Already set up with the desktop installer? Keep using your original workspace;
don't initialize it again. To try a separate CLI example in the folder you
just initialized, stop the dashboard first:

```text
npx quittary@0.3.5 intent --objective "Ship the parser" --constraints "no paid APIs"
npx quittary@0.3.5 checkpoint --summary "Tokenizer passes" --next "Handle nested blocks"
npx quittary@0.3.5 resume
npx quittary@0.3.5 travel parser.qtb.json
```

From a source checkout, use `node <path-to-this-clone>/qtr.mjs` instead of
`npx quittary@0.3.5` (shown as `qtr` below).

Walkthrough and limits: [docs/continuity.md](docs/continuity.md). The working
traveler is private: **signed by default, readable by anyone holding it unless
you add `--encrypt`**. Copies you send to clients are separate exports and never
include working memory.

## Why I built it

Working as an electrician in old houses taught me to appreciate whoever
labeled the breakers. I wanted to leave the next person working on my project
something just as useful, even when that person was me a week later.
[Read Nate's story](https://quittary.com/about).

## What shipped

- **[v0.3.5 - Clearer project alerts](https://github.com/quittary/quittary/releases/tag/v0.3.5)** - Unverified legacy purchases no longer set local limits. Confirmed plan details remain in Usage.
- **[v0.3.4 - Install from the dashboard](https://github.com/quittary/quittary/releases/tag/v0.3.4)** - Check for updates as the local workspace owner and confirm Install update to create a separate launcher and a verified backup. On Windows, look for the new Quittary version on your desktop. Your old shortcut stays in place.
- **[v0.3.3 - Dashboard updates](https://github.com/quittary/quittary/releases/tag/v0.3.3)** - Live file progress, scope review prompts and a manual update check.
- **[v0.3.2 · Evidence-backed handoffs](https://github.com/quittary/quittary/releases/tag/v0.3.2)** — See what ran, what was delivered and what still needs acceptance. Inspect MCP tools without a project, or approve a workspace read in the local dashboard. [Try the guide](https://github.com/quittary/quittary/blob/v0.3.2/docs/mcp.md).
- **[v0.3.1 · Personal dashboards](https://github.com/quittary/quittary/releases/tag/v0.3.1)** — Project-scoped views and optional, inspectable usage reporting. [See what gets sent](https://quittary.com/privacy#waves).
- **[v0.3.0 · MCP](https://github.com/quittary/quittary/releases/tag/v0.3.0)** — A compatible assistant can read the goal, constraints, decisions, failed attempts and next step for one saved project. [Set up MCP](https://quittary.dev/mcp).
- **[v0.2.0 · Working Travelers](https://github.com/quittary/quittary/releases/tag/v0.2.0)** — Move your project record between computers, with optional files and encryption.


## Roadmap

- **Prototype:** draft a recovery plan from selected documents for you to review.
- **Planned:** brainstorming, planning costs and dependencies, and flagging
  changes in scope for human review.

## Connect an assistant with MCP

`qtr mcp` offers a project-free catalog over stdio. Listing tools grants no
project access. `qtr mcp --dashboard <port>` can request a time-limited read
through the local dashboard. It requires an enrolled folder, a trusted client
that reports one MCP Root, and owner approval. [Setup and limits](docs/mcp.md).

For explicit access to one saved project without dashboard mediation, use
Node.js 22+ and a **workspace-only** MCP configuration, never a global entry:

```text
npx --yes quittary@0.3.5 mcp --project /absolute/path/to/project
```

Use `--intake` instead of `--project` to review screened documents in a
folder without saved context. Both modes are read-only by default. Your
client may send the results to its provider. An advisory pause flags a
possible change of course; it does not stop a process or grant permission.
[Setup, tools and privacy](https://quittary.dev/mcp).

## Support and licensing

Local use of your own projects is free, including commercial work. You can
[support Quittary on Ko-fi](https://ko-fi.com/quittary) with an optional tip.
Tips do not grant a license. New paid plans are paused; existing Pro and
Team licenses are honored. Licensed client deliveries, portfolio reporting and
shared multi-person use still need a license. See [License](#license).

## How it works

Quittary includes a local-first control plane for AI-assisted work: verified
project identity, a bounded task lifecycle, a structured event log, launched
threads and a dashboard that answers what is happening, what is blocked, and
what should happen next.

No cloud account. Usage reporting is off by default. No dependencies beyond
Node 22+.
[Optional usage reporting](docs/mcp.md#one-wave) can send a single MCP
resume report or one empty request per supported event until you opt out.
Neither mode sends project contents. CLI and MCP preferences apply across
projects for the current operating system account. Dashboard reporting is
limited to the sole human owner of a single-person workspace.
Network use happens only when you ask for it: installing, activating or
re-checking a purchase, publishing an anchor or grant to a registry, hosting a
client delivery for pickup, the optional planner backend or usage reporting you
explicitly opted in to.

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

## Project boundaries

A fresh chat knows nothing about the project, and a stale one may be carrying
the wrong one. For threads you launch through Quittary, each is created against
a signed project perimeter and seeded with its context, and it can be
quarantined when something does not belong. It does not control chats you start
elsewhere.

## What it does

- **Verified project identity** - serialized project/task IDs, canonical
  roots, fail-closed wrong-directory rejection
- **Bounded task lifecycle** - `pending -> assigned -> executing -> delivered -> verified -> accepted`, plus `blocked`, `decision`, and `failed` barriers (with explicit legal transitions including rework). Execution requires an observed local run; delivery requires a project-local artifact and computed SHA-256; verification requires a distinct authenticated verifier; acceptance requires explicit designated authority (no auto-accept). Historic `active`, `review`, and `completed` records remain readable without rewriting or inventing evidence.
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
node qtr.mjs demo                 # disposable synthetic demo (stops at verified; never writes caller state)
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
grantable capabilities. Non-admin project access requires explicit project
assignment — clearance filters content tiers and operation scope, and never
substitutes for assignment. `admin` is project-scoped; `master` is global;
`owner` is the tree root and sole granter of master.

```powershell
node qtr.mjs tree roster                          # seats: humans used vs plan cap
node qtr.mjs tree invite <id> -c viewer --projects a -u nate -p <pw>
node qtr.mjs tree grant <id> --cap invite-users --project a -u nate -p <pw>
node qtr.mjs tree master <id> --acknowledge-master -u nate -p <pw>
node qtr.mjs tree remove <id> -u nate -p <pw>     # tombstone, audit survives
node qtr.mjs locker list|declare|request|decide|checkout -u u -p <pw>
node qtr.mjs locker recommend request.json        # read-only agent/engine match
node qtr.mjs comment add|moderate|queue ...       # hand-in moderation queue
node qtr.mjs changelog view|download|retention|sweep -u u -p <pw>
node qtr.mjs perf report <user>|team -u u -p <pw> # manager-only
node qtr.mjs scope policy --project a --mode auto-skip --skip decision
node qtr.mjs scope deliverables --project a --file deliverables.json
node qtr.mjs run <project> -u u -p <pw>           # bounded coordinator pass (never auto-accepts)
node qtr.mjs hand-in <task> --project <id> --blocked --comment "waiting on spec" --request-tool <id> -u <user> -p <pw>
```

Task lifecycle & CLI limits: `qtr hand-in` requires `--project <id>` (or infers
only when the caller has a single explicitly assigned project), reports barrier
outcomes (`--blocked`, `--decision`, `--failed`), and refuses direct
`--completed` without verified evidence; `run_policy` never auto-accepts delivered or verified work. Full
evidence-backed execution, delivery, independent verification, and authority
acceptance are exposed through the `src/qtr-coordinator.mjs` module API
(`assignTask`, `startExecution`, `deliverTask`, `verifyDelivery`, `acceptTask`,
`reviewVerdict`) rather than dedicated CLI subcommands. Historic `active`,
`review`, and `completed` records remain readable as-is without inventing
evidence.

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

- Project records are local files. Setup scripts may download Node.js. npm
  may fetch Quittary. Checking for updates contacts npm; confirming an install
  downloads the app and backs up workspace state and metrics locally. Keep
  backups private: they can contain keys. Back up project folders separately.
  [Network use and optional reporting](https://quittary.com/privacy).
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
