# Market positioning — landscape, differentiators, target market, marketing plan

Date: 2026-12-22 · Author: Devin research thread · Status: recommendation

Synthesizes the full dossier (`competitive-landscape.md`,
`community-signals.md`, `ip-theft-guards.md`, `pricing-reanchor.md`,
`external-audit-options.md`, `busl-grant.md`) plus new market-size
data into one positioning doc. Pairs with `name-audit.md` (the rename
decision lands before any of this goes public).

---

## 1. Market map — three overlapping markets, one product

**A. Freelancer/agency deliverable protection — the wedge (undersized
but desperate).** The pain numbers are brutal and sourced:

- Freelancers Union (5,358 respondents): **71% have had trouble
  collecting payment at some point; ~50% in a single year**; average
  loss **$5,968** (13% of annual income); 81% of nonpayment arrives as
  *late* payment; **<1% ever reach the legal system** — disputes are
  settled by whoever has evidence, which today is nobody.
- Skynova (510 freelancers surveyed): **65% had an invoice dispute in
  the last year**.
- Nobody sells a tool that makes deliverable disputes *winnable*.
  Bonsai/AND.CO-class tools sell invoicing; DocSend-class tools sell
  document viewing; escrow services sell trust for contracts that
  already have lawyers. The "prove what I shipped and who leaked it"
  layer is empty.

**B. Source-code escrow — the adjacent incumbent ($1.6–3.1B, 12–13%
CAGR).** NCC Group, Iron Mountain, EscrowTech et al. sell deposit-and-
release contracts to enterprises. Iron Giant is structurally a
*continuous, per-deliverable, cryptographic escrow*: instead of a
lawyered agreement covering one codebase, every traveler is its own
sealed, attested deposit. That reframing matters for marketing — the
buyer already understands escrow; we're "escrow that runs on every
handoff instead of once per contract."

**C. Agent governance — the growth market (est. $1.5–1.7B in 2026 →
$8.6–22B by 2031–33, 30–45% CAGR; Gartner rates agent management
platforms transformational).** Mordor, Stratistics, Meticulous,
MarketsandMarkets all converging: agent observability/governance is
the fastest-growing control-plane category, driven by EU AI Act
Art. 12 audit-logging and enterprise production deployments. Iron
Giant's model-user governance (clearance, caps, heartbeats, scope
approvals, audit chain) is a working implementation of what these
analysts describe — but the enterprise buyers in this market buy
compliance programs, not CLIs. Sequence it: credibility layer for
early adopters now, real market entry post-hosting.

## 2. Differentiators — the defensible set

Ordered by durability (hardest to copy first):

1. **Licenses the deliverable, not the app.** Every licensing vendor
   (Keygen, Cryptlex, the 2026 self-hosted wave) attaches licenses to
   running software. Nobody else treats a *project handoff* as the
   licensable unit. Two-year moat at minimum — it requires the
   traveler artifact model, which requires the whole architecture.
2. **Forensic attribution on code.** DocSend charges ~$250/mo and
   can't mark code; Digify's DRM needs a viewer forever. We mark
   arbitrary text/code per-recipient with verified provenance. The
   honest framing ("provable, not preventable") is a differentiator
   competitors can't copy without lying — a moat made of truthfulness.
3. **Provenance chain as legal evidence.** <1% of freelancers litigate
   because nobody can prove anything. The hash-chained, signed,
   sink-anchored traveler is dispute-grade by construction — and the
   analog-hole honesty makes the claim stronger, not weaker.
4. **Free-reader funnel.** Recipients pay nothing and verify
   everything — the asymmetric grant in `busl-grant.md` makes this a
   *legal* property, not just a pricing choice. No competitor can say
   "the person you deliver to pays nothing."
5. **Local-first, zero-dep, air-gappable.** The entire regulated/
   paranoid segment (CMMC-adjacent shops, defense subcontractors,
   finance) is a market no SaaS competitor can serve. Cooperative
   enforcement = no endpoint agents, no DLP breakage.
6. **Agent governance that dogfoods itself.** The planner-agent is a
   governed citizen of its own system — a live demo of the category
   pitch, not a slideware claim.

## 3. Target market — ICP ranked

