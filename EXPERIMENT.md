# Iron Giant Experiment Design

Purpose: measure how far Devin plus Gemini checkpoint review can progress on a
local-first coordination system without ChatGPT/Codex as an operational
dependency. The goal is measurement, not a predetermined conclusion.

## Record

`metrics/events.jsonl` is an append-only JSONL experiment log. Each line:

```json
{"ts":"2026-12-21T00:00:00.000Z","kind":"test_run","data":{...}}
```

Kinds and required `data` fields:

- `session_start` — `{note}` wall-clock anchor for elapsed-time math.
- `gate` — `{gate, outcome, evidence}` G0-G3 checkpoint results.
- `test_run` — `{suite, pass, fail, command}` exact counts.
- `intervention` — `{reason}` each human input needed to proceed.
- `blocked_idle` — `{reason}` Devin blocked or idle awaiting input.
- `defect_devin` — `{description, evidence}` caught by Devin's own tests.
- `defect_gemini` — `{description, evidence}` caught only by Gemini review.
- `isolation_violation` — `{description}` wrong-project dependency found.
- `review_cycle` — `{gate, cycle, reviewer}` review rounds per milestone.
- `network_use` — `{destination, purpose}` any external network/API call.
- `cost_action` — `{description}` any cost-bearing or potentially cost-bearing action.
- `component_origin` — `{component, origin}` origin is `steel-derived` or
  `iron-giant-original`; pairs with `provenance/imports.json`.

## Rules

- Entries are appended, never rewritten. Corrections are new entries.
- Every claim in reports must cite an event kind + evidence.
- Metrics are recorded via `src/giant-metrics.mjs`; hand-edits are allowed only
  for `intervention`/`blocked_idle` events the agent cannot log itself.
