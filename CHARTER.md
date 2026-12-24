# Quittary Charter

The name: **Quittary**, from *quittance* — the legal receipt-of-discharge:
proof a debt is settled. The product is the receipt your deliverable carries.

Quittary is a production-oriented, local-first agent coordination and
project-context system built by Devin on SUPERCOMPUETOR (owner: Nate).

## Purpose

Build and validate a credible coordination foundation using Devin's local
toolset, with Gemini as an independent sanity-checkpoint reviewer. This is a
side-by-side experiment with Steel Trap: same class of problem, separate
implementation, separate reviewer path, measured interventions and defects.

Product bar (raised 2026-12-21): the end product must be highly functional,
highly transferable, highly secure, good looking, useful, and credibly
marketable to a wide audience. Target users: anybody suffering context
continuation loss across programs, computers, or agents; anybody who needs
to move a project between machines or agents; anybody who must organize and
perimeter sensitive projects; anybody who values data integrity and
security.

Form factor: local web dashboard served by a zero-dependency Node server
(browser UI first; a packaged desktop shell is a possible later wrap, not a
starting dependency).

## Accessibility by design

Build for independent use, whether or not a law requires it. Include access
in the standard experience, not as a paid extra. Aim for WCAG 2.2 AA on
web surfaces, including localhost. Require keyboard and assistive-technology
paths for essential tasks, plain language, visible focus and alternatives to
pointer precision, speech, color, motion and biometrics. Allow password managers
and paste. Test complete workflows with people who use these tools; a clean
scanner report is not a conformance claim. See [release checks](docs/release.md).

## Boundaries

- Project root: `C:\Games\vodka-run\Quittary`. All writes stay inside it.
- Steel Trap lives at `C:\Games\vodka-run\agent-bridge` and is never read,
  executed, imported, or depended on at runtime. Generic project-neutral code
  may be duplicated only as documented in `provenance/imports.json` and is
  tracked separately in experiment metrics (`steel-derived` vs
  `iron-qtr-original`). The Steel Trap visibility slice is unreviewed and
  must not be copied.
- No ChatGPT, Codex, Codex ACP, OpenAI review threads, or shared ChatGPT
  conversations in the execution or review loop.
- Gemini is a checkpoint reviewer only (gates G0-G3 and before risky
  operations), never the implementer and never a continuous pair programmer.

## Prohibited actions

- Network installs, package downloads, or new services without approval.
- Credentials, secrets, or private project content in any file.
- Destructive operations without explicit approval.
- Git pushes or remote repository creation. Local git init is optional.
- Audio, desktop automation, or UI control during milestone 1.
- Writing outside the project root; touching Steel Trap files; sharing runtime
  state, task IDs, logs, caches, config, credentials, or branches with Steel
  Trap.

## Method

- Write tests before or alongside implementation; keep slices small enough to
  verify.
- Fail closed on ambiguous identity, malformed input, or scope violations.
- Claims cite test output, files, review results, or reproducible behavior —
  never vibes.
- Experiment metrics live in `metrics/events.jsonl` (append-only) per
  `EXPERIMENT.md`.
- If Gemini tooling is unavailable at a gate, write the checkpoint packet to
  `reviews/` and stop at that gate rather than substituting self-review.

## Gates

- G0: isolation rules, charter, experiment design (this file set). DONE.
- G1: architecture and initial repository skeleton. DONE.
- G2: first minimal coordinator implementation with green tests.
- G3: first closed-loop handoff/status demonstration.
- G4: context launchers — per-project launch manifests, launch/resume
  packs, thread registry, suspect-context quarantine (fail closed, human
  adjudication), master launcher view. Spec: docs/context-launchers.md.
  Rationale: "new chat" is not a valid entry point for this product.
- G5: durable supervisor — watcher survives restart, detects stale workers,
  prevents duplicate wakes, backs off when idle.
- G6: security perimeter — signed/tamper-evident scope manifests,
  capability declarations, secrets kept out of bundles (locker interface),
  audit log.
- G7: portability — export/import bundles, fresh-agent recovery test, then
  second-machine transfer test.
- G8: dashboard UI — readable project/task/status view + next-action list,
  served locally, no external assets or CDN dependencies.
- G9: packaging and productization — installer/first-run experience, docs,
  external validation by at least one user who is not Nate or an agent
  that built it.
