# Compliance checklist — jurisdiction by jurisdiction

Date: 2026-12-22. Author: Devin (research sweep, primary sources
preferred). Scenario assumed: a **US solo operator** selling
(a) a downloadable dev tool (Muniment CLI — contains
X25519/Ed25519/AES-256-GCM crypto) and (b) a subscription licensing
service (`mun-sink`) to customers worldwide.

This is a research memo, not legal advice. Items marked **[verify]** are
the ones worth a real lawyer's hour if stakes grow.

## 1. Accessibility

| Jurisdiction | Law / instrument | Applies to this product? | What it requires | Source |
|---|---|---|---|---|
| **US** | ADA Title III (website); Section 508 (federal procurement) | **Probably — website yes, exposure low.** DOJ's 2022 guidance holds that public-accommodation websites must be accessible; whether *online-only* businesses are covered is unsettled across circuits, and no binding technical standard exists — WCAG 2.1/2.2 AA is the de facto benchmark courts and DOJ reference. 508 only binds if selling *to* the federal government | Website to WCAG AA; keep the CLI text-only (terminal output is inherently assistive-tech-compatible; keep output in plain text, avoid unicode-only status glyphs as sole indicators) | [C1][C2][C3] |
| **EU** | European Accessibility Act, Directive (EU) 2019/882 — in force since 2025-06-28; EN 301 549 harmonized standard (references WCAG 2.1) | **In scope in principle; exempt in practice.** "E-commerce services" (websites where consumers conclude contracts online) are covered — that describes the sales site. **But microenterprises providing services are exempt** (<10 employees AND ≤€2M turnover) — a solo operator qualifies. Exemption is for *services*; note it carefully if the framing ever shifts to product sale | None mandatory while exempt — but member states transpose differently, so treat WCAG 2.1 AA (EN 301 549) on the site as cheap insurance and a sales argument for the "regulated environments" audience | [C4][C5][C6] |
| **UK** | Equality Act 2010 §§20/29 | **Yes, regardless of size.** Service providers owe an *anticipatory* duty to make reasonable adjustments so disabled users aren't substantially disadvantaged — applies to private businesses of any size, no technical standard named; WCAG AA is the standard courts treat as evidence of compliance. Public-sector WCAG regs (PSBAR 2018) don't apply to a private seller | Reasonable adjustments on the site; document what's done (accessibility statement is good practice even though not legally required for private sellers) | [C7][C8][C9] |
| **Canada** | AODA / O. Reg. 191/11 (Ontario); Accessible Canada Act (federal) | **No, on both counts.** AODA web rules bind organizations with **≥1 employee in Ontario** (and WCAG 2.0 AA sites only for 50+ employees) — a US solo operator has neither. ACA covers federally regulated sectors (banks, telecom, transport) — not this | None | [C10][C11] |
| **Australia** | Disability Discrimination Act 1992 (Cth); AHRC *Guidelines on equal access to digital goods and services* (2025, WCAG 2.2 AA benchmark) | **Technically yes** — the DDA is a broad anti-discrimination law covering provision of goods/services; the AHRC guidelines are non-binding but are the benchmark complaints get judged against. Enforcement is complaint-driven; practical exposure for a US solo operator is low | WCAG 2.2 AA on the site to satisfy the published benchmark | [C12][C13][C14] |

**Bottom line on accessibility:** the only regime that unambiguously
reaches a solo operator is the UK's reasonable-adjustments duty (and
Australia's complaint-driven DDA). The EU exempts microenterprises from
the e-commerce service duties. **Practical posture: build the marketing
site to WCAG 2.2 AA anyway** — it satisfies every regime simultaneously,
it's a one-time cost on a small Next.js site, and it *sells* to the
regulated-environment audience the brief targets.

## 2. Privacy / data protection

**What's actually collected** (per `SECURITY.md` + `mun-sink` design):
holder public keys, hostnames/machine identifiers at registration, email
+ payment data at checkout (via MoR), possibly IPs in server logs.

- **Holder pubkeys and hostnames are personal data** under GDPR when
  linkable to a person — Art 4(1) expressly includes "online
  identifiers"; CJEU *Breyer* extended this to dynamic IPs/hostnames.
  Treat them as personal data, full stop. [C15][C16]

