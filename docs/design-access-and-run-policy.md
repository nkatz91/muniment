# Design: capability grants, run policy, roster seats, changelog ACL

Status: draft for owner review. Builds on `docs/admin-tree.md` and the
signed scope manifest (`src/giant-scope.mjs`). Nothing here is implemented.

Three user-facing requirements merged into one design because they share
the same enforcement point (the admin tree):

1. **Auto-continue ("run policy")** for agent-only builds — per-deliverable
   barrier semantics including "skip barrier if possible."
2. **Feature-level access control** — admin delegates specific capabilities
   to specific users, globally or per project.
3. **Roster seat accounting** — admin sees users-in-use vs. the package
   seat cap.

Plus the corollary requirement: **changelog/audit visibility is access-
locked** — a critical error by one employee must not be company-visible.

---

## 1. What already exists (do not rebuild)

| Primitive | Where | Notes |
| --- | --- | --- |
| Clearances `viewer < operator < admin` | `giant-tree.mjs` `CLEARANCES` | Coarse 3-level ladder |
| User kinds `human` / `model` | `USER_KINDS` | Agents are already first-class users |
| Invites | `issueInvite` / `redeemInvite` / `rescindInvite` | Already admin-locked, clearance + project list baked in at issue |
| Per-user content-tier override | `grantTier` (`max_tier`) | `confidential` reachable only by grant |
| Per-project assignment | `assignProject`, `canAccessProject`, `required_clearance` | Global + project-level access already split |
| File visibility | `effectiveTier`, `visibleFiles` | Per-user file allowlists at checkout |
| Admin action audit | `signedAudit` on every mutating tree op | Attribution already enforced |
| Task state machine | `TRANSITIONS` in `giant-identity.mjs` | `decision`/`review` are the barrier states |
| Signed scope manifest | `giant-scope.mjs` | Deliverable metadata rides inside a signed doc |

## 2. Capability grants (feature access)

Clearance says *who you are*; capabilities say *what you may do*. New
field on each user:

```
user.grants: [ { cap, scope, granted_by, granted_at } ]
```

- `cap` — one of a **closed registry** (unknown caps refused at write):
  - `invite-users` — issue invites (delegated onboarding)
  - `revoke-invites`
  - `remove-users` — tombstone users
  - `manage-access` — grant/revoke caps on others (cannot self-grant)
  - `run-policy` — set/change a project's run policy (§5)
  - `assign-projects` — assign users to projects
  - `view-changelog` — see audit/event detail beyond own entries (§4)
  - `issue-licenses` — mint grants on behalf of the org
- `scope` — `'*'` (all projects on this tree) or a specific `project_id`.
  Scoping is the "manage it for all projects or a specific project"
  requirement; a project-scoped `manage-access` can only delegate caps
  scoped to that same project (no privilege escalation by delegation).
- Admin clearance implies **all** caps at `'*'` — no explicit grant needed.
- Every grant/revoke writes a `signedAudit` entry (`grant-cap` / `revoke-cap`).

### User lifecycle ops (all cap-gated)

- **Invite** — exists; gate moves from "admin only" to "admin OR
  `invite-users` cap." Invite can never mint a user with clearance or caps
  the inviter doesn't hold.
- **Remove access** — `ig tree revoke <user> --cap <cap> [--project <id>]`,
  or un-assign from a project (exists as `assignProject` inverse — add
  `unassignProject`).
- **Remove user** — new `removeUser`: sets `status: 'removed'` (tombstone).
  Not a hard delete: audit history keeps a resolvable actor, and a tombstone
  can't be re-registered under the same id squashing old attribution.
  Tombstoned users fail auth, sessions, invites, and seat counts.

## 3. Employee roster + package seats

New `ig tree roster` (dashboard card too):

```
{ users_active: 12, users_cap: 15, plan: 'membership', by_kind: {human: 10, model: 2} }
```

- **Cap source:** the org's own license grant on this installation
  (`max_users` field — a new plan dimension alongside grant seats). The
  grant is vendor-signed, so a tampered cap invalidates the signature and
  the install runs unattested — same cooperative boundary as `max_holders`.
- `users_cap: null` = no installed grant → local/dev mode, cap display
  "unlicensed", invite issuance ungated but banner-visible.
- Invite issuance refuses at cap (`seat cap reached`) — cooperative
  enforcement, consistent with the holder-seat model.

