# Admin Tree - Design Spec v2 (2026-12-22)

> **v2 deltas** (all implemented, `tree/2.0` schema with automatic
> migration of `tree/1.0`): five-rung clearance, scoped admins,
> capability grants, governed + materializing locker, comment
> moderation, changelog ACL, performance records, spend budgets,
> project lifecycle, scope-change requests, run policy + watch mode,
> intake planner, forensic watermarking, opt-in heartbeats. Details in
> §v2 below; v1 text follows with inline corrections marked *v2*.

From Nate: the dashboard is an *admin* surface with a full suite of
controls. Requirements, translated:

## Entities

### Share a project, not a dashboard

Each person signs in separately. Sharing a project adds it to the recipient's
own view; it does not share the sender's session, private working memory,
account settings or other projects. A project admin sees their assigned and
administered projects. The owner and explicitly granted master role retain
workspace-wide visibility. An invitation never grants analytics consent.

### The tree
One admin root owns a forest of projects. `state/tree.json` holds:
- `admin_id` - the head admin user
- `users` - humans and models with credentials and clearances
- `projects` - registry of known projects under this tree
- `sessions` - issued auth tokens (hashed at rest)
- `checkouts` - active project checkouts

### Users (humans AND models)
Both authenticate. A model is a user of kind `model` (e.g., a Devin
session, a Gemini checkpoint reviewer, a Codex worker).
- credentials: salted PBKDF2 password hash (humans) and/or Ed25519
  public key (models). Password hashes and private keys never leave
  the tree, never enter bundles.
- 2FA: RFC 6238 TOTP implemented today (authenticator-app codes);
  `user.two_factor` gates both session auth AND can be required again
  per-checkout via `project.require_2fa`. `kind: 'external'` is the
  reserved slot for Cloud Council or another provider later.
- clearance: `viewer < operator < admin < master < owner` (tree-level).
  *v2:* `admin` is **project-scoped** (`admin_scope: [project_ids]` -
  admin on one project may not be admin on all); `master` holds all
  caps across all projects but can only be granted by `owner`
  (the `admin_id` at tree creation), and granting it requires an
  explicit harm acknowledgment. Capability grants (`grants[]` on the
  user, `{cap, scope}`) sit orthogonal to clearance: `invite-users`,
  `manage-access`, `locker-add`, `locker-add-org`, `locker-use`,
  `locker-approve`, `view-changelog`, `performance-view`, `run-policy`,
  `create-project`, `delete-project`. master/owner hold all caps at
  `*`; the project create/delete caps never delegate below master.
- assigned: explicit per-project assignment list
- status: active / locked-out (hard deny, even for assigned projects)
  / removed (*v2:* tombstone - auth, sessions, invites, and seat
  counts all refuse)

### Invites and user management
- Admins issue single-use, expiring invite tokens (`qti_`). Clearance and
  project assignments are baked in at issue time.
- `redeemInvite` creates the user with the invitee's own password and
  applies the baked-in assignments; the token dies on use.
- `rescindInvite` kills a pending invite by token or by user id.
- `grantTier` is the explicit content-tier grant (admin only) - how a
  worker earns 'confidential' or 'restricted' visibility without
  becoming admin.

### Content tiers (IP protection)
Every file in a project's manifest carries a sensitivity tier:
`public < internal < confidential < restricted`, assigned by
`content_policy` rules (path patterns; default `internal`).
- clearance map: viewer->public, operator->internal, admin->restricted.
- 'confidential' is reachable ONLY by explicit `grantTier` - never by
  clearance alone.
- `checkout` returns a visibility manifest: the exact paths the worker
  may see, plus the count of what was withheld. AI workers are served
  only allowed paths by the coordinator/launcher; humans are bounded
  by what the control plane releases into packs and bundles.
- `checkin` verifies the file manifest and audits drift (changed /
  missing / unexpected) - mangled-in-translation is detected, not
  trusted.

### Two gates
1. **Tree gate**: no session, no tree. Users and models authenticate to
   get any token at all.
2. **Project gate**: a tree session does NOT imply project access.
   For non-admin users, project access requires **explicit project
   assignment** (and active status — never locked-out). Clearance filters
   content tiers and capabilities; it never substitutes for assignment.
   Scoped admins retain access to their administered projects; `owner` and
   `master` retain workspace-wide access. Unassigning a user revokes access,
   active reads/writes, and held checkouts for that project on the next
   request while preserving sibling projects and history.

### Projects (tree records)
Each project under the tree carries:
- project_id, canonical_root, required_clearance, assigned_users[]
- description_ref - a full project description document
  (`docs/project-<id>.md` in the project, opened with the project)