### GDPR / UK GDPR

| Question | Answer | Source |
|---|---|---|
| Does GDPR apply to a US solo operator? | **Yes, when offering goods/services to people in the EU** — Art 3(2)(a). Mere website accessibility isn't enough alone, but selling subscriptions to EU customers (EU-aimed marketing, EUR pricing, EU domains) is | [C16][C17] |
| What must we do? | Privacy notice (Arts 13–14) covering the sink's data; lawful basis — Art 6(1)(b) contract for license fulfillment; Art 6(1)(f) legitimate interest for audit anchoring is arguable — document a balancing test; DSR handling: access, rectification, **erasure** — see tension note below; breach notification (72 h to authority); vendor DPAs where applicable (MoR acts as independent controller for its own processing) | [C16][C18] |
| EU representative needed? | **Probably yes.** Art 27 requires a designated EU representative for non-EU controllers under 3(2), *unless* processing is "occasional," excludes large-scale special-category data, and is low-risk. Ongoing commercial sales of licenses is arguably *not* "occasional" — **[verify]**. EU-rep-as-a-service runs ~€50–200/yr; cheap de-risking. UK GDPR mirrors this (UK rep) | [C17][C19] |
| Records (Art 30) | <250-employee exemption applies *unless* processing is regular/likely-risky — running a licensing registry is regular processing → **maintain a RoPA anyway** (one page suffices at this scale) | [C16] |
| **The audit-chain tension** | `license-accepted` entries are hash-chained and "non-repudiable" — GDPR erasure rights (Art 17) and non-repudiable audit logs conflict by design. Mitigations available today: store only *hashed* holder identifiers in the sink/registry (a keyed hash isn't anonymous but sharply reduces exposure); document a retention schedule; make pubkey registration carry a consent + notice step. Flagged as the product's main GDPR engineering question **[verify]** | — (design inference; no external source) |

### CCPA / US state privacy laws

| Question | Answer | Source |
|---|---|---|
| Applies? | **Almost certainly not today.** A "business" needs one of: >$26.625M annual gross revenue (2025 CPI-adjusted figure), buys/sells/shares PI of ≥100k consumers/households, or ≥50% revenue from selling PI. A solo product operator meets none | [C20][C21] |
| Watch item | Other states (VA, CO, CT, TX…) mostly have similar threshold or small-business carve-outs. Re-check at scale; also note *selling/sharing* PI isn't the business model — the sink holds it, which is weaker exposure | [C20] |

## 3. Export control (EAR) — shipping crypto in a downloadable product

The CLI seals payloads with X25519 ECDH → HKDF → **AES-256-GCM** — that's
"encryption" under the EAR (Ed25519 signatures alone are authentication,
not controlled). Baseline classification: **ECCN 5D002** (information-
security software). Two legal paths:

### Path A — publish the source (cleanest)

- "Publicly available" encryption source code is **not subject to the
  EAR** once published (§742.15(b)(1), §734.7 definition) — and it
  remains "publicly available" **even if a licensing fee is charged for
  products built on it**.
- Since the Oct 2020 amendments, the BIS+NSA email notification
  (crypt@bis.doc.gov + enc@nsa.gov) is required **only for
  "non-standard cryptography."** X25519, Ed25519, AES-256-GCM are all
  standard → **no notification required at all** for published source
  using standard crypto. [C22][C23][C24]
- **Caveat:** "publicly available" means *accessible without
  restriction*. A download gated behind a paid license key is not
  clearly "publicly available" — but if the eval tier ships the same
  source freely (or the repo is public), the code qualifies via that
  copy. Note also BIS's rule that merely *incorporating* public OSS
  crypto doesn't make a product public — here the product *is* the
  source, which is the clean case. [C22]

### Path B — closed/paid-only download: mass-market self-classification

- Software meeting the "mass market" note (Note 3 to Cat. 5 Pt. 2:
  generally available to the public at retail incl. electronic
  transactions; crypto not user-changeable; user-installable without
  supplier support) self-classifies from 5D002 → **5D992.c** under
  §740.17(b)(1) — anti-terrorism (AT) controls only, license-free to
  almost all destinations. [C25][C26][C27]
- Requirement: a **self-classification report** per Supp. 8 to Part 742
  (CSV format, submitted to BIS + ENC); keep it updated if product
  parameters change. No pre-approval wait for (b)(1) items. [C28][C29]

### Either path — the hard edges

- **Country Group E:1/E:2** (Cuba, Iran, North Korea, Syria; + Crimea /
  covered Ukraine regions; plus Russia/Belarus restrictions): no
  exports, period — 5D992 still can't go there. [C27][C30]
- **OFAC sanctions screening** sits alongside EAR: the *seller* remains
  responsible for who buys even when a merchant of record handles tax —
  MoRs do geo-block comprehensively-sanctioned regions, which is
  operationally helpful but doesn't transfer the legal duty. [C30]
- **Decision driver:** Path A fits the product (the `.mjs` source *is*
  the artifact; an eval tier gives it a freely-downloadable copy) and
  also satisfies the "auditable security product" brand. Choose the
  distribution model first, then file accordingly. **[verify]** before
  first commercial export.

## 4. Subscriptions, auto-renewal, consumer law

| Regime | Rule | What we must do | Source |
|---|---|---|---|
| **US federal — ROSCA** (15 U.S.C. §8403) | Negative-option (auto-renew) sales online must: disclose all material terms *before* collecting billing info; get express informed consent; provide a simple stop mechanism | Checkbox-clear renewal terms at checkout; one-action cancellation | [C31] |
| **US federal — FTC click-to-cancel** | The 2024 Negative Option Rule (16 CFR 425) was **vacated by the 8th Circuit on 2025-07-08** for procedural defects — it never took effect. Baseline stays ROSCA + FTC Act §5; FTC may re-rulemake, so don't design to the floor | — (watch item) | [C32][C33] |
| **California** B&P §17602 as amended by **AB 2863** (eff. 2025-07-01) | Conspicuous renewal terms; express affirmative consent; retainable acknowledgment; **online cancel for online signup** (direct link/button or immediate-action email, no obstructive steps); pre-renewal reminders in some cases | Treat CA as the design standard — satisfying it satisfies most state ARLs; implement cancel-in-account + confirmation email | [C34][C35][C36] |
| **EU — Consumer Rights Directive 2011/83** | 14-day withdrawal right on distance contracts; **digital content exception**: the right is lost once performance begins *if* the consumer gave prior express consent + acknowledged losing the right + trader confirms per Art 7(2)/8(7) — pre-ticked boxes don't count | Checkout must collect (i) express consent to immediate supply and (ii) acknowledgement of losing withdrawal — as distinct UI, not buried in ToS; send order confirmation on durable medium | [C37][C38][C39] |
| **UK** | Consumer Contracts Regs 2013 mirror the CRD withdrawal structure; DMCC Act 2024 adds subscription-contract duties (reminders, easy exit) — implement similarly | Same as EU row | [C40] |
| **Sales tax / VAT** | Selling globally direct triggers EU VAT-OSS, UK VAT, US state economic nexus, etc. — this is *the* reason the brief picks a merchant of record | Paddle or Stripe Managed Payments as MoR shoulders indirect tax collection/remittance entirely — strongly preferred over self-filing; see `licensing-pricing-landscape.md` §1 for the MoR state (Lemon Squeezy is shutting down) | [C41] |

## 5. Consolidated action list

| # | Obligation | Concrete task | Status |
|---|---|---|---|
| 1 | UK EA2010 (and de facto all a11y regimes) | Site to WCAG 2.2 AA | Pending — website thread |
| 2 | GDPR Arts 13–14 | Privacy notice covering sink data (pubkeys, hostnames, anchor records) | Pending |
| 3 | GDPR Art 27 | Appoint EU rep service (~€100/yr) or document the occasional-processing exemption **[verify]** | Pending |
| 4 | UK GDPR | Same for UK rep | Pending |
| 5 | GDPR Arts 17/5 | Decide holder-identifier minimization in `mun-sink` (hash identifiers; retention schedule) | Design question |
| 6 | EAR | Pick Path A (publish source, standard crypto → free of EAR) or Path B (5D992.c self-classification + Supp 8 report) before first commercial export | Pending owner decision |
| 7 | EAR/OFAC | Ensure checkout geo-blocks E:1/E:2 + sanctioned parties (MoR covers most; confirm) | Pending |
| 8 | ROSCA + CA §17602 | Conspicuous renewal disclosure; online one-action cancel; renewal acknowledgment email | Pending — commerce build |
| 9 | EU CRD Art 16(m) | Express-consent + loss-of-withdrawal-acknowledgement flow at checkout | Pending — commerce build |
| 10 | CCPA | None now; re-check if ≥$26.6M revenue or ≥100k consumers' PI handled | Monitor |

## Sources

- [C1] https://www.ada.gov/resources/web-guidance/ — DOJ 2022 web
  guidance (Title II/III; no binding technical standard)
  (accessed 2026-12-22)
- [C2] https://www.congress.gov/crs-product/R48104 — CRS: circuit split
  on online-only coverage; guidance nonbinding (accessed 2026-12-22)
- [C3] https://www.access-board.gov/news/2022/03/21/department-of-justice-issues-web-accessibility-guidance-under-the-ada/
  — 508 context (accessed 2026-12-22)
- [C4] https://eur-lex.europa.eu/EN/legal-content/summary/accessibility-of-products-and-services.html
  — EAA scope incl. e-commerce; microenterprise exemption; 2025-06-28
  (accessed 2026-12-22)
- [C5] https://www.acm.nl/en/accessibility/accessibility-e-commerce-services-and-electronic-communications-services
  — NL transposition: e-commerce = sites where consumers contract
  online; <10 employees/<€2M exempt (accessed 2026-12-22)
- [C6] https://ec.europa.eu/social/main.jsp?catId=1202&intPageId=5581&langId=en
  — EC EAA explainer: microenterprise service exemption
  (accessed 2026-12-22)
- [C7] https://www.twobirds.com/en/insights/2025/uk/uk-accessibility-requirements-for-websites-and-mobile-applications
  — EA2010 §§20/29 anticipatory duty, all sizes (accessed 2026-12-22)
- [C8] https://a11ymate.co.uk/guides/is-wcag-a-legal-requirement/ —
  private sector: no named standard; WCAG AA as evidence
  (accessed 2026-12-22)
- [C9] https://committees.parliament.uk/publications/43831/standard/pdf/
  — UK parliamentary report: private-sector site gap (accessed
  2026-12-22)
- [C10] https://www.ontario.ca/page/how-make-websites-accessible —
  AODA web rules: public sector + orgs ≥50 employees (accessed
  2026-12-22)
- [C11] https://www.ontario.ca/laws/regulation/r11191 — O. Reg. 191/11
  scope: ≥1 employee in Ontario; WCAG 2.0 AA s.14 (accessed 2026-12-22)
- [C12] https://humanrights.gov.au/resource-hub/by-resource-type/publications/guidelines/articles/disability-rights/accessibility/chapter-2-how-provide-equal-access-digital-goods-and-services
  — AHRC 2025 guidelines, WCAG/AS EN 301 549 (accessed 2026-12-22)
- [C13] https://www.w3.org/WAI/policies/australia/ — W3C policy page:
  DDA scope (gov+private) (accessed 2026-12-22)
- [C14] https://www.accessibility.org.au/australia-formally-adopts-wcag-2-2-level-aa/
  — WCAG 2.2 AA adopted as benchmark Apr 2025 (accessed 2026-12-22)
- [C15] https://www.humanrights.gov.au/?a=68431 — (cross-listed under
  accessibility; AHRC guidelines issue under s67(1)(k) DDA)
  (accessed 2026-12-22)
