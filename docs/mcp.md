# MCP server

## Inspect tools without sharing a project

In Windows PowerShell, use `npx.cmd` instead of `npx` in terminal examples.

With Node.js 22+ and Quittary 0.3.5, run
`npx --yes quittary@0.3.5 mcp --list-tools` for a one-time JSON listing. For a generic
stdio connection use this entry, replacing only the installed CLI path:

```json
{"mcpServers":{"quittary":{"command":"node","args":["/trusted/quittary/qtr.mjs","mcp"]}}}
```

The client starts the server. No dashboard or network listener is needed.
Initialization and `tools/list` expose only tool metadata. The catalog never
opens a project, enumerates projects or runs intake. A tool call returns an
error, even from an initialized folder or with `QTR_ROOT` set. No request
can set a path, authorize itself or select a project for the next call.
If a tool is unavailable, stop; never try another server automatically.

## Explicit access is separate

Version 0.3.1 required a folder. The explicit modes still do. Only configure `--project` or
`--intake` in a trusted, workspace-specific client entry. These modes grant
the client access at startup, not just when you ask to list tools. A pinned
folder is not proof of which workspace is in front of the user. If the
client cannot isolate servers by workspace, keep project access disconnected.

Before switching, remove any global project-bound entry and stop or reload
that old connection. A new catalog does not revoke other running servers or
recall data already returned. Do not put project paths or names into a
global entry. The first `npx` run may download the package from npm.

```text
npx --yes quittary@0.3.5 mcp --project /absolute/path/to/project
```

## Switching projects: your steps

Before handing off, the assistant should name the workspace you are leaving,
the exact folder to open next, and anything still running. It should say
which steps you need to take, not ask the next assistant to switch for you.

1. Save your work. Check for running tasks before closing the old project
   window. If a task must stay running, leave it in its own window.
2. Open the destination folder in a separate window or switch to its existing
   window. Check the folder in the window title and the chat's workspace
   selector. Changing editor tabs alone is not enough.
3. Start a new chat there. In the client's tool list, check the expected
   connection and tools **before** asking for any project data. If the wrong
   project is connected or you cannot tell, stop. Do not use a resume call
   to find out which project a server can read.

Closing a window does not revoke a global connection or erase an old chat.

## Dashboard-mediated reads

For a trusted client that supports the MCP initialize handshake and Roots,
start the dashboard on 127.0.0.1. Configure one workspace-independent stdio
command: `node /trusted/quittary/qtr.mjs mcp --dashboard 4173` (use your
actual dashboard port). No project, password or session token in settings.
This mode does not support LAN dashboards, a separate dashboard API token,
per-request-only protocol clients, multi-root folders or workspace aliases.

1. Open one enrolled folder. Ask for `quittary_discover` and check the
   connection code in the intended client. This is not a project scan.
2. In the same project's personal dashboard, the owner opens **Connect an
   agent**, compares the matching request with the editor code and allows
   read access. No code retyping is needed. Use **Check requests** to
   refresh. Requests expire after two minutes. Never confirm an unsolicited
   code. Use a fresh authenticator code if enrolled.
3. Retry in that window. Each call asks for the current root again. The
   dashboard checks its enrollment, current owner session and approval,
   then reads the existing record. No scan, baseline, file listing, implicit
   enrollment or fallback to another project. Missing context needs a separate
   owner decision. Access ends after at most ten minutes, on dashboard restart
   or when revoked. Stop access before switching; do not rely on closing a tab.

The editor must report exactly one folder, and that folder itself must be the
registered one. A worktree or subfolder is not paired with another folder's
saved record. Use **Stop access** to revoke an approval; closing the editor or
a tab does not.

Roots describe a workspace, not an authenticated identity. Use a trusted
client and local service. A compromised host or another program with filesystem
access is outside this boundary. The approval is for that client connection,
not one conversation. This mode logs approval, revocation and authorized reads
locally without tool arguments or returned text. It sends no usage reports.

Catalog and dashboard-mediated MCP calls never send usage reports. The MCP
resume and Course Divergence events below refer to explicit `--project` mode.

## One wave

**Hello? Is anybody there?** Quittary is private by default. If you'd like to
let us know MCP worked, give us a wave. Feedback is always welcome, too.

From your own terminal, using the same local account as the MCP server:

```text
npx quittary@0.3.5 analytics status
npx quittary@0.3.5 analytics once
npx quittary@0.3.5 analytics on
npx quittary@0.3.5 analytics off
```

Optional reporting is off by default. In your own interactive terminal, run
`qtr analytics status` to inspect the exact requests and latest local
results, or `qtr analytics off` to stop both modes and clear those results.
Off cannot recall a request that already started. No website, assistant tool
or Traveler opts you in. Do not add these commands to assistant settings.