- files_manifest - known files with sha256 + size + kind; the tree
  knows what belongs to each project
- locker_tools - the power tools the project may use, declared by name
  and capability ONLY (secret values live in the locker, never here)
- state - available / checked-out (by whom, since when)

### Checkouts
The core verb. `checkout(session, project_id)`:
1. verify session (tree gate)
2. verify explicit project assignment (or in-scope admin / master / owner) (project gate)
3. mark project checked-out; issue a scoped token
   {user, project, issued_at, expires} recorded in tree + audit chain
4. return a launch pack (reuse the context-launcher pack)

`checkin(token)` returns the project to available. A checked-out
project refuses a second checkout (first-come lock; admin can force).

### Power tools locker (interface v2 - governed + materializing)
Declarations are **owned**: `owner: '<user_id>' | 'org'`. Self-adds need
`locker-add`; org declarations need `locker-add-org` and land
`pending-approval` - only a human master/owner activates them, and the
declarant cannot self-approve by default.

The local dashboard's **Security** page offers an opt-in Individual
setting. It permits only the original human owner, with no other master
or owner, to confirm their own declaration with a fresh authenticator
code. Removing the owner's two-factor sign-in or adding or promoting
another privileged user returns the workspace to independent mode; it
does not switch back by itself. The boundary is partial: tool requests
are not affected, and the authenticator step covers only dashboard tool
self-approval, working Traveler creation and confirmed imports. Other
export tools and the CLI have separate policies.

Taking out needs
`locker-use` + live project assignment. Requests (`tool-requested` /
`new-tool-requested`) route to the requesting project's admins; a
requester never decides their own request.

**Materialization (the reserved gate, now real):** declarations are
non-secret; tool *material* (the credential/config) is sealed at rest
to the tree lockbox x25519 key (`state/keys/lockbox.*`, armored like
every private key). `materialize` is the ceremony: live project
checkout + held tool + **enrolled TOTP with a replay-proof code** +
registered delivery key → the lockbox opens the material and re-seals
it to the WORKER's key. The grant is time-boxed (≤24h), audited, and
revocable by holder/project-admin/top; expired or revoked grants
refuse to open. Plaintext exists only on the holder's side of the seal.

### Project lifecycle (v2)
Every project carries `lifecycle`: `proposed` (future work) / `active` /
`finished` / `canceled` / `archived`. Non-active projects refuse
checkouts and run passes; archiving is master/owner-only and hides the
project from non-admin eyes. `qtr tree projects` groups by state.

### Deliverables, run policy, spend (v2)
The signed scope manifest carries `deliverables[]` - each with
`requires: {decisions, tools, human_input, depends_on, questions}` and
optional assignment metadata `complexity` (`low|medium|high`) plus `skills[]` -
and `run_policy` (`barrier` | `auto` | `auto-skip`, `skip[]`, and a
hard-coded `never` list no policy can override). `qtr run` is a bounded coordinator pass; `--watch` is the daemon (pass on
event-stream change, fresh tree per pass, fatal stop when the project leaves
active). Undeclared deliverables refuse auto modes; undeclared decision names
and missing recommendations park `indeterminate` - fail closed. `run_policy`
never auto-accepts deliveries or reviews: `delivered` parks at
`parked:verification` and `verified` parks at `parked:acceptance`.

Tasks follow a bounded lifecycle: `pending -> assigned -> executing ->
delivered -> verified -> accepted`, plus `blocked`, `decision`, and `failed`
barriers. Historic `active`, `review`, and `completed` records remain readable
without rewriting or inventing evidence (and legacy `active` without an
observed run receipt is reported as `unconfirmed`, never `in-progress`).
Observed execution (`startExecution`), evidence-backed delivery
(`deliverTask`), distinct-verifier checking (`verifyDelivery`), rework
(`reviewVerdict`), and explicit authority acceptance (`acceptTask`) are
provided via the `src/qtr-coordinator.mjs` module API; the CLI currently
exposes barrier reporting via `qtr hand-in <task> --blocked --comment "..."`
(direct `--completed` without verified evidence is refused) and does not yet
expose dedicated execute/deliver/verify/accept subcommands.

