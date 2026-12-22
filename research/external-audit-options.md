# External audit options — accredited auditors, certifications, and free paths

Date: 2026-12-22 · Author: Devin research thread · Status: inventory + sequenced recommendation

Purpose: who outside the local network can credibly audit Iron Giant —
accredited auditors, what certifications exist, what they cost, and
which paths are free. Companion to `research/audit-toolchain.md` (the
self-run tooling) and `research/pricing-reanchor.md` (the assurance
market this product sells into).

**The coupling that frames everything:** most free/external audit paths
require a public repo. The EAR path-A decision (publish source → no
export filing) and the audit decision are the same door — opening it
unlocks OSTIF funding, Alpha-Omega, HackerOne Community Edition, and
university programs simultaneously.

---

## 1. Accredited auditors — where they are and what they cost

### Boutiques that fit Iron Giant's shape (crypto + source + licensing)

| Firm | Where | Shape | Reported cost |
| --- | --- | --- | --- |
| Cure53 | Berlin | Code review, crypto, web/mobile; ~public report archive | Quote; reported "low-mid five figures" per review |
| Trail of Bits | NYC | Research-led software assurance; sizes engagements in person-weeks; 667 public reports | Quote; reported "mid five to six figures" |
| Include Security / Doyensec | US | Specialist web/API/source review | Quote |
| NCC Group | UK/global | Enterprise assurance for regulators/boards | ~$20k–100k+ per engagement |
| Fixed-price boutiques (Pentestica et al.) | EU | Named-scope fixed price | $2,500–5,500 for one app/API; infra $5k–12k |
| Platform PTaaS (Cobalt, Synack, Bugcrowd, HackerOne) | US | Credits/subscription, curated researcher pool | Quote; typically $10k+/yr programs |

Market benchmarks for a manual web-app/API pentest: **$4k–12k for a
small scope**, $10–25k mid-size; day rates $850–2,500/tester-day.
AI-driven autonomous tests: $3k–4k (fast but miss business-logic
flaws — for a licensing/authorization product, business logic IS the
surface, so autonomous-only is insufficient).

The fit read: Iron Giant's audit surface is **code + crypto + custom
authorization logic**, not a web app — Cure53/ToB-class boutiques are
the natural vendors; platform PTaaS is the wrong shape.

### Certification bodies (for attestations, not pentests)

- **SOC 2** (AICPA trust services): issued by CPA firms only. Small-
  company prices: Type 1 $6k–15k, Type 2 $9k–32k (BD Emerson publishes
  list prices); typical startup year-one total $25k–60k including the
  compliance platform + pentest + 100–300 internal hours. SOC 2 attests
  the *service organization's* controls — premature for a solo,
  local-first vendor; it becomes relevant if the ig-sink hosted service
  sells to enterprises.
- **ISO/IEC 27001:2022**: certification bodies charge ~$8k–17k for the
  Stage 1+2 audit at small-company headcounts (auditor-days are fixed
  by the ISO/IEC 27006 table); year-one total ~$14k–28k including
  platform/internal audit; **3-year subscription** (surveillance
  audits + recert). Same applicability caveat as SOC 2.
- **Common Criteria**: the heavyweight product certification —
  six-figure+ engagements, multi-month; relevant only if government/
  regulated procurement ever requires it. Not on the roadmap.

## 2. Free and funded paths (the ones that need a public repo)

- **OSTIF (Open Source Technology Improvement Fund)** — the standout.
  Nonprofit that has coordinated 20,000+ hours of audits for 100+ OSS
  projects, raised $3M+, finds sponsors to cover *all or most* audit
  cost for maintainers, negotiates up to ~30% below firm rates, and
  manages the engagement end-to-end (scope → team selection → results).
  Typical engagement scope is $30k–200k worth of work; OSTIF's job is
  finding the funding, not charging you. They've funded audits of
  cryptography, supply-chain, and licensing-grade projects.
  ostif.org/get-an-audit (accessed 2026-12-22).
- **Alpha-Omega (OpenSSF + Anthropic/AWS/Google/Microsoft/OpenAI)** —
  ~$5.8M/yr, 60+ security audits funded in 2025, dedicated security
  staff grants to critical OSS. Bar is higher ("critical open source"),
  but it's the pipeline for post-traction. alpha-omega.dev (accessed
  2026-12-22).
- **HackerOne Community Edition** — free bug-bounty program for
  eligible OSS projects: coordinated disclosure, private hacker
  invites, triage tooling; only cost is a 5% processing fee on any
  bounties paid. hackerone.com/company/open-source-community (accessed
  2026-12-22).
- **University programs** — security capstone/thesis collaborations
  exist and take outside projects: UC Berkeley MICS runs a formal
  web-app security-testing course (~9 apps/yr, ~$7k internal cost —
  campus-internal but the model is replicable); University of
  Melbourne's TrustedThings does industry-funded security research;
  OUSPG runs audit days on real projects. Realistic route: a master's
  capstone or a professor's security course adopting the repo as a
  semester target. Opportunistic, not guaranteed — worth outreach to
  local programs.