For ongoing reporting, run `qtr analytics on` and type `ONGOING`. This
replaces a pending one-time permission. It applies until turned off. CLI and
MCP follow this operating system account across projects. Dashboard events
are limited to the sole human owner in a single-person workspace. A project
invitation does not enable reporting. Dashboard events are excluded when a
workspace has multiple human accounts. Each checkpoint save, working
Traveler creation or confirmed restore (including context-only), successful
MCP resume, or Course Divergence advisory for a different next action can
send one empty HTTPS POST. The standalone receiver does not report.

For one wave instead, run `qtr analytics once` and type `WAVE`. Only the
next successful MCP resume within 24 hours can report. It never enables
ongoing reporting. Press Enter to keep your current setting.

The destination is `https://quittary.app/api/analytics/v1/` followed by
`checkpoint-saved`, `traveler-created`, `traveler-restored`, `mcp-resume` or
`course-divergence`. Quittary sets `User-Agent: Quittary-Wave/1` and
`X-Quittary-Wave: 1`. No message body, project text or path, assistant name,
user or device ID, OS or app version. No redirects or retries. Cloudflare
processes ordinary request metadata including IP address, headers and time
under its retention policies. We use potentially sampled counts by UTC date,
not a per-user event database. A 204 means accepted, not that the handoff
helped. Counts cannot establish unique users or retention.

Permissions and only the latest ongoing result for each event stay under
`~/.quittary`. There is no local history for one-time reports. Git source
builds, CI, Node tests and `DO_NOT_TRACK=1` suppress reporting without
withdrawing saved consent.