`qtr locker recommend <request.json>` is the first read-only matching pass:
the caller supplies one deliverable, explicit approved/allowed lists, and a
non-secret `power-tools/1` inventory of agent/engine skills, complexity
ceilings, capabilities, exact tool ids, compatibility, availability and
relative cost tiers. Capabilities such as `shell` are broad abilities; any
other `requires.tools` entry is an exact tool id satisfied only by the same
id in `agent.tools`. `compatible_engines` is an explicit per-agent engine-id
allowlist - when absent or empty the agent is compatible with no engine, even
if it is cheaper or otherwise adequate. The result carries the deliverable's
top-level `acceptance` string as its own top-level advisory evidence
requirement (`null` when omitted), so missing proof is visible rather than
invented. Unresolved questions, decisions and hard dependencies produce
`blocked` with `recommendation: null`, exact top-level `holds`, and a
non-authorizing advisory `candidate`; soft dependencies may remain
recommended while their hold stays visible. Otherwise it returns an advisory
pairing, alternatives and rejection reasons, including incompatible pairs.
It never assigns work, launches or executes a worker, invokes a real model,
claims real model execution, or treats owner-declared metadata as measured
performance.

Spend is a per-project ledger (`state/spend.json`, travels with the
traveler): three currencies - money (`currency`), tool-use units,
time ms. Caps live on the project (`total`, `per_deliverable`,
`time_cap_ms`, `tool_cap_units`); over-budget is currently a flag,
not a block.

### Scope-change requests (v2)
Perimeter changes are governed: submit needs project-admin+ and may
attach sha256'd supporting docs; decide is master/owner only. Approved
deliverable-`requires` changes flag in-flight tasks `reeval_pending` -
the runner parks them (`parked:re-eval`) until `qtr scope eval-clear`.
The request log is append-only and travels with the project.

### Comments + questions (v2)
`qtr comment` records per-project comments with a moderation lifecycle
(`pending-review` → `display` | `edit` | `sensitive`); originals are
always preserved, edits render "edited by admin", sensitive is visible
to admin/master/owner + the author. `qtr hand-in` composes barrier reports (`--blocked`, `--decision`, `--failed`;
for example `qtr hand-in <task> --blocked --comment "waiting on spec"`) plus
comments, questions, and tool requests in one receipt routed to that project's
admins. Direct `--completed` reporting without verified evidence is refused.

### Changelog ACL + lanes (v2)
Audit entries auto-classify `visibility` + `sensitive` class
(`employee-records`/`security`/`administration`) at append; the
restricted lane needs `view-changelog` or admin reach. `--self` is the
subject-access lane: entries where you're actor/target render in full
to you. Retention sweeps tombstone expired sensitive comments and
manager comments (`employee-records`) and drop expired heartbeats
(`telemetry`, 90d) while keeping metadata shells - the audit chain
itself never sweeps; records it points at expire.

### Performance records (v2)
Manager-only (`performance-view` or admin/top) reports from existing
signals: session time, checkout pairs, task durations from events,
trust score, opt-in heartbeats (`performance_heartbeats` owner policy -
collection refuses until an owner turns it on). Subjects can never
read their own record.

### Forensic watermarking (v2)
Licensed exports embed an invisible per-recipient mark
(`sha256(serial+licensee+project)`) as zero-width base-4 symbols at
keyed redundant positions in every shipped file. `qtr verify-suspect`
decodes a surviving mark to name the recipient, or falls back to
mark-free shingle similarity against `state/marks.json` (the evidence
registry - stays home, never exports). Every copy attributable; the
audit chain + registry is the chain-of-custody substrate.

### Intake planner (v2)
`qtr plan scan|submit` - deterministic zero-dep analyzer (stack markers,
component dirs, LOC, signals) drafts a plan-draft/1.0 manifest with
deliverables + requires + effort bands. Optional LLM backend
(chat-completions-compatible endpoint via `--backend/--model` or
`QUITTARY_PLAN_BACKEND`/`QUITTARY_PLAN_MODEL`) proposes on top of the same
scan; output is validated by the manifest validators and falls back to
deterministic on any failure. `qtr plan submit` lands the draft as a
scope-change request - **the machine proposes, a human signs.**

### Continuity saver (the kill shot)
A project on a tree can be **completely removed from one computer,
dropped into another, and reopened without losing a drop of integrity**:
- bundle = registry + events + launcher + audit + scope + files_manifest
  (per-file sha256) + project description + ACL (user ids + roles only -
  NEVER password hashes, private keys, or session material)
- import verifies signature + checksums + audit chain + file hashes,
  remaps canonical_root to the new location, and reports per-file
  integrity
- the removed original is what it is - a delete; the bundle carries
  everything needed to resume

## Gates added

- G10: tree + users + auth (two gates)
- G11: project ACL + checkout + file inventory + locker declarations
- G12: continuity saver v2 (bundle covers files + description + ACL)
- G13: admin dashboard - authenticated write surface for all of it