- **Self-hosted VDP** — security.txt + a public security@ channel is
  free and expected; 26% of researchers won't work outside platforms
  (Intigriti survey), so platform + VDP together capture the most
  reports.

## 3. In-kind compensation — trading licenses for reviews (owner offer)

Nate's offer: time-bound subscriptions at varied sizes to accredited
auditors who help. Assessment:

- **Works for**: independent security researchers in-domain — the
  self-hosted license-server authors (Keygate, seatkey, Keyfern
  ecosystem), agent-governance builders, freelance pentesters who ship
  client deliverables, university security labs. They are the auditor
  pool AND the customer segment; a Deliverable-tier year is real
  compensation to them.
- **Doesn't work for**: boutique/enterprise firms (payroll businesses —
  they need the product free *anyway* to audit it) and CPA attest firms
  (AICPA independence rules bar non-fee compensation — SOC 2 must stay
  cash-only).
- **Independence hygiene**: a license paid *as compensation* should be
  disclosed in any public report. Cleaner shape: grant audit access
  free (required regardless), pay cash/OSTIF-funded for the review
  itself, and separately offer researchers normal seats *as users*.
- **Mechanism already exists**: `issueInvite` → eval-grade plan →
  TTL'd grant mints scoped, time-boxed auditor seats natively —
  including grants restricted to the trust-boundary modules under
  review.

## 4. Sequenced recommendation

| Phase | Action | Cost |
| --- | --- | --- |
| Now (pre-testers) | Run the self-audit stack from `audit-toolchain.md` — fast-check on parsers, tsc --checkJs, Semgrep+custom rules, Bearer, gitleaks, coverage | $0 |
| If/when repo goes public (EAR path A) | Publish → security.txt/VDP → **OSTIF intake** (they help source funding for the crypto/trust-boundary review) + **HackerOne CE** + university capstone outreach | $0–5% bounty fees |
| Pre-tester gate | Fixed-price small-scope manual pentest on the trust-boundary modules (grant verify, seal, cap gates, mark embed/decode) — Pentestica-class or a boutique | $2.5k–12k |
| Post-revenue | Cure53/ToB-class source + crypto review, public report as marketing (their public-report culture is itself a trust asset) | $20k–50k+ |
| Enterprise phase | SOC 2 Type 2 / ISO 27001 only when hosted sink sells to orgs that ask | $25k–60k/yr |

The honest ordering argument: the trust-boundary is ~6 modules — a
*scoped* boutique review of just `giant-license`, `giant-seal`,
`giant-tree` (cap gates), `giant-bundle`, `giant-mark` is a days-not-
weeks engagement at the low end of the market, and it's the only
external claim ("independently reviewed") that would let the marketing
say something the research says never to claim without basis.

---

## Sources

- Pentest market pricing: secureleap.tech/blog/penetration-testing-cost-startup-pricing; pentestica.com/pricing; wardenbit.com/posts/web-application-penetration-testing-cost-small-businesses-2026; kanopylabs.com/blog/how-much-does-penetration-testing-cost-for-startups (accessed 2026-12-22)
- Vendor landscape: pentestingcost.com/vendor-comparison + /vendors/trail-of-bits-pricing; atlantsecurity.com/blog/top-penetration-testing-companies; pentestcompare.com/providers/cure53 (accessed 2026-12-22)
- OSTIF: ostif.org/, /why-ostif/, /get-an-audit/, /audits/ (accessed 2026-12-22)
- Alpha-Omega/OpenSSF: alpha-omega.dev/ + 2025 annual report; openssf.org/blog/2026/03/17 $12.5M investment (accessed 2026-12-22)
- HackerOne CE: hackerone.com/company/open-source-community (accessed 2026-12-22)
- Bug bounty platform vs self-hosted: intigriti.com/blog/news/what-bug-bounty-platform-what-are-alternatives + selfhosting-vs-platform PDF; severitylabs.com/blog/self-hosted-vs-managed-bug-bounty; aeolists.com/best-bug-bounty-platforms (accessed 2026-12-22)
- SOC 2 costs: bdemerson.cpa/pricing; drata.com/learn/soc-2/type-1-vs-type-2; auditpicker.com/soc-2-cost; workstreet.com/blog/soc-2-for-startups; dcybr.com SOC 2 startup guide (accessed 2026-12-22)
- ISO 27001 costs: secureleap.tech ISO guides; sprinto.com/iso-27001/certification-cost; patotski.com/blog/iso-27001-certification-cost; drata.com/learn/iso-27001/certification-cost (accessed 2026-12-22)
- University programs: ischool.berkeley.edu MICS web-app security testing program; brokenassumptions.org/trustedthings (Melbourne); uu.konjoin.nl SearchSECO; github.com/ouspg/ouspg-open (accessed 2026-12-22)
