# BUSL / Additional Use Grant design — precedents and recommended wording

Date: 2026-12-22 · Author: Devin research thread · Status: analysis + draft wording (owner decision + counsel review recommended)

Purpose: design the license posture for publishing the Iron Giant repo
(source-available for EAR path-A + trust signal) while keeping the
toolkit paid (base+seats+projects+per-deliverable, invite-minted
licenses). Answers the six questions below with actual grant texts,
then recommends a structure and supplies ready-to-paste wording.

Cross-references: `research/compliance-checklist.md` (EAR published-
source path), `research/external-audit-options.md` (public repo unlocks
OSTIF/HackerOne CE), `research/pricing-reanchor.md`, `SECURITY.md`
(cooperative-enforcement model — the license is legal enforcement, not
the technical layer).

**Mechanics recap (BUSL-1.1 base terms, verified against MariaDB's
template):** the base license already grants "copy, modify, create
derivative works, redistribute, and make **non-production use**" — the
Additional Use Grant only *widens* into production use. Change Date ≤
4 years → converts to the Change License. The Licensor parameters are
the only customizable text.

---

## 1. Q1 — Precedent table: what adopters actually wrote

| Adopter | Additional Use Grant (paraphrased from actual text) | Restriction level | Business model protected | Change terms |
| --- | --- | --- | --- | --- |
| **MariaDB MaxScale** | "use... with a total of **less than three server instances in production**" | **Hardest** — scale cap; real deployments need a paid license | Enterprise licenses | 2–3yr → GPLv2+ |
| **CockroachDB (2019 BSL)** | "may not use... for a **Database Service**" (commercial offering letting third parties control schemas) | Non-compete only — unlimited self-hosted production was free | Their paid/cloud tiers | 3yr → Apache-2.0 |
| **CockroachDB (Nov 2024 → CSL)** | Not BUSL — fully proprietary license; license *required to use at all*; free tier = <$10M revenue, **mandatory telemetry**, annual re-attestation | Maximal | Everything | none |
| **HashiCorp (2023)** | production use allowed "provided... not... offering the Licensed Work to third parties on a hosted or embedded basis **to compete with** HashiCorp's paid versions"; internal hosting ≠ competitive; non-paid products ≠ competitive | Non-compete only — virtually all use free | HCP cloud | 4yr → MPL-2.0 |
| **Sentry (2019 BUSL)** | "provided that you do not use the Licensed Work for an **Application Monitoring Service**" (third parties benefiting from monitoring features) | Non-compete only — self-hosted production free | sentry.io | 3yr → Apache-2.0 |
| **Sentry/Codecov (Nov 2023 → FSL-1.1)** | Fixed text — Permitted Purpose = anything except "Competing Use" (substitute service, same/similar functionality, or substitute for *any product the licensor offers using the software*); expressly permits internal use, education, research, professional services for licensees | Non-compete | SaaS | 2yr → Apache-2.0 or MIT |
| **Keygen — FCL-1.0** (their own license) | FSL's non-compete Permitted Purpose **plus** Limitations: "must not move, change, disable, or circumvent the license key functionality... or modify protected portions to enable access without a valid license key or remove protected functionality" | Non-compete + **anti-circumvention of license-keyed features** | Self-hosted licensing + SaaS | 2yr → Apache-2.0 or MIT |
| **Airbyte — ELv2** | Everything except: hosted/managed service for third parties; **circumventing license-key functionality**; removing notices | Non-compete + key protection; no conversion | Airbyte Cloud + EE keys | none |
| **TimescaleDB** | **Split license, one repo**: Apache-2.0 everywhere except `/tsl` dir (Timescale License = non-compete + some paid features); per-file headers, separate `-tsl` binaries, `APACHE_ONLY` build flag | Mixed | Community vs commercial features | n/a |

**Answers to the sub-questions:**
- Restrictive/near-zero vs permissive: MariaDB is the hard-grant
  precedent (production scale capped at 3 instances). Cockroach CSL is
  the "all use licensed" precedent — but they left BUSL to do it.
  Everyone else (HashiCorp, Sentry, Cockroach-BSL) chose permissive
  internal-use + non-compete, because their fear was a *hosted clone*,
  not freeloading users.
