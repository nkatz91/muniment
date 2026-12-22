# Pricing re-anchor — does forensic attribution move Iron Giant to "assurance price"?

Date: 2026-12-22 · Author: Devin research thread · Status: analysis + revised bands (recommendation only)

**Question (owner):** the forensic-watermarking layer moved the
comparable set — Iron Giant now does what DocSend ($250/mo) and Digify
($150/mo) *don't*: code deliverables, per-recipient forensic marks,
signed provenance. Do the earlier pricing bands (calibrated against
~$8–20/seat/mo dev tools) under-price it? Re-anchor against
audit/forensic tooling, which sells on provability at 4–5 figures.

**Constraint honored:** Iron Giant today is a *licensed local-first
toolkit* (BYO infra, no hosted service, cooperative enforcement) — not a
SaaS. Any re-anchor must fit the base+seats+projects commercial model
owner-decided in `docs/design-access-and-run-policy.md` §8b (no free
tier, invite-gated trial, Paddle-recommended MoR).

**Verdict up front:** the watermarking layer justifies a **price
dimension**, not a price level — yet. The 4–5 figure assurance comps
all share a trait Iron Giant lacks today: they're sold to organizations
with a compliance/forensics budget through a quote/contract motion, and
their price buys *vendor-certified* provability. Iron Giant's provability
is self-hosted machinery, which supports a higher toolkit price and a
deliverable-level premium — the assurance-price tier becomes real only
when a hosted verification/monitoring surface exists. Revised bands in §4.

---

## 1. The four price regimes, with real numbers

### A. Dev-tool seats (the old anchor)
Linear/Height-class ~$8–20/seat/mo; GH Code Security $30/committer/mo,
Secret Protection $19 (github.com/security/plans); Snyk Team $25,
Semgrep Teams $30, DeepSource $24 (serplark.com SAST comparison,
accessed 2026-12-22). This regime prices *usage* — nobody pays it for
evidence.

### B. Licensed protection toolkits (indie shape — the under-weighted comp)
These match Iron Giant's actual sales shape (download, BYO infra,
perpetual or update-subscription licenses):

- **VMProtect**: Personal $399/$599/$999 one-time (Lite/Pro/Ultimate);
  Company $999/$1,499/$2,499 — plus update renewals $199/$499/yr
  (vmpsoft.com/vmprotect/purchase, accessed 2026-12-22). This is *IP-
  protection tooling sold to indies* — the closest existing comp for
  Iron Giant's product shape, and it's priced 10–30× above a dev-tool
  seat-year.
- **Dotfuscator** (PreEmptive): quote-only; third-party reports
  ~$2,400–4,250/yr; free Community tier for personal use
  (freeobfuscator.com pricing comparison, accessed 2026-12-22).
- **JetBrains model** (structural, not price comp): subscription with
  **perpetual fallback** — 12 consecutive months converts to perpetual
  on the version shipped at subscription start (sales.jetbrains.com
  FAQ, accessed 2026-12-22). A proven answer to "licensed toolkit +
  recurring revenue": pay for updates, keep the tool.
- **HelpRange Deal Room Pass**: $299 **one-time** for a single deal/
  90 days (helprange.com comparison, accessed 2026-12-22) — precedent
  for per-deliverable pricing, which maps directly to Iron Giant's
  "first deliverable free" promo machinery and to freelance sales
  ("buy protection for this handoff").

### C. Forensic watermarking vendors (the capability comp)
- **Imatag**: Leaks (trace assets) — quote-based, priced *per volume of
  assets × number of copies*; Monitor from €299/mo; ~$250/feature/mo
  marketplace floor (imatag.com/pricing, getapp.com, accessed
  2026-12-22). Image/video only, hosted.
- **Custos**: forensic video watermarking + decentralized leak detection
  with crypto bounties — quote-based (custostech.com, accessed
  2026-12-22).
- Nobody sells watermarking for *code/text deliverables* at reachable
  indie prices — the empty-seat finding from
  `research/ip-theft-guards.md` holds on price too.

### D. Assurance-priced tooling (the regime the question names)
Tools sold on provability — to buyers with a compliance or legal
budget:

| Category | Published/marketplace price | Buyer |
| --- | --- | --- |
| Digital forensics suites | FTK $5,175/yr (USB dongle); Magnet AXIOM ~$5–15k/yr quote; AXIOM Cyber ~$12k; EnCase ~$3.5k/yr quote; X-Ways $1,560 non-perpetual; reported renewals $10–30k+/seat/yr | Forensics labs, eDiscovery, law enforcement |
| GRC/audit-evidence platforms | Vanta $14k–23k/yr list (median $20k paid); Drata $15k/yr list (median $25k); Sprinto $9.5k; Secureframe $15k | Orgs buying *auditability* — the platform is the evidence generator for SOC 2/ISO |
| SCA/supply-chain compliance | Sonatype ~$33k/yr; JFrog Xray ~$44k/yr; Anchore ~$38k/yr; Mend ~$27k/yr; FOSSA ~$22k/yr equiv (Business $20/project/mo) | Enterprises proving license/security posture to customers/auditors |
| Insider-risk platforms | Proofpoint ITM $176k/500 users/yr (~$352/user/yr); DTEX ~$47/device/yr via gov vehicle ($100k+ marketplace lines; $20k investigation retainers); Teramind $15–35/seat/mo published | Orgs monitoring their own employees |

Sources: exterro.com store, cybertriage.com forensic tools comparison,
knowgrasp.com, oathai.legal forensics cost guide, complianceofficer.ai,
accusights.com, cipherssecurity.com (Vanta/Drata + supply-chain),
sbom-management.com tools table, jazz.security IRM pricing pages,
aws.amazon.com marketplace listings — all accessed 2026-12-22.

## 2. What actually drives the price gap

Comparing regime B ($399–2,499 licensed toolkits) to regime D
($10k–45k/yr assurance tools), the price isn't set by capability —
FTK's dongle is a licensing mechanism identical in spirit to Iron
Giant's. The 10–50× premium comes from three things:

1. **Certified provability.** Buyers pay for the vendor's name on the
   evidence (EnCase formats "accepted in courts," Vanta reports
   auditors accept). Iron Giant's chain is self-generated — it's
   *machinery for* provability, not a *certified* proof. The gap
   narrows only with external anchors (the `anchor --publish`
   mechanism already exists) and, eventually, case history.
2. **A buyer with a compliance budget.** Every regime-D price is
   quote-based and sold to an org that *must* produce evidence for an
   auditor, court, or customer contract. Iron Giant's wedge customers
   (freelancers, small agencies) don't have that budget line — they
   buy protection like they buy tools.
3. **Ongoing service.** Vanta/Drata price buys continuous monitoring;
   Imatag prices per-asset×copy *because the vendor keeps watching*.
   Iron Giant's marks are static — set at seal time, verified on demand.
   The metered-assurance price needs a monitoring surface to exist.

## 3. What the watermarking layer actually changes

- **Moves the comparable set upward** — from dev seats toward IP-
  protection toolkits: VMProtect's $999–2,499 company license is now a
  legitimate anchor (they sell code protection to the same buyers;
  Iron Giant sells code *attribution*).
- **Creates a per-deliverable pricing dimension** — the Imatag
  (per-asset×copy) and HelpRange ($299/deal) precedents legitimize
  metering by *sealed deliveries*, not just seats. The sink already
  sees deliveries; a "deliverable-minted" line item is mechanically
  available.
- **Raises the ceiling, not the floor** — the solo freelancer
  customer from `community-signals.md` still pays tool prices; the
  *company* buyer protecting client deliverables is where the
  assurance premium lands.

## 4. Revised bands (recommendation only)

Fitting the §8b commercial model (base + seats + projects, no free
tier, invite-gated trial):

| Segment | Old band (tier model) | Re-anchored band | Rationale |
| --- | --- | --- | --- |
| Solo | Eval $0 → now invite-trial; Membership $20–45/mo | **Base $29–59/mo** incl ~5 projects; +$10–20/seat; +$5–15/project-room | VMProtect-personal price class annualizes to $400–700; $29–59/mo = $348–708/yr — inside it, with recurring revenue |
| Company | Deliverable $99–199/mo | **Base $150–400/mo**; ~10 seats/15 projects incl; +$15–30/seat; per-deliverable overage or project-room packs | Anchored against Imatag Monitor (~$300/mo) and Digify ($150/mo) — which Iron Giant exceeds on capability (code, forensic marks, provenance chain); still under the $500+ where quote-sales begins |
| Per-deliverable | — | **$149–299 one-time** per protected handoff/deal, invite-minted | HelpRange Deal Room Pass precedent; monetizes freelancers' per-contract sales; doubles as trial→paid conversion |
| Large/contract | self-hosted custom | $25k+/yr negotiated — keep | Matches SCA/insider-risk entry quotes; requires the verified-org machinery in §8b |
| Future assurance tier | — | Not yet priced | Becomes real when a hosted anchor/monitoring surface exists — that's when Vanta-class ($10k+/yr) anchors apply |