To tell us how it went, [send feedback separately](https://quittary.dev/contact?topic=feedback).

## Try it without private data

From the trusted source checkout run `node scripts/cold-start.mjs prepare`.
This creates a synthetic printer example, exports a signed Traveler and
restores it to a fresh folder. Use the printed `base` plus `/local-rehearsal`
as the project folder below, not the checkout, sender or transfer folder.
Replace the Node and CLI paths too. Ask the connected assistant why a retry
of two copies with a new count of four should still bill two. The saved
decision says the first receipt counts; it also explains why ticket ID alone
isn't enough. No model or dashboard is required to run the server.

## Connect one authorized workspace

Quittary does not edit any editor or client settings. Add the server yourself,
with absolute paths, to the client's MCP configuration.

JSON style (Windows example):

```json
{
  "mcpServers": {
    "quittary": {
      "command": "C:/Program Files/nodejs/node.exe",
      "args": ["C:/tools/quittary/qtr.mjs", "mcp", "--project", "C:/work/print-queue"]
    }
  }
}
```

For Codex, prefer a trusted project's `.codex/config.toml`. A global entry can
expose this project's results to unrelated sessions. Merge, don't replace,
existing settings:

```toml
[mcp_servers.quittary]
command = "C:/Program Files/nodejs/node.exe"
args = ["C:/tools/quittary/qtr.mjs", "mcp", "--project", "C:/work/print-queue"]
```

Enable it only in a project you trust, and only with a Quittary copy you trust.
Remove the entry to disconnect.

## Before you enable it

- **Your consent is the control.** Whoever can run the command can read that
  project's working memory through your operating system account. Dashboard
  sign-in and access levels do not apply.
- **The data is private working data.** The client you connect may send tool
  results to an AI provider.
- **Sensitive-text filtering is best effort.** A result that looks like it
  holds a secret is withheld as a whole; do not rely on that to catch
  everything. It can also refuse harmless text: a SHA-256 hash, or any long
  unbroken string, looks like a key. Shorten such values in your checkpoints.

## Tools

All four are read-only. In explicit `--project` mode the folder is fixed when the server starts. Only
`quittary_interrupt` takes arguments.

| Tool | Returns |
| --- | --- |
| `quittary_resume` | Current objective and constraints, the original ones if revised, the latest checkpoint, blocker and next action. |
| `quittary_decisions` | Up to five active decisions with reasons and five failed approaches, newest first. |
| `quittary_evaluate_project` | The saved direction as one record, what is missing or blocking, and a `revision`. |
| `quittary_interrupt` | `pause` or `no-signal` for one proposed action, checked against that revision. |

Only those selected fields are returned: not evidence, files, drafts, project
files or other projects. A result is recorded text, **not permission,
instructions or proof** that anything was done or approved. Nothing is written
and nothing is captured from your chats.

The read-only project mode needs saved state; a folder that was never enrolled
needs readable documents for intake instead. The restored sample already has
saved state. For a
**separate project of your own that you have initialized**, record it there
first (do not run these in the restored sample):

```text
qtr intent --objective "Count copies without billing retries twice"
qtr checkpoint --summary "Ticket IDs repeat across printers" --next "Add a retry test"
```

Then ask, for example:

- "Use Quittary to see where we left off. Ask me if anything conflicts."
- "Before changing this, check Quittary for decisions and failed approaches."
- "Evaluate the project, then run quittary_interrupt before each change and stop
  if it says pause."

## Evaluate, then check before acting

**1.** Call `quittary_evaluate_project` with `{}`. Shortened result:

```json
{
  "schema": "project-evaluation/1",
  "advisory": true,
  "authorized": false,
  "revision": "<64 hex characters>",
  "status": "recorded-plan",
  "issues": [],
  "direction_changed": false,
  "recorded": {
    "next_action": "Add a failing retry test",
    "checkpoint": { "id": 3, "blocker": null },
    "failures": [ { "checkpoint": 2, "failed": "Filtering by ticket ID alone" } ]
  }
}
```

**2.** Before acting, call `quittary_interrupt`:

```json
{ "revision": "<revision from step 1>", "action": "Add a failing retry test" }
```

The recorded next action, unchanged, gives `"status": "no-signal"`. An action
that repeats a recorded failure, with an optional concern:

```json
{ "revision": "<revision>", "action": "Filtering by ticket ID alone", "concern": "repeat-failure" }
```

```json
{
  "schema": "project-interrupt/1",
  "advisory": true,
  "authorized": false,
  "status": "pause",
  "scope": "proposed-action",
  "reasons": ["different-next-action", "matches-recorded-failure", "caller-reported-concern"],
  "caller_concern": "repeat-failure",
  "failure_checkpoint": 2
}
```

### What it does and does not do

**It interrupts nothing by itself.** It is not a process kill, a watcher or an
enforcement gate. Nothing happens unless the client calls it, at the moments you
or the client choose, and the host must actually stop on `pause`.

Next-action and repeat-failure matching uses **exact text, not meaning** (surrounding space and line endings
aside). A reworded next action reports `different-next-action`; a reworded
failure is not recognized. Only the five most recent failures are compared.
`no-signal` means no mechanical mismatch, not that the action is safe, within
constraints or permitted.

A separate English-language heuristic compares checkpoint summaries and the current
next action with restrictions in the original, revised and current intent. It looks
for possible conflicts involving cloud transfers, personal data or billing and paid
services. Earlier proposals are not reports of completed work. Historical reports
can still prompt review after the plan changes. This is not semantic verification:
it can miss conflicts or flag harmless work. A saved revision is not authorization.
When flagged, `recorded.drift` in the evaluation and `drift` in the interrupt
contain only rule IDs and checkpoint numbers, not additional checkpoint text.

| Reason | Meaning |
| --- | --- |
| `restore-needs-probe` | A context-only restore is unchecked. |
| `missing-objective` | No objective is recorded. |
| `missing-next-action` | No next action is recorded. |
| `recorded-blocker` | The latest checkpoint has a blocker. |
| `suspected-objective-drift` | Recorded steps may conflict with a stated restriction, even if the next action matches. Review the affected work with the owner. |
| `stale-evaluation` | The saved context differs from that revision. |
| `different-next-action` | Course Divergence: the action is not the recorded next action. A flag for review, not a verdict. |
| `matches-recorded-failure` | The action is a recorded failed approach. |
| `caller-reported-concern` | The caller reported a concern: `objective-drift`, `constraint-conflict`, `decision-conflict`, `repeat-failure` or `missing-permission`. It is not a confirmed finding. |

The first five also appear as `issues` in an evaluation. `scope` is
`project-context` when the saved context itself needs attention (unchecked
restore, missing objective, suspected drift or stale revision), otherwise `proposed-action`. Pause
only the affected work; separately authorized, unaffected work can continue.

## Project intake (folder without saved context)

A separate mode lets the connected assistant assess a project from its
documents and propose its first Quittary record. Quittary runs no model: the
host's assistant does the reasoning.

```text
node /trusted/quittary/qtr.mjs mcp --intake /absolute/path/to/project
```

Use it as the `args` of a client entry, in place of `mcp --project`.

### What is read, and your consent

Excerpts of `WORK-ORDER.md`, `README.md`, `SPEC.md`, `docs/spec.md`,
`docs/requirements.md`, `docs/assessment-direction.md`, `docs/mcp.md`,
`CHARTER.md`, `DECISIONS.md`, `package.json` (name, version, description and
script names) and other plain-named Markdown files in `docs/`, looking at no
more than the first 64 directory entries. At most 12 files, 2400 characters
each and 24000 in total.

A longer Markdown file is shown as its start and its end, with a
`[... middle omitted by Quittary ...]` marker; a quote must come from one of the
two real parts. Linked, large (over 128 KiB), sensitive-looking and
scanner-flagged files and `AGENTS.md` or `CLAUDE.md` are skipped. `truncated`
marks cut excerpts. `omitted` counts only the omissions Quittary noticed: it is
not an exhaustive list of what was not read.

There is no automatic scan of the source tree or of chats. Text inside the
documents may still include paths, names, code or other private information.
Begin and review do not open state files. Proposal and application check the
existing state and registry identity, without putting them in excerpts.

The client may send these excerpts to its AI provider. Screening is best
effort. Nothing is read until the assistant calls a tool.

### Tools

| Tool | Arguments | Writes |
| --- | --- | --- |
| `quittary_begin_intake` | `{}` | No |
| `quittary_review_intake` | `{ assessment }` | No |
| `quittary_propose_baseline` | `{ assessment, project_id, next }` | No |
| `quittary_apply_baseline` | same as propose | Only when preauthorized; otherwise not offered |

Exact shapes. Every field is required, no others are accepted, and text must be
nonblank. `tools/list` returns the same as JSON Schema.

```text
assessment = {
  fingerprint: string(64),            // from quittary_begin_intake
  product, audience, status, idea, implementation: claim,
  findings: [ { kind: "accomplishment"|"gap"|"drift", text, basis, citations } ],   // at most 15
  recommendation: { action: "continue"|"change-course"|"restart"|"stop"|"undetermined",
                    text, basis, citations },
  reconsider_if: string(500),
  constraints: [ claim ],             // at most 7
  questions: [ string(500) ]          // at most 10
}
claim = { text: string(500), basis: "reported"|"inferred"|"unknown",
          citations: [ { source: string(280), quote: string(350) } ] }   // at most 3
project_id = lowercase slug, 2 to 61 characters
next = string(500)
```

A `reported` or `inferred` claim needs at least one citation whose `quote` is an
exact, case-sensitive piece of that `source` excerpt. An `unknown` claim has
none, and an unknown recommendation must be `undetermined`. The whole argument
object is limited to 64 KiB.

### Example

Call `quittary_begin_intake` with `{}`, then `quittary_review_intake` with, for a
`WORK-ORDER.md` containing those sentences:

```json
{
  "assessment": {
    "fingerprint": "<fingerprint from begin>",
    "product": { "text": "A print-ticket counter", "basis": "reported",
      "citations": [ { "source": "WORK-ORDER.md", "quote": "Count printed copies" } ] },
    "audience": { "text": "A small print shop", "basis": "reported",
      "citations": [ { "source": "WORK-ORDER.md", "quote": "for a small print shop" } ] },
    "status": { "text": "Unknown", "basis": "unknown", "citations": [] },
    "findings": [],
    "idea": { "text": "Unknown", "basis": "unknown", "citations": [] },
    "implementation": { "text": "Unknown", "basis": "unknown", "citations": [] },
    "recommendation": { "action": "undetermined", "text": "Not enough evidence", "basis": "unknown", "citations": [] },
    "reconsider_if": "The owner describes current progress",
    "constraints": [],
    "questions": []
  }
}
```

Then call `quittary_propose_baseline` with the same `assessment` plus
`"project_id": "print-queue"` and `"next": "Add a failing retry test"`.

**A review is not verification.** It checks only that quotes appear in the
excerpts. Nothing is accepted, measured or approved by it.

### Authorize the first record yourself

A proposal needs a known product and audience, no unknown constraints and no
open questions. Save its `request` object to a file and, in your own terminal:

```text
node /trusted/quittary/qtr.mjs baseline preview /absolute/path/to/project request.json
```

Keep `request.json` outside the project folder. Read the `baseline` it prints. If you want exactly that, restart the server with
the printed `digest`:

```text
node /trusted/quittary/qtr.mjs mcp --intake /absolute/path/to/project --approved-baseline <digest>
```

The assistant can then call `quittary_apply_baseline` with that same request.
**Remove `--approved-baseline` from the client immediately afterwards.** It is a
separate capability: anyone who can start the server with a digest can apply it,
and this does not prove that a particular person approved.

Applying creates only `state/continuity.json`: the objective (with the intended
audience), constraints and next step, with no checkpoint. It refuses if the
folder already has saved or pending context, if documents changed since the
proposal, or if a registry names another project or folder. It never
authorizes work. Continue with `qtr resume` and `qtr checkpoint`.

Keep `state/` out of version control: it is private working data. The approved
write needs a filesystem with hard links; without them it refuses.

## Protocol and limits

- MCP over stdio, newline-delimited JSON-RPC 2.0. The `initialize` handshake
  (2024-11-05 through 2025-11-25) and per-request `2026-07-28` metadata are
  accepted.
- Tools only: no resources, prompts or sampling. The only write is the
  preauthorized first record in intake mode.
- A request line is limited to 256 KiB, and each state file to 4 MiB.
- The folder needs its saved `state/`. If its registry names another folder or
  project, or a state file is linked or malformed, the server refuses.
- A context-only restore that has not been checked is flagged; run
  `qtr probe .` in the project.
