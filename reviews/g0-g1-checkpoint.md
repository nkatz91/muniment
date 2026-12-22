# Iron Giant — G0/G1 Gemini Checkpoint Packet

Reviewer role: independent sanity check only. Do not implement; report
findings against the review questions below.

## Objective

Build a production-oriented, local-first agent coordination and
project-context system using Devin alone, with Gemini as checkpoint reviewer.
Side-by-side experiment with Steel Trap (`C:\Games\vodka-run\agent-bridge`):
same class of problem, separate files, separate reviewer, measured
interventions/defects. No ChatGPT/Codex in execution or review.

## Files created (all under `C:\Games\vodka-run\iron-giant`)

- `CHARTER.md` — purpose, boundaries, prohibited actions, method, gates G0–G3
- `EXPERIMENT.md` — metrics kinds and append-only record rules
- `provenance/imports.json` — empty; zero Steel Trap-derived components
- `src/giant-identity.mjs` — registry (immutable slug project/task ids,
  unique names, canonical_root), bounded task status transitions
  (pending→active→{completed,blocked,decision,review,failed};
  blocked/decision→active; review→terminal), atomic tmp→rename writes,
  fail-closed load/validation, wrong-directory rejection
- `src/giant-events.mjs` — append-only JSONL handoff events; fields limited
  to time/source/kind/task_id/ref(16-hex sha256); forbidden freeform fields
  (action, recipient, note, path, prompt, secret…); strict calendar-valid
  UTC check; replay() tolerates malformed lines and counts drops
- `src/giant-status.mjs` — fixed-label summaries, newest-first top 5,
  dedupe by ref+kind, no refs/freeform echoed, safe task-slug echo only
- `src/giant-isolation.mjs` — scans runtime `src/` for forbidden literals
  (sibling project paths/names, banned tooling), imports escaping project
  root, absolute imports; test fixtures excluded by design
- `src/giant-metrics.mjs` — append-only experiment record (12 metric kinds)
- `src/giant-view.mjs` — read-only CLI printing status lines + next action
- `scripts/init-state.mjs` — seeds `state/registry.json` + metrics events
- `tests/*.test.mjs` — 5 suites, synthetic fixtures only (tmpdir)

## Key design decisions

- Original code only; nothing copied from Steel Trap (its visibility slice is
  unreviewed and copying it is forbidden by charter).
- No freeform text in events; summaries emit only fixed labels, source names,
  task slugs, and timestamps.
- Everything fails closed: invalid registry/event/task input throws; replay
  drops malformed lines and counts them rather than guessing.
- No network, installs, git, credentials, audio, or UI automation.

## Test output

`node --test tests/*.test.mjs` (Node v24.24.0): **35 pass, 0 fail**.
Isolation check on the real tree: 0 violations across 5 scanned src files.
One real defect was caught by my own tests during development (missing ref
format validation in summarize) — fixed and covered by regression test.

## Isolation evidence

- No file reads/writes outside `C:\Games\vodka-run\iron-giant`.
- `checkIsolation` run over `src/`: 0 violations; synthetic tests prove it
  flags sibling-path literals, escaping imports, absolute imports, banned names.
- `provenance/imports.json` empty; metrics record `component_origin:
  iron-giant-original`.

## Known limitations

- Task transitions enforced in-memory; nothing yet watches a live worker.
- Events are append-only but not fsync'd per line; torn-write behavior relies
  on replay() dropping malformed lines (tested).
- Isolation check is a static text scan — it cannot catch runtime indirection
  (e.g., a path built at execution time that never appears as a literal).
- No fresh-agent recovery test yet (that is a later gate).
- No real reviewer has seen this code except this packet.

## Review questions

1. Any isolation violation or loophole in design or implementation?
2. Are the bounded status transitions missing a needed edge, or permitting a
   bad one?
3. Privacy: can any freeform text, secret, path, or private ID leak into
   events, summaries, or metrics?
4. Missing tests that would materially change confidence?
5. Experiment methodology: are the metrics sufficient to honestly compare
   against a ChatGPT-coordinated equivalent?
6. Any unnecessary complexity or a simpler/safer alternative?

## Review outcome (2026-12-21)

Reviewed by `gemini-flash-lite-latest` via `gemini_query_tool` (pro model
quota exhausted; flash bucket used instead). Verdict: **PASS-WITH-FINDINGS**.

| # | Finding | Disposition |
|---|---------|-------------|
| 1 | Static scan misses dynamic/aliased imports (`import()` with computed arg, eval, createRequire) | FIXED — non-literal `import()`, `eval`/`new Function`, and `createRequire` are now violations; regression tests added |
| 2 | No rework edge out of `review` | FIXED — added `review -> active` |
| 3 | No fsync on event append | FIXED — emit() now uses fd append + fsyncSync; replay() still drops torn tails |
| 4 | No tests for clock edge cases (leap seconds, out-of-order) | FIXED — leap-second rejection and out-of-order-arrival ordering covered |
| 5 | Metrics lack intervention/effort fields | PARTIALLY MISTAKEN — `intervention` and `blocked_idle` kinds already exist; no change |
| 6 | Registry save not protected against concurrent writers | FIXED — advisory `.writelock` held across tmp->rename, fails closed on stale lock; test added |

Post-review test run: **39 pass, 0 fail** (Node v24.24.0). Isolation scan:
0 violations across 6 src files.