## 4. Changelog / audit visibility

Today `ig serve`/audit reads are not per-user filtered. Requirement: an
employee's critical error isn't broadcast.

- Audit entries gain an optional `visibility` field:
  `public` (any user with project access) or `restricted` (admin +
  `view-changelog` cap + the entry's own actor).
- **Error-class entries** (`critical-error`, checkout refusals, failed
  verdicts on your work) default `restricted`; routine lifecycle entries
  stay `public`.
- Readers get filtered views: a user always sees *their own* entries
  (self-transparency), sees `public` entries for assigned projects, and
  `restricted` only with the cap. `ig-verify` still verifies the full
  chain — visibility filters presentation, never the hash chain itself.

## 5. Run policy (auto-continue)

### 5a. Deliverable metadata — rides inside the signed scope manifest

```
deliverables: [{
  id, name,
  requires: {
    decisions:   ['choice-of-storage-engine'],   // named judgment calls
    tools:       ['shell', 'test-runner'],       // vs locker_tools allowlist
    human_input: false,                          // agent-only flag
    admin:       false                           // needs admin rights
  },
  depends_on: [ { id: 'd-schema', strength: 'hard' } ],  // hard|soft
}]
```

Signed with the rest of the scope — a worker can't weaken its own
barriers by editing metadata.

### 5b. Run policy on the project

```
project.run_policy = {
  mode: 'barrier' | 'auto' | 'auto-skip',
  skip:  ['decision', 'review'],     // which barrier types MAY auto-resolve
  never: ['checkout', '2fa', 'suspect', 'disclosure', 'seat']  // hard-coded
}
```

Set by admin or `run-policy` cap; every change is `signedAudit`ed.

### 5c. Runner semantics (`ig run <project>` — future)

- `barrier` = today's behavior: park at every `decision`/`review`.
- `auto` = verdict-accept → auto-assign next pending → build launch pack →
  dispatch to the assigned `model` user thread → await report. Still stops
  at `decision`/`review`.
- `auto-skip` = additionally auto-resolves **declared-skippable** barriers:
  - a `decision` auto-resolves only if the active deliverable declares
    `requires.human_input: false` AND the decision is one of the declared
    `requires.decisions` — undeclared judgment calls still park.
  - a `review` auto-accepts only if `ig-verify` + `ig-probe` on the work
    product come back green.
  - a `soft` dependency whose predecessor auto-skipped stays skippable;
    a `hard` dependency forces a real review when the predecessor needed
    human input — this is "skip if possible," made mechanical.
- The `never` list is hard-coded in the transition layer, not policy —
  policy cannot opt into skipping checkout expiry, 2FA, suspect quarantine,
  disclosure caps, or seat caps. Fails closed by construction.
- Auto-resolutions record `source: 'coordinator'` + the policy version in
  the event — attribution survives, `ig-verify` can report how much of a
  chain was auto-resolved.

### 5d. Gating

`run-policy` cap or admin required to set; the runner refuses to start
`auto`/`auto-skip` on a project whose deliverables lack `requires` blocks
(undeclared = human-gated by default — conservative bias).

## 6. CLI surface (proposed)

```
ig tree invite <user-id> --clearance <c> [--projects a,b]     # invite-users cap
ig tree revoke <user-id> --cap <cap> [--project <id>]         # manage-access cap
ig tree grant  <user-id> --cap <cap> [--project <id>]
ig tree unassign <user-id> --project <id>
ig tree remove <user-id>                                      # remove-users cap (tombstone)
ig tree roster                                                # seats vs plan
ig run <project> [--policy auto|auto-skip]                    # run-policy cap
```

## 7. Open questions for owner

1. **Do `model` users count against `max_users`?** Recommend: no — agents
   are tools, cap humans only. (Cheaper to count both; I think wrong.)
2. **Tombstone expiry?** Keep forever for attribution, or purge after N days?
3. **`decision` auto-resolve output** — when auto-skip resolves a declared
   decision, does the coordinator pick the worker's *recommended* option
   (add `recommendation` to decision reports) or just "proceed"?
4. **Changelog granularity** — is per-entry `restricted` enough, or do you
   want per-user *views* (employee X sees only their own + team leads see
   their reports)?
5. **Does `view-changelog` reveal unsigned foreign entries** (from imported
   copies) or only entries signed on this install?