- **Anyone monetize the toolkit itself under BUSL?** MariaDB is the
  only canonical example of a usage-restricted grant — and it's the
  *original* BUSL use case (MaxScale is proxy infrastructure, not a
  hosted service). Keygen's FCL is the modern toolkit-shaped answer:
  license-key-gated functionality inside a mostly-permissive license.
- **"No production use without issued license" + commercial license on
  top:** the direct precedent is Cockroach's CSL (reception: grumbling
  but accepted — they're a database buyers need; Iron Giant has no such
  lock-in yet). Under BUSL the same posture is reached with a
  restrictive grant — defensible, but read the OpenTofu lesson (§5):
  the community punishes *changes to established OSS*, not
  source-available-from-day-one.

## 2. Q2 — The recipient problem

Unique to this product: licensed users ship sealed travelers to
recipients who must run `ig-receive`/`ig-verify`/`ig-probe` — under an
all-production-licensed grant, every recipient needs a paid seat.

**Three mechanisms that solve it, in order of precedent strength:**

**a) Asymmetric grant (one license, use-scoped carve-out)** — write the
Additional Use Grant to permit recipient-facing use only. No BUSL
adopter has done exactly this (their carve-outs are by *purpose
category*: non-compete, not by *feature class*), but BUSL grants are
free text — the mechanism is the grant's whole point. Wording in §4.

**b) Split-license (TimescaleDB pattern)** — the proven pattern: one
repo, per-directory licenses. `src/` core stays BUSL; a `src/` subset
(or a separate small package) containing the receive/verify/probe path
ships Apache-2.0. TimescaleDB runs exactly this (Apache dirs + `/tsl`
dirs + per-file headers + APACHE_ONLY build); Cockroach ran
BSL+CCL+MIT in one repo for years. For Iron Giant: `dist/` verify
binary or a `ig-reader/` subpackage under Apache-2.0 — recipients get
a real open-source reader, the funnel survives untouched. **This is
also the cleaner engineering answer**: the verify path is the trust
surface you *want* strangers auditing anyway.

**c) FCL's protected/unprotected split** — under FCL, only license-key
*protected functionality* is restricted; unprotected functionality is
usable for any non-competing purpose. If verify/receive simply isn't
key-gated, FCL permits recipients by construction. Same outcome as (b)
without a second license.

Recommendation: **(a) or (b)** under BUSL; (c) if FCL is chosen (§4
comparison). My lean is **(b)** — it makes the recipient path
unambiguous forever (even after conversion or license changes), and
the reader is exactly the code you want maximally scrutinized.

## 3. Q3 — Trial/eval under a restrictive grant

- **Trial works without any grant**: BUSL's base terms already permit
  *non-production* use — an invite-gated evaluation is legally covered
  by the base license; the invite system is a commercial/practical
  gate, not a license requirement. (The clean version: grant says
  "evaluation," product enforces the invite.)
- **Zero-grant BUSL + commercial eval license** is viable — no grant
  means only non-production use is licensed; the production license
  becomes the commercial document. Cockroach's CSL is the stricter
  sibling (all use licensed). No BUSL adopter ships truly zero-grant
  because all of them *wanted* free production use for adoption.
- **FSL vs BUSL for this model**: FSL's Permitted Purpose is "anything
  except Competing Use" — it *cannot* express "all production use
  requires a license." FCL can express it only via the key-circumvention
  clause (production use is fine; the *licensed features* aren't
  reachable without a key). If Iron Giant's paid features ARE the whole
  product, FCL ≈ "source available, key required" — actually a tight
  fit. But BUSL's restrictive grant is more explicit about *why*:
  production licensing is the rule, not just a technical gate.