- [C16] https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32016R0679
  — GDPR Art 3(2) territorial scope, Art 4(1) "online identifier",
  Art 27 representative + exemptions, Art 30 records
  (accessed 2026-12-22)
- [C17] https://www.edpb.europa.eu/documents/guideline/guidelines-32018-on-the-territorial-scope-of-the-gdpr-article-3-version-adopted_en
  — EDPB Guidelines 3/2018 on Art 3 + rep designation (accessed
  2026-12-22)
- [C18] https://gdpr.eu/ — controller duties overview (secondary
  reference; accessed 2026-12-22)
- [C19] https://www.legislation.gov.uk/eur/2016/679/article/27 — UK
  GDPR Art 27 mirror (accessed 2026-12-22)
- [C20] https://privacy.ca.gov/businesses/quick-guides/ccpa-obligations/
  — CCPA thresholds: $26.625M / 100k consumers / 50% (accessed
  2026-12-22)
- [C21] https://oag.ca.gov/privacy/ccpa — CA AG explainer
  (accessed 2026-12-22)
- [C22] https://media.bis.gov/learn-support/encryption-controls/encryption-items-not-subject-to-ear
  — publicly-available source not subject to EAR; 742.15(b);
  incorporating-OSS caveat (accessed 2026-12-22)
- [C23] https://www.ecfr.gov/current/title-15/subtitle-B/chapter-VII/subchapter-C/part-742/section-742.15
  — §742.15(b): notification only for "non-standard cryptography";
  fee-bearing published code still "publicly available"
  (accessed 2026-12-22)
