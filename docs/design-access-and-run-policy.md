# Design: capability grants, run policy, roster seats, changelog ACL

Status: IMPLEMENTED (commits `b6b442a`..`35fd26d`). Builds on
`docs/admin-tree.md` and the signed scope manifest (`src/qtr-scope.mjs`).
Modules: `qtr-tree.mjs` (clearance ladder + caps + roster),
`qtr-locker-gov.mjs`, `qtr-comments.mjs`, `qtr-changelog.mjs`,
`qtr-performance.mjs`, `qtr-bundle.mjs` (anonymization),
`qtr-run.mjs` + `qtr-scope.mjs` (deliverables + run policy).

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
| Clearances `viewer < operator < admin` | `qtr-tree.mjs` `CLEARANCES` | Extends to `master`/`owner`; admin becomes project-scoped — existing `admin_id` = owner (migration note below) |
| User kinds `human` / `model` | `USER_KINDS` | Agents are already first-class users |
| Invites | `issueInvite` / `redeemInvite` / `rescindInvite` | Already admin-locked, clearance + project list baked in at issue |
| Per-user content-tier override | `grantTier` (`max_tier`) | `confidential` reachable only by grant |
| Per-project assignment | `assignProject`, `canAccessProject`, `required_clearance` | Global + project-level access already split |
| File visibility | `effectiveTier`, `visibleFiles` | Per-user file allowlists at checkout |
| Admin action audit | `signedAudit` on every mutating tree op | Attribution already enforced |
| Task state machine | `TRANSITIONS` in `qtr-identity.mjs` | `decision`/`review` are the barrier states |
| Signed scope manifest | `qtr-scope.mjs` | Deliverable metadata rides inside a signed doc |

## 2. Capability grants (feature access)

### Clearance ladder (revised — owner decision 2026-12-22)

```
viewer < operator < admin < master < owner
```

- **`admin` is now PROJECT-SCOPED** — admin on one project is not admin
  on all. Global admin powers move up:
- **`master`** — all projects, all caps: creates/deletes org projects,
  approves org-scope tool additions, sees every roster. Grantable by
  owner ONLY, and granting master requires an explicit harm warning +
  acknowledgment (see below).
- **`owner`** — tree root (the `admin_id` minted at `createTree`). Sole
  authority to grant `master`; cannot be removed by anyone.
- Two caps are **non-delegable below master**:
  `create-project`, `delete-project` — org project lifecycle is a
  master/owner act, period.

**Master-grant warning:** when an owner grants `master` to any user, the
flow surfaces a harm summary and requires acknowledgment
(`--acknowledge-master`): enumerates what master can do (all projects,
all user management, org tool approval, project deletion). Skipping the
warning is not possible — it's a hard gate in `grant-cap`, not a docs
note.

### Capability registry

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
  - `performance-view` — read/write performance reports + comments (§5)
  - `issue-licenses` — mint grants on behalf of the org
  - `locker-add` — add tools to the locker *for yourself* (§7b)
  - `locker-add-org` — add tools *for the organization* (§7b)
  - `locker-use` — take tools out of the locker (§7b)
  - `locker-approve` — fulfill tool requests (§7b)
- `scope` — `'*'` (all projects on this tree) or a specific `project_id`.
  Scoping is the "manage it for all projects or a specific project"
  requirement; a project-scoped `manage-access` can only delegate caps
  scoped to that same project (no privilege escalation by delegation).
- Admin clearance implies **all** caps at `'*'` — no explicit grant needed.
- Every grant/revoke writes a `signedAudit` entry (`grant-cap` / `revoke-cap`).

### User lifecycle ops (all cap-gated)

- **Invite** — exists; gate moves from "admin only" to "admin OR
  `invite-users` cap." Invite can never mint a user with clearance or caps
  the inviter doesn't hold — and a **project-scoped** admin's invites can
  only name projects within their scope.
- **Grant master** — `qtr tree grant <user> --master --acknowledge-master`
  (owner only; the flag IS the warning acknowledgment).
- **Remove access** — `qtr tree revoke <user> --cap <cap> [--project <id>]`,
  or un-assign from a project (exists as `assignProject` inverse — add
  `unassignProject`).
- **Remove user** — new `removeUser`: sets `status: 'removed'` (tombstone).
  Not a hard delete: audit history keeps a resolvable actor, and a tombstone
  can't be re-registered under the same id squashing old attribution.
  Tombstoned users fail auth, sessions, invites, and seat counts.
- **Tombstone archive** — removal also produces a **downloadable archive**
  of the user's records (their entries, checkouts, performance data),
  access-locked behind `remove-users`/`manage-access`. The live tree keeps
  only the tombstone + resolvable actor id.