- **Fair Source framing**: fair.io lists FSL (flagship), FCL (license-
  key variant), and BUSL (alternate). Keygen — the licensing-as-a-
  service comp — is a Fair Source member using FCL. Being in the Fair
  Source ecosystem is free positioning ("source available, honest
  monetization"); "Fair Core" is arguably a better marketing fit for a
  *toolkit* than BUSL's baggage.

## 4. Recommended structure + draft wording

**Recommendation: BUSL-1.1 with a restrictive, asymmetric grant +
split-license the reader path. Rationale:** BUSL is the established,
most-litigated-adjacent template; the grant mechanism exists precisely
for this customization; and the recipient problem is solved twice
(grant carve-out + Apache reader = belt and suspenders). Alternative
presented below for completeness.

### Option A (recommended): BUSL-1.1

```
Business Source License 1.1

Parameters

Licensor:           [Nate Katz / entity name]
Licensed Work:      Iron Giant version ___ and later.
                    The Licensed Work is (c) 2026 [Licensor].
Additional Use Grant: You may make production use of the Licensed Work
                    solely for the purposes of (a) evaluating the
                    Licensed Work under an evaluation invitation issued
                    by the Licensor, and (b) receiving, opening,
                    verifying, inspecting, and exporting Deliverables
                    produced by users holding a valid commercial
                    license granted by the Licensor ("Licensed
                    Deliverables"). All other production use requires
                    a valid commercial license granted by the Licensor.
                    Production use does not include exercising rights
                    in a Licensed Deliverable itself.
Change Date:        [Change date — recommendation: 2-3 years after
                    first public release of each version]
Change License:     Apache License, Version 2.0
```

Notes on the wording:
- (a) puts the trial inside the grant explicitly — redundant with
  base non-production rights but reads as a feature, not an exception.
- (b) is the recipient carve-out: verify/receive/inspect/export on
  *received* travelers is free forever. The last sentence guards
  against a strained reading that using delivered *code* is itself
  "use of the Licensed Work" — it isn't; deliverables are outputs.
- No seat-count freebie (unlike MariaDB) — matches "no free tier";
  invites are the funnel, not the license.
- Change License Apache-2.0 over GPL: maximum eventual-adoption
  goodwill; GPL change license (MariaDB's choice) mainly protects
  against competitors reusing converted code — irrelevant if your moat
  is the service + fresh versions, not 3-year-old code.

Plus **Option A1 (the Apache reader)**: mark `ig verify`, `ig receive`,
`ig probe` + their module deps (`giant-bundle` read path,
`giant-license` verify, `giant-mark` decode) Apache-2.0 via per-file
headers + a `LICENSE-APACHE` at repo root noting the directory map —
TimescaleDB pattern verbatim.

### Option B (viable alternative): FCL-1.0-ALv2

If Nate prefers the fair-source brand + a battle-cousin template
written by a licensing company: FCL makes non-competing use legal but
forbids circumventing license-key-protected functionality. Fits iff
the grant/gate machinery is technically identifiable as "license key
functionality" — which `giant-license`'s signed grants literally are.
The recipient path is solved by leaving verify/receive unprotected.
Trade-offs: less precedent weight than BUSL; the license's force is
"don't disable the key check," not "don't use without license" —
stronger technically but thinner legally for a solo operator.

### Option C (rejected): Cockroach-style fully proprietary (CSL-equivalent)
Works but forfeits the BUSL conversion promise, the fair-source/OSS
adjacency, and the community/audit goodwill the public repo is meant
to buy. Given EAR path-A motivation, the conversion clock is a
*feature* (old versions go Apache on schedule — honest, verifiable).

## 5. Q4 — Contribution terms

- **CLA, not DCO, for BUSL repos.** HashiCorp's CLA is the template:
  non-exclusive copyright + patent license covering use "in commercial
  products" — that's what preserves dual-licensing (the right to sell
  commercial licenses over contributed code). DCO only certifies
  provenance; it grants the project nothing beyond the contribution's
  inbound license. The DOSP survey (OSI) confirms: BUSL projects that
  accept outside code do so under CLA.
- HashiCorp gates it with a PR bot (cla.hashicorp.com); Sentry/Cockroach
  use CLA-assistant-class tooling. A solo version: a CONTRIBUTING.md CLA
  checkbox + record — light but real.
- **Declining outside PRs entirely**: legally cleanest (single-author
  copyright, zero CLA machinery, zero inbound-license taint). Real
  cost: external bugfixes/contributions stop — community-signals says
  fix-prone early adopters *will* offer them; and a "no PRs" posture
  slightly undercuts the open-code trust signal. Middle path used by
  several BUSL projects: **issues welcome, PRs on invitation** — the
  invitation carries the CLA signature.

## 6. Q5 — Change date / change license

- Community consensus: 4yr (BUSL max) reads as "token effort" —
  Sentry's own criticism before moving to FSL's 2yr. MariaDB does 2–3yr;
  Sentry did 3yr→Apache, now 2yr via FSL; Cockroach BSL was 3yr→Apache.
- **Toolkit recommendation: 2 years → Apache-2.0.** Fast-moving dev
  tool: a 2-year-old version is already stale; the conversion promise
  is cheap credibility. Apache-2.0 (patent grant) over MIT; MPL-2.0 is
  acceptable but Apache is friendlier to enterprises that adopt the
  converted version.
- **OpenTofu lesson**: the fork was caused by re-licensing an
  established Apache project *to* BUSL amid a competitor-fork
  environment — not by BUSL or its grant specifics. The grant was
  permissive; the grievance was *change* and *corporate control*.
  Source-available **from day one** avoids the bait-and-switch charge
  entirely — the repo was never open source, so nobody's rights get
  taken away. This supports publishing under the chosen license before
  any meaningful community forms.

## 7. Q6 — Enforcement

- **No BUSL litigation precedent exists yet.** The only enforcement on
  record: HashiCorp's April 2024 **cease-and-desist to OpenTofu**
  (alleging BSL code in the `removed` block), plus earlier notice
  letters to OpenTofu sponsors (Aug/Nov 2023). OpenTofu proved MPL-2.0
  provenance and moved on; no suit followed. The practical enforcement
  stack is: C&D → DMCA takedown to hosts → litigation (threatened, not
  used).
- **US copyright registration is required to sue**: 17 U.S.C. §411(a) —
  no infringement action until the Copyright Office *registers* the
  claim (Fourth Estate, S. Ct. 2019: filing ≠ registration). And
  §412: statutory damages + attorney fees only if registered within
  3 months of first publication (or before the infringement).
  Cost: ~$45–65 per online application; timeline months. **Action:
  register each major release** — cheapest legal lever in the whole
  stack, and it pairs with the forensic-marking evidence chain
  (`ip-theft-guards.md`): the mark finds the leak, registration makes
  the claim worth bringing.

---

## Sources

- HashiCorp BSL text: https://www.hashicorp.com/en/bsl + github.com/hashicorp/terraform/blob/main/LICENSE (accessed 2026-12-22)
- Sentry BUSL→FSL history: https://blog.sentry.io/relicensing-sentry + blog.sentry.io/introducing-the-functional-source-license-freedom-without-free-riding + github.com/getsentry/sentry LICENSE files (accessed 2026-12-22)
- FSL spec: https://fsl.software/ (accessed 2026-12-22)
- MariaDB BSL projects/grant: https://mariadb.com/projects-using-bsl-11/ + MaxScale LICENSE files (accessed 2026-12-22)
- CockroachDB BSL grant (Oxide RFD quote): https://rfd.shared.oxide.computer/rfd/0508 + 2024 CSL change: techcrunch.com/2024/08/15/cockroach-labs-shakes-up-its-licensing, github.com/cockroachdb/cockroach commit c0274df (accessed 2026-12-22)
- FCL spec + text: https://fcl.dev/ + github.com/keygen-sh/fcl.dev + keygen.sh/license (accessed 2026-12-22)
- Fair Source: https://fair.io/licenses/ + https://fair.io/companies/ (accessed 2026-12-22)
- TimescaleDB split license: github.com/timescale/timescaledb LICENSE + issue #922 + medium.com/timescale blog (accessed 2026-12-22)
- ELv2 text: elastic.co/licensing/elastic-license + airbytehq/airbyte LICENSE + docs.airbyte.com/community/licenses (accessed 2026-12-22)
- HashiCorp CLA: https://www.hashicorp.com/en/cla + cla.hashicorp.com + blog (accessed 2026-12-22)
- DOSP survey (OSI-commissioned): https://opensource.org/wp-content/uploads/2024/01/Delayed_Open_Source_Publication.pdf (accessed 2026-12-22)
- OpenTofu C&D: opentofu.org/blog/our-response-to-hashicorps-cease-and-desist + legal-documents PDFs (accessed 2026-12-22)
- Copyright registration: 17 U.S.C. §411, §412 (uscode.house.gov) + Fourth Estate v. Wall-Street.com 17-571 (accessed 2026-12-22)
