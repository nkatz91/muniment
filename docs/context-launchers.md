# Context Launchers - Design Spec v1

Problem statement (from Nate, 2026-12-21):
"Clicking new chat will not work for this kind of product."

A fresh thread in ChatGPT/Claude/Codex/Devin knows nothing about the
project. Worse, a thread that *thinks* it knows but carries foreign
context silently poisons continuity - every downstream answer is
plausibly wrong. Threads must be *launched into* the right project
context, the way GTA6 is launched with the right envs.

## Core entities

### Launch manifest (per project, lives in the project bundle)

```
manifest = {
  project_id,            // serialized identity (slug + hash)
  canonical_root,        // the one true directory
  seed_bundle_ref,       // content-addressed context bundle to preload
  approved_agents,       // which agent harnesses may run this project
  env: { ... },          // required envs, tool pins, model pins
  perimeter,             // signed scope manifest ref (G5)
  recognition: {
    identity_prompt,     // canonical self-check text the thread must echo
    forbidden_markers,   // context that must never appear in this project
  }
}
```

### Thread record (launcher-owned registry)

Each launched/continued thread is registered: thread id, project_id,
agent harness, launch time, seed bundle hash, state (active / stale /
suspect / closed). Thread ids are launcher-scoped slugs, not vendor
conversation ids (those are stored as advisory metadata only).

### Suspect-context quarantine

When a thread's content does not match its launch manifest - foreign
project identifiers, unrelated file paths, wrong canonical_root, missing
identity echo - it is flagged SUSPECT:

- flagged immediately, at detection time, not at review time
- never automatically integrated: no handoff events, no task
  transitions, no context writes are accepted from a suspect thread
- the thread is quarantined pending human adjudication: CONFIRM-FOREIGN
  (re-parent or discard) vs RESTORE (identity re-verified)
- a suspect flag is itself a durable event in the audit log

Rationale: a poisoned thread that keeps "working" is worse than a dead
thread. Fail closed.

## The launch flows

### Launch new thread

1. Operator picks a project in the master launcher (or `giant launch <slug>`).
2. Launcher verifies project identity + perimeter signature.
3. Launcher emits a **launch pack**: the seed bundle + canonical prompt
   header (project identity, current task, blocker, next action, rules).
4. Pack is delivered per-harness:
   - Agents we drive (Devin local, Codex ACP, MCP clients): injected
     programmatically - we control the seed.
   - Vendor UIs we cannot drive (chat.openai.com "new chat"): the pack
     is produced as a copy-ready block + bundle path; the user pastes
     once. This is a hard platform constraint, not a shortcut - vendor
     UIs do not expose thread preseeding. The product's answer is to
     make the seed ONE paste, verified, instead of a re-explanation.
5. Thread record created; first event emitted = `thread_launched`.

### Continue thread

1. Launcher locates the thread record, checks staleness and the
   project/manifest it belongs to.
2. A **resume pack** is generated: delta since last checkpoint only
   (new decisions, new blockers, current task) - not a full reseed.
3. Thread must re-echo project identity before any writes are accepted.

### Suspect detection

Signals: (a) thread produces handoff/context content naming projects,
paths, or identities outside its manifest; (b) identity echo fails at
checkpoint; (c) content arrives claiming a thread id that is not
registered. Any signal -> SUSPECT + quarantine + notify. Detection is
mechanical (match against manifest + registry), not vibes.

## Master launcher

A single surface (CLI now, dashboard at G8) listing all registered
projects: identity, active/stale/suspect threads, current task, blocker,
last event age, launch/continue actions. One view, all estates - the
thing "new chat" can never be.

## Non-goals (v1)

- No UI/desktop automation of vendor chat windows.
- No background injection into running third-party threads.
- No automatic un-quarantine. Humans adjudicate suspects.

## Why this is a differentiator

Every surveyed competitor either moves files (ctx, cct), stores memory
(OpenSelf, Mem0), or polices agents (Zenity, Rubrik). None treat *thread
birth and legitimacy* as the control surface. The launcher makes "which
project is this thread, and can I trust it" a first-class, enforced
question instead of a memory test.