**Price-shape notes:**
- **Adopt the JetBrains fallback pattern**: subscription mints
  update-rights; 12-month continuity earns perpetual on the installed
  version. Honest fit for a licensed toolkit — customers aren't
  ransomed out of their own audit chains.
- **Metered delivery is the assurance-price bridge**: the day a hosted
  sink can attest "N sealed deliveries, M verified suspects," a
  per-delivery line item becomes the mechanism that scales price with
  customer value — without touching seat math.
- **Do not anchor marketing to the $10k+ tools**: they're sold, not
  bought — and inviting the comparison invites the question Iron Giant
  can't yet answer ("who certifies your evidence?"). The honest claim
  stays capability-level: "DocSend charges $250/mo and can't mark
  code; we mark every file and prove the chain."

## 5. Open dependencies before these bands are final

- **MoR mechanics** (Paddle, per §8b): multi-item base+seat+project
  subscriptions are native; a per-delivery metered line needs Paddle's
  usage/metered billing or a prepaid credit pack — verify support.
- **Company-verified declaration** (§8b) gates the $150–400 band —
  self-declared orgs at company scale is a support-cost question.
- **First cohort will calibrate everything**: invite-gated trials +
  "first deliverable free" campaigns generate the only data that
  settles $29 vs $59 — willingness-to-pay at conversion.

---

## Sources

- Imatag pricing: https://www.imatag.com/pricing + getapp.com/security-software/a/imatag/ (accessed 2026-12-22)
- Custos video security/DRM: https://www.custostech.com/solutions/video-security-drm/ (accessed 2026-12-22)
- Forensic tool prices: https://store.exterro.com/products/ftk, https://www.cybertriage.com/blog/computer-forensic-tools-comparison-2026/, https://knowgrasp.com/best-computer-forensics-software/, https://www.serplark.com/blog/best-forensic-software/, https://oathai.legal/guides/digital-forensics-software-cost-2026/ (accessed 2026-12-22)
- VMProtect pricing: https://vmpsoft.com/vmprotect/purchase/ + mobilestalk.net Jscrambler-vs-VMProtect (accessed 2026-12-22)
- Dotfuscator/PreEmptive: https://code-partners.com/offerings/dotfuscator/buy/ + https://freeobfuscator.com/compare/pricing (accessed 2026-12-22)
- GHAS pricing: https://github.com/security/plans + github.com/resources/insights/evolving-github-advanced-security (accessed 2026-12-22)
- SAST indie pricing: https://www.serplark.com/blog/best-ai-static-application-security-testing-software/ (accessed 2026-12-22)
- Insider-risk pricing: https://jazz.security/dlp-explained/dlp-basics/ (incydr-vs-dtex, cost-of-IRM, is-dtex-worth-it) + decryptiondigest.com comparison (accessed 2026-12-22)
- GRC pricing: https://complianceofficer.ai/vanta-for-startups, https://accusights.com/guides/soc-2/grc-platform-cost, https://cipherssecurity.com/vanta-vs-drata-pricing-2026/, https://complies.ai/compliance-software-pricing, https://auditpicker.com/guides/best-soc-2-software-early-stage-startups/ (accessed 2026-12-22)
- SCA/SBOM pricing: https://fossa.com/pricing/, https://anchore.com/pricing/, https://sbom-management.com/tools, https://cipherssecurity.com/software-supply-chain-security-tools-2026/ (accessed 2026-12-22)
- JetBrains perpetual fallback: https://sales.jetbrains.com/hc/en-gb/articles/207240845 + store.jetbrains.com (accessed 2026-12-22)
- HelpRange pricing/deal pass: https://www.helprange.com/docsend-vs-digify (accessed 2026-12-22)