- [C24] https://www.eff.org/deeplinks/2019/08/us-export-controls-and-published-encryption-source-code-explained
  — EFF explainer: crypt@bis.doc.gov + enc@nsa.gov notification
  mechanics (accessed 2026-12-22)
- [C25] https://media.bis.gov/learn-support/encryption-controls/mass-market
  — Note 3 mass-market criteria; 5D992.c; AT-only controls
  (accessed 2026-12-22)
- [C26] https://www.govinfo.gov/content/pkg/CFR-2026-title15-vol2/xhtml/CFR-2026-title15-vol2-sec740-17.html
  — §740.17(b)(1) self-classification path (accessed 2026-12-22)
- [C27] https://www.bis.gov/media/documents/resources-note-3-c5p2.pdf —
  Note 3 text incl. retail/"electronic transactions" prong
  (accessed 2026-12-22)
- [C28] https://www.ecfr.gov/current/title-15/subtitle-B/chapter-VII/subchapter-C/part-742/appendix-Supplement%20No.%208%20to%20Part%20742
  — self-classification report fields/format (accessed 2026-12-22)
- [C29] https://www.federalregister.gov/documents/2011/01/07/2010-32803/publicly-available-mass-market-encryption-software-and-other-specified-publicly-available-encryption
  — 5D992 AT-reason + E:1 prohibition (accessed 2026-12-22)
