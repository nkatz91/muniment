# Iron Giant - G2-G8 Gemini Checkpoint Packet

Independent review only. Answer the questions at the end; flag substantive
findings.

## What was built since G0/G1

- `src/giant-coordinator.mjs` - bounded assign -> report -> review ->
  verdict loop over registry+events; wrong-directory fail-closed;
  `review->active` rework edge used.
- `scripts/demo-loop.mjs` - real closed loop run on live state: assign,
  real isolation scan as work, report, verdict, status view.
- `src/giant-launcher.mjs` + `src/giant-launch.mjs` - launch manifests,
  thread registry, launch/resume packs, mechanical foreign-context
  detection, suspect quarantine (no writes from suspect/closed threads),
  human adjudication, master view.
- `src/giant-watcher.mjs` - durable supervisor: exclusive lock file
  (stale-lock recovery), heartbeat state file, stale-thread marking on
  state change only, exponential idle backoff, stale revive.
- `src/giant-scope.mjs` - Ed25519-signed scope manifests (allowed
  dirs/tools/models, network/paid flags, never-include, approver);
  private keys under state/keys/, never bundled.
- `src/giant-audit.mjs` - hash-chained append-only audit log
  (seq/prev_hash/hash); edits and truncation detected on verify.
- `src/giant-bundle.mjs` - export: canonicalized sections + sha256
  checksums + Ed25519 signature over checksum block + public key embed;
  secret-pattern scan refuses export; import verifies checksums +
  signature, validates registry, clamps trust until human confirms
  signer key_id.
- `src/giant-serve.mjs` - localhost-only read-only dashboard + JSON API;
  inline HTML/CSS/JS, zero external assets.

## Evidence

- `node --test tests/*.test.mjs`: 68 pass / 0 fail, Node v24.24.0.
- demo-loop ran live: 0 isolation violations, events emitted, view
  rendered.
- Signed scope manifest written to state/scope.json; audit chain
  verifies (11 entries at write time).
- Real thread launched via launcher (th-iron-giant-af9faa).
- Bundle round-trip test includes fresh-agent recovery: a bare import
  into a foreign directory identifies project + next action.

## Known limitations / honest gaps

- Second-machine transfer tested only as same-machine/foreign-root;
  real cross-machine test needs hardware.
- Watcher stale detection uses last_event_at; no wall-clock drift
  handling beyond UTC parse.
- Suspect detection is literal-string matching; obfuscated foreign
  context (renamed paths) can evade it.
- Trust clamp is TOFU (key fingerprint confirm) - no key directory yet.
- Dashboard is read-only; no auth (localhost-only is the boundary).
- Audit chain detects tampering but cannot prevent it (no anchoring).
- Events log only newest-5 in summaries; full history retained on disk.

## Review questions

1. Any isolation or perimeter violation/loophole in the new modules?
2. Can freeform text, secrets, paths, or private IDs leak into events,
   summaries, bundles, or the dashboard?
3. Are the launch/quarantine semantics sound - any way a poisoned thread
   writes state anyway?
4. Are signature/checksum/audit constructions correct (canonicalization,
   ordering, chain linkage)?
5. Missing tests that would materially change confidence?
6. Unnecessary complexity or simpler/safer alternatives?

## Review outcome (2026-12-21)

Reviewed by `gemini-flash-lite-latest`. Verdict: **PASS-WITH-FINDINGS**.

| # | Finding | Disposition |
|---|---------|-------------|
| 1 | `../`/symlink escape in containment checks | FIXED - realpathSync canonicalization in pathInScope + launcher root checks; traversal tests added |
| 2 | TOFU blind-confirm window on imports | FIXED - imports now require the signer key pre-pinned in `state/trusted-keys.json` (config action, not runtime prompt); key substitution refused |
| 3 | Audit append race could fork the chain | FIXED - exclusive writelock serializes appends |
| 4 | Encoded secrets evade literal scanning | FIXED - entropy patterns (hex 64+, base64 80+) added; verifier fields excluded to avoid false positives |
| 5 | Dashboard readable by any local process | FIXED - optional GIANT_DASH_TOKEN gate (header or ?token=) for shared-account machines; localhost binding retained |

Post-review run: **71 pass / 0 fail**. Real bundle exported
(`exports/iron-giant.igb.json`, sha256 f3ca52dded1861bd...). Isolation:
0 violations / 14 files. Audit chain verified.