## 3. Employee roster + package seats

New `qtr tree roster` (dashboard card too):

```
{ users_active: 12, users_cap: 15, plan: 'membership', by_kind: {human: 10, model: 2} }
```

**Seats count HUMAN users only — agents (`model` kind) never count.**
(Owner decision, resolved.) `users_cap` compares `human` count to
`max_users`.

- **Cap source:** the org's own license grant on this installation
  (`max_users` field — a new plan dimension alongside grant seats). The
  grant is vendor-signed, so a tampered cap invalidates the signature and
  the install runs unattested — same cooperative boundary as `max_holders`.
- `users_cap: null` = no installed grant → local/dev mode, cap display
  "unlicensed", invite issuance ungated but banner-visible.
- Invite issuance refuses at cap (`seat cap reached`) — cooperative
  enforcement, consistent with the holder-seat model.

## 4. Changelog / audit visibility

Today `qtr serve`/audit reads are not per-user filtered. Requirement: an
employee's critical error isn't broadcast.

- Audit entries gain an optional `visibility` field:
  `public` (any user with project access) or `restricted` (admin +
  `view-changelog` cap + the entry's own actor).
- **Error-class entries** (`critical-error`, checkout refusals, failed
  verdicts on your work) default `restricted`; routine lifecycle entries
  stay `public`.
- Readers get filtered views: a user always sees *their own* entries
  (self-transparency), sees `public` entries for assigned projects, and
  `restricted` only with the cap. `qtr-verify` still verifies the full
  chain — visibility filters presentation, never the hash chain itself.
- **Log downloads** are cap-gated (`view-changelog` or higher).
  Records carrying sensitive material (e.g., employee records,
  performance data) are flagged `sensitive: <class>` in metadata, and
  downloads of flagged classes require `manage-access` — an extra step
  above ordinary log access.
- **Retention is per record class, configurable** — jurisdictions impose
  different minimums/maximums for employee records vs. operational logs,
  so classes (`audit`, `events`, `performance`, `employee-records`)
  each carry `retention_days` set by admin policy, not hard-coded. The
  tombstone archive is the sanctioned path for "keep what the law needs,
  evict the rest."

## 5. Performance tracking (manager-only)

New `performance` record class — per user, derived from existing signals:

- **Time in Quittary** — session bounds (`authenticate` → expiry/logout).
  Honest caveat: TTL is 8h, so this measures *signed-in* time, an activity
  proxy — not keystroke time.
- **Time on open deliverable** — task `active`→terminal durations plus
  checkout durations attributed per worker.
- **Success** — verdict accept/rework rates per user (the trust ledger
  already scores `recordVerdict`; this aggregates it per person).
- **Comments** — free-text notes on a user's report, writable and readable
  only by holders of a new `performance-view` cap (admin + whoever admin
  delegates — i.e., managers). The subject does NOT see their own report;
  self-transparency covers log entries, not evaluations.

`performance` records are `sensitive` class — download requires
`manage-access`, retention configurable per §4.

## 6. Run policy (auto-continue)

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

### 5c. Runner semantics (`qtr run <project>` — future)

- `barrier` = today's behavior: park at every `decision`/`review`.
- `auto` = verdict-accept → auto-assign next pending → build launch pack →
  dispatch to the assigned `model` user thread → await report. Still stops
  at `decision`/`review`.
- `auto-skip` = additionally auto-resolves **declared-skippable** barriers:
  - a `decision` auto-resolves only if the active deliverable declares
    `requires.human_input: false` AND the decision is one of the declared
    `requires.decisions` — undeclared judgment calls still park.
  - `decision` reports gain a `recommendation` field; auto-resolution
    **adopts the worker's recommendation** (owner decision: option (a) —
    the worker has the context; the system shouldn't invent judgment).
    Logged as `source: 'coordinator'` + policy version, so attribution
    survives: who recommended, what was adopted, under which policy.
  - a `review` auto-accepts only if `qtr-verify` + `qtr-probe` on the work
    product come back green.
  - a `soft` dependency whose predecessor auto-skipped stays skippable;
    a `hard` dependency forces a real review when the predecessor needed
    human input — this is "skip if possible," made mechanical.
- The `never` list is hard-coded in the transition layer, not policy —
  policy cannot opt into skipping checkout expiry, 2FA, suspect quarantine,
  disclosure caps, or seat caps. Fails closed by construction.
- Auto-resolutions record `source: 'coordinator'` + the policy version in
  the event — attribution survives, `qtr-verify` can report how much of a
  chain was auto-resolved.

### 5d. Gating

`run-policy` cap or admin required to set; the runner refuses to start
`auto`/`auto-skip` on a project whose deliverables lack `requires` blocks
(undeclared = human-gated by default — conservative bias).

## 7. Export anonymization (PII never leaves)

Owner rule: **a project that leaves Quittary must never expose
employee-identifying data.** Today audit entries carry `actor` user_ids
and `assigned_users` lists — both ship verbatim into bundles. New
export-time anonymization:

- **Human actor ids → role pseudonyms.** Exported audit/event entries
  render human actors as generic roles (`human interaction`,
  `decision made`, `reviewer`) — *not* real ids. Agent (`model` kind)
  activity may ship verbatim: agent ids aren't personal data.
- **`assigned_users` does not export** — receivers get counts, not names.
- **Tool declarations follow the same gate** — `locker_tools`/`requires.tools`
  reveal internal infra shape; exported manifests list *capabilities*
  (`shell`, `network-read`) not deployment-specific tool ids. Open
  question below on whether capability names themselves are sensitive.
- **If the receiver needs the real data**, the admin downloads the
  flagged records and sends them out-of-band — the bundle itself stays
  clean by default.
- **Verifiability tension — handled by commitment.** Masked `actor`
  fields change entry content, so exported entries can't recompute their
  original hash-chain. Design: each exported entry carries its ORIGINAL
  hash as `orig_hash` (a commitment). The exported masked chain re-chains
  on masked content — internally consistent — while `orig_hash` values
  let a later arbitration disclosure prove 1:1 correspondence with the
  real (unexported) chain. Receivers verify consistency today; an
  arbitrator can verify correspondence later.

## 7b. Locker governance + request workflow (owner spec, 2026-12-22)

The Power Tools Locker today is declarations + probes only — no
ownership or authorization. This makes it a governed resource.

### Ownership scope

Every locker tool gains `owner: '<user_id>' | 'org'`:
- **Adding for yourself** requires `locker-add` — your tools live under
  your ownership; nobody else can take them.
- **Adding for the organization** requires `locker-add-org` — org tools
  are takeable by anyone holding `locker-use` on the matching project.
- Admin implies both. `manage-access` holders can grant `locker-add` but
  NOT `locker-add-org` scoped wider than their own scope.
- **Org-scope additions use independent review by default** (see the explicit Individual exception in admin-tree.md): a
  `locker-add-org` declaration lands `pending-approval` and only a
  **master or owner** activates it. Org tools affect every project —
  the blast radius earns the second signature.

### Taking out

`locker-use` (cap, optionally project-scoped) is standing authorization
to check tools out on a checkout — per-use approval is the *resolution
gate* the locker doc already reserves for later (decrypt/2FA/revoke),
not v1.

### Request + comment routing (owner decision)

- **Tool requests route to the admins OF THAT PROJECT** — any user with
  admin clearance scoped to the request's project sees and fulfills the
  queue. Not a global queue, not a named individual.
- **Comments on deliverables queue for project-admin review** before
  display. The reviewing admin marks each:
  - `display` — shown as-is
  - `edit` — admin-edited; **original preserved**, rendered "edited by
    admin" (append-only principle — edits are metadata, never mutation)
  - `sensitive` — contains sensitive info; restricted-class visibility,
    visible to admin/master/owner and the commenter only
  Unreviewed comments are visible to project admins but not public.

### Deliverable-mapped tools + mid-work flags

`requires.tools` in the signed scope manifest (§5a) establishes needed
tools at project mapping — unchanged. NEW: mid-work **flag types** a
worker can raise on a task/deliverable:

| Flag | Meaning | Route |
| --- | --- | --- |
| `question` | needs an answer, lighter than a `decision` | queue for cap-holder response |
| `tool-needed` | discovered a gap vs declared `requires.tools` | flags a scope amendment — the signed manifest doesn't change silently |
| `tool-recommended` | advisory suggestion, not a need | informational |
| `tool-requested` | wants an existing locker tool | approval queue → `locker-approve` |
| `new-tool-requested` | wants a tool NOT in the locker | declaration proposal → `locker-add`/`locker-add-org` holder mints it, then request fulfills |

Requests are first-class auditable objects: `tool_requests: [{id,
tool_id|new_tool, requester, status: pending|fulfilled|refused, note}]`.
Refusals carry a reason; fulfilled requests record who issued.

### Hand-in enrichment

Terminal reports (`reportOutcome` → completed/review) gain optional
fields: `comment`, `questions[]`, `tool_requests[]` — so a human handing
in a deliverable can leave context, ask follow-ups, and file tool
requests in the same receipt.

## 8. CLI surface (proposed)

```
qtr tree invite <user-id> --clearance <c> [--projects a,b]     # invite-users cap
qtr tree revoke <user-id> --cap <cap> [--project <id>]         # manage-access cap
qtr tree grant  <user-id> --cap <cap> [--project <id>]
qtr tree unassign <user-id> --project <id>
qtr tree remove <user-id>                                      # remove-users cap (tombstone)
qtr tree roster                                                # seats vs plan
qtr run <project> [--policy auto|auto-skip]                    # run-policy cap
qtr locker add <tool> --capability <cap> [--org]               # locker-add / locker-add-org
qtr locker take <tool> [--project <id>]                        # locker-use
qtr locker request <tool|--new "<desc>" --capability <cap>>    # any worker
qtr locker requests [--pending]                                # locker-approve queue
qtr locker fulfill <request-id> | refuse <request-id> --reason <r>
qtr tree project create <project-id> ...                        # master/owner only
qtr tree project delete <project-id> [--confirm <id>]           # master/owner only
qtr tree grant <user-id> --master --acknowledge-master          # owner only
```

## 8b. Commercial model (owner decisions, 2026-12-22)

**No free tier.** Distribution shape:
- **Gated trial only** — invite-keyed access. An issued invite token
  doubles as the checkout gate key ("key entry at checkout") or unlocks
  an invite-only page. The tree's existing `issueInvite`/`redeemInvite`
  machinery is the literal mechanism — a trial is an invite scoped to an
  eval-grade plan. Same gate serves tester onboarding.
- **Promotions** — "first deliverable free" = a bounded campaign invite
  variant (time-boxed or single-grant), not a standing free tier.

**Pricing = base + seats + projects** (not flat tiers):
| Segment | Shape |
| --- | --- |
| Solo | base incl. ~5 projects; **add seats, add project rooms** as line items |
| Company | verified + declared org; starts ~10 seats / 15 projects |
| Large (100+ seats, unlimited projects) | negotiated contract, invoiced |

Sink plan schema gains `max_users` (roster §3) and `max_projects` —
enforcement is cooperative: the org's signed grant carries the caps, a
tampered cap invalidates the signature and runs unattested. "Verified and
declared" = a signed org declaration on the sink account record;
contract tier is a manually-issued grant.

**MoR analysis (research-backed, 2026-12-22):**
| Criterion | Paddle | Stripe Managed Payments |
| --- | --- | --- |
| Base+seats+projects model | Native: multi-item subscriptions (1–100 items), per-item quantity, per-seat prices, proration to the minute | Native: Stripe Billing subscription items + quantities + metered |
| Contract tier (100+ seats) | Manual invoices (draft→issue, bank transfer), auto-creates subscription | Stripe Invoicing, net terms — more mature |
| Trial/key gate | Discount/promo codes + our gated page | Promo codes + our gated page |
| Take rate | ~5% + $0.50 flat | ~3.5% + processing (~2.9%+$0.30) + intl/FX/Billing add-ons ≈ 7%+ effective |
| Maturity | GA, indie-proven | Launched Apr 2025; limited seller regions (US ok), fewer knobs exposed |
| Lemon Squeezy | — | Dead (processing ends 2027-03-31) |
RECOMMENDATION: **Paddle.** Your model is literally its headline feature
set; cheaper effective rate; manual invoicing covers the contract tier.
Revisit Stripe MP only if volume justifies custom pricing.

**Pricing re-anchor (research, 2026-12-22 — `research/pricing-reanchor.md`).**
Forensic attribution is a price *dimension*, not a higher price *level* —
yet. The $10k+ tools (FTK, AXIOM, Vanta, Proofpoint ITM) sell
vendor-certified provability through quote-sales; ours is self-generated
machinery *for* provability. The legitimate anchor is licensed protection
toolkits: VMProtect sells code protection to indies at $999-2,499
one-time — same product shape, 10-30x a dev seat-year.

| Band | Shape | Anchor |
| --- | --- | --- |
| Solo | $29-59/mo base (~5 projects) + $10-20/seat + project rooms | under VMProtect-personal's $400-700/yr annualized |
| Company | $150-400/mo (~10 seats, 15 projects) + seat/room items | beats Digify $150 / Imatag ~$300 on capability; under the $500 quote floor |
| Per-deliverable | $149-299 ONE-TIME per protected handoff, invite-minted | HelpRange Deal Room Pass; monetizes freelancers' per-contract sales; inverts "first deliverable free" into a promo |
| Contract | $25k+/yr negotiated | SCA/insider-risk entry quotes |
| Assurance | **not priced yet** | becomes real with hosted anchor + monitoring — then Vanta-class anchors apply |

Structural:
- **JetBrains perpetual-fallback** — 12-month continuity → perpetual on
  installed version. Customers keep their audit chains; honest fit for a
  licensed toolkit.
- **Metered deliveries = the assurance bridge** — Imatag's per-asset×copy
  model maps to sealed travelers; a per-delivery line item unlocks when
  the sink can attest delivery counts.
- **Marketing ceiling**: do NOT anchor against $10k+ tools ("who
  certifies your evidence?" is unanswerable yet). Capability-level claim:
  *"DocSend charges $250/mo and can't mark code; we mark every file and
  prove the chain."*
- Paddle metering (verified 2026-12-22): usage-based billing exists but
  is **early-access/waitlisted** and is a *prepaid-credit* model
  (allowances grant a balance per period; meters draw it down — no
  per-unit invoice charges). Per-deliverable v1 therefore ships as
  **prepaid packs** (one-time price + allowance) or manual invoice;
  native metering when Paddle UBB reaches GA.
- Remaining opens: Company band needs the verified-org declaration;
  $29 vs $59 settles on invite-trial conversion data, not research.

## 9. Open questions for owner

RESOLVED:
1. ~~Do `model` users count against `max_users`?~~ **No — humans only.**
2. ~~Tombstone expiry?~~ **Tombstone = access-locked downloadable archive;
   retention is per record class, configurable (jurisdictions vary).**
3. ~~Decision auto-resolve output?~~ **Adopt the worker's `recommendation`
   field; logged with attribution.**
4. ~~Changelog granularity?~~ **Hybrid: per-entry sensitivity flags +
   manager-only derived reports (performance).**
5. ~~PII in exports?~~ **Never. Human actors pseudonymize to role labels;
   agent work may ship verbatim; tools export as capabilities only;
   real data travels only via admin-downloaded flagged records.**

6. **Are capability names themselves exportable?** (RESOLVED)
   DECISION (owner-approved): export **`required` capabilities only**,
   collapse optional tools to a count. `assessNeeds` needs the required
   set for the receiver-side readiness report; optional-tool shape is
   pure disclosure with no receiver need.
   RESEARCH BASIS: capability/tool enumeration is a rated attack surface
   (Bright Security: "MCP Tool Inventory Disclosure" = Medium finding —
   enumerated names enable targeted prompt injection, attack-path
   prioritization, infra inference). Our exposure is a licensed receiver
   not a public endpoint — but the combination leak
   (`credentials`+`deploy`+`payment` sketches a payments pipeline) is the
   part worth denying.

7. **`decision` with no `recommendation` under auto-skip?** (RESOLVED)
   DECISION (owner-approved): **park**, tagged `indeterminate`, surfaced
   for human review. A worker that can't recommend has no basis for
   auto-approval — and if missing recommendations still proceeded,
   workers could learn to withhold them to skip deliberation.
   RESEARCH BASIS: unanimous fail-closed consensus — AWS Agentic AI Lens
   AGENTREL02-BP05 (ambiguous → reviewers or safe defaults, never
   proceed); Microsoft Agent Governance Toolkit ADR-0030
   (`require_approval` is suspended, not allowed — fail closed on
   timeout/malformed; "an uncertain result becomes indeterminate and
   escalates instead of being retried blindly").

8. **Performance "time" fidelity?** (RESOLVED)
   DECISION (owner-approved): **two-tier.** Default = session-bound
   (signed-in) + deliverable-time (active→terminal). Opt-in
   `performance_heartbeats` per-project flag, `sensitive` class, doc-noted
   that EU deployment may need works-council consultation.
   RESEARCH BASIS: (a) technical — WakaTime heartbeats, ±16ms precision,
   but honest trackers disagree >2x on the same day (AW 52m vs WakaTime
   1h47m): definitions drive the number, not resolution; (b) legal —
   GDPR Art. 88 + WP29 Opinion 2/2017 require least-intrusive,
   proportionate monitoring; Germany §87 BetrVG mandates works-council
   co-determination before performance-monitoring tech; France requires
   CSE consultation; Spain requires attendance clocking (not
   surveillance). Coarse default keeps the product legal-safe.

9. **Category vocabulary** (RESOLVED): the verified-handoff object is a
   **"traveler"** — an artifact that moves between machines carrying its
   papers (signed manifest + grant) and collecting stamps (pins,
   receipts, anchors). Adopted as category language, not product name —
   it's descriptive vocabulary like "package" or "container"; weak
   trademark is a feature of a category term, not a bug. Chosen over
   "ingot" (static — doesn't move) and "lading" (semantically perfect,
   nobody knows the word).
