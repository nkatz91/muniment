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
- tests/ - 92 node:test cases

## Current status

Gates G0-G8 verified. Admin tree, checkout, and continuity saver under
active build. Second-machine import proven end-to-end on real hardware
(ComPueTor): signed bundle -> untrusted channel -> pin -> confirm ->
restore -> recovery report -> context verify (INTACT) -> workability
probe (WORKABLE).