- [C30] https://ofac.treasury.gov/sanctions-programs-and-country-information
  — OFAC program list (accessed 2026-12-22)
- [C31] https://www.federalregister.gov/documents/2024/11/15/2024-25534/negative-option-rule
  — FR text restating ROSCA's three requirements (accessed 2026-12-22)
- [C32] https://ecf.ca8.uscourts.gov/opndir/25/07/243137P.pdf — 8th Cir.
  opinion vacating the click-to-cancel rule (accessed 2026-12-22)
- [C33] https://law.justia.com/cases/federal/appellate-courts/ca8/24-3137/24-3137-2025-07-08.html
  — same, citable summary (accessed 2026-12-22)
- [C34] https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=BPC&sectionNum=17602.
  — CA §17602 as amended (accessed 2026-12-22)
- [C35] https://oag.ca.gov/news/press-releases/attorney-general-bonta-issues-consumer-alert-california%E2%80%99s-automatic-renewal-law
  — CA AG alert on 2025-07-01 amendments (accessed 2026-12-22)
- [C36] https://leginfo.legislature.ca.gov/faces/billCompareClient.xhtml?bill_id=202320240AB2863&showamends=false
  — AB 2863 online-cancellation subsection (accessed 2026-12-22)
- [C37] https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32011L0083
  — CRD Art 9/11/16 (14-day withdrawal; digital-content exception)
  (accessed 2026-12-22)
- [C38] https://eur-lex.europa.eu/legal-content/EN/TXT/PDF/?uri=CELEX%3A52021XC1229%2804%29
  — Commission guidance on Art 16(m) digital content (accessed
  2026-12-22)
- [C39] https://commission.europa.eu/document/download/f1f42e20-e4a1-4d8b-a1ef-d06acccba34e_en
  — DG JUST guidance: pre-ticked boxes insufficient (accessed
  2026-12-22)
- [C40] https://www.legislation.gov.uk/ukpga/2024/13 — UK DMCC Act 2024
  subscription-contract provisions (accessed 2026-12-22)
- [C41] https://stripe.com/managed-payments +
  https://developer.paddle.com/ — MoR tax coverage (accessed
  2026-12-22)