| Rank | Segment | Why first/hard | Entry motion |
| --- | --- | --- | --- |
| **1** | **Freelance devs + micro-agencies** (2–10 people) shipping code/design to clients | The 65%-dispute stat is *this* segment; per-deliverable pricing ($149–299) is a pass-through contract line item; recipients are the next buyers | Comparison SEO + freelancer communities + the reader funnel itself |
| **2** | **Dev shops with subcontractors/offshore** | Seat model fits; scope-change workflow maps to real pain (sub leakage, over-share) | Founder-led sales; OSTIF/audit report as credibility |
| **3** | **Game-asset sellers** (FiveM/Tebex, WP-plugin parallel) | Asked literally "how do I prove this leaked copy is mine"; price-insensitive to $20/seat | Community presence; pitch = attribution not DRM |
| **4** | **Regulated/air-gapped shops** | No competitor can serve them; slow procurement | Long game; air-gap + zero-dep is the whole pitch |
| **5** | **Agent-governance buyers** | The analyst-validated growth market | Post-hosting phase; ride AI Act Art. 12 tailwind |

**Anti-markets (do not sell to):** enterprise DLP budget-holders (wrong
procurement — they buy platforms, lose to Proofpoint), and anyone
shopping for "developer DRM" (our honest posture deliberately fails
their test — good).

## 4. Marketing plan

**Positioning statement:**
> Iron Giant is the control plane for work that leaves your hands.
> Every deliverable ships as a signed, sealed, forensically-marked
> traveler — provable to you, verifiable by them, free for them to
> open. We can't stop a phone camera. We make every copy attributable
> and every leak provable.

**Message hierarchy** (each tier is a different buyer):
- Freelancer: *"Prove it was yours. Every time."*
- Agency: *"Deliverables your clients can verify, leaks you can prove."*
- Governance buyer: *"Agents are workers. Govern them like workers."*
- Category claim: *"Travelers — the work ships with its own record."*

**Channels, ranked by compounding value for a solo operator**
(channel-research basis: daily.dev/TryMy.App/supastack playbooks):
1. **The reader itself** — every traveler delivered exposes a new
   recipient to the verify UX and the brand. This is the actual
   growth loop; invest in the recipient experience like it's the
   landing page, because it is.
2. **Docs-as-landing + comparison SEO** — "DocSend for code,"
   "source code escrow alternative," "prove client received code" —
   high-intent, near-zero competition, years of shelf life.
3. **Show HN** — one-shot; the honest-posture framing ("attribution,
   not prevention") is the angle HN rewards; DRM framing is the angle
   HN destroys. Requires the repo + runnable demo live.
4. **Build-in-public with receipts** — literally our genre: publish
   verification stats ("1,204 travelers sealed, 0 disputes lost") —
   the channel research says audiences discount claims but not
   instruments. We *are* an instrument.
5. **dev.to/Hashnode tutorials** — task-shaped content: "how to prove
   a client leaked your code," "forensic watermarking in 20 lines."
6. **Fair Source listing + niche directories** (BetaList, DevHunt) —
   free, permanent, backs the BUSL publication moment.
7. **Community presence** — r/freelance, dev Discords, FiveM forums —
   member-first, answer-the-question-first, per TryMy.App rules.

**Launch sequence (tied to open decisions):**
1. Rename + license publication (BUSL grant + Apache reader path) —
   the trademark and license must be settled *before* first public use.
2. Repo public → security.txt, OSTIF intake, HackerOne CE.
3. Reader packaged standalone (`npm i -g <reader>`) — the funnel top.
4. Show HN + comparison pages live.
5. Invite trial opens → per-deliverable passes first, seats second.

**KPIs:** readers-verified count (funnel top), travelers sealed,
invite→paid conversion, disputes-won anecdotes (publishable receipts).

## 5. Open items this doc depends on

- Name decision (`name-audit.md`) — blocks everything public-facing.
- BUSL grant wording sign-off (`busl-grant.md`) — the recipient
  carve-out IS the funnel; get the wording reviewed.
- MoR: Paddle (per §8b) — pricing bands in `pricing-reanchor.md`.
- Copyright registration of major releases (~$65) — cheap enforcement
  insurance (`busl-grant.md` §7).

## Sources

- Freelancers Union nonpayment report: onlabor.org/wp-content/uploads/2017/05/FU_NonpaymentReport_r3.pdf + blog.freelancersunion.org NY survey (accessed 2026-12-22)
- Skynova invoice-dispute survey: skynova.com/blog/invoice-disputes-by-the-numbers (accessed 2026-12-22)
- Source code escrow market: futuremarketreport.com, valuates.com, htfmarketintelligence.com reports ($1.6–3.1B, 12–13% CAGR) (accessed 2026-12-22)
- Agent governance market: mordorintelligence.com ($1.68B→$8.62B), giiresearch.com/Stratistics ($1.6B→$12.5B), meticulousresearch.com ($1–1.5B→$15–22B), marketsandmarkets.com (guardrails $610M→$6.85B) (accessed 2026-12-22)
- Dev-tool channel playbooks: studio1hq.com, daily.dev, trymy.app, supastack.dev (accessed 2026-12-22)
