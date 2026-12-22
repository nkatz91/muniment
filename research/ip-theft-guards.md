# IP-theft guards — landscape, forensic watermarking, and legal weight

Date: 2026-12-22 · Author: Devin research thread · Status: research inventory + build recommendation

Purpose: answer three questions for the Iron Giant IP-guard feature
(requested in the design doc's open work list):

1. What does the market already sell for gated-file protection — and
   where's the gap?
2. Which forensic watermarking techniques actually survive real-world
   handling (copy-paste, reformatting, screenshots)?
3. What does watermark evidence *legally* buy you in a dispute?

Positioning constraint (owner rule, matching the product posture):
**attribution, not prevention.** The analog hole is physics — any screen
can be photographed. The sellable, true claim is *attributable, bounded,
provable* — not *unleakable*.

Cross-references: `research/community-signals.md` (game-asset sellers
asking for exactly this), `research/competitive-landscape.md`,
`research/compliance-checklist.md`, `docs/design-access-and-run-policy.md`
(§7 export anonymization — the privacy mirror-image of this feature).

---

## 1. Market landscape — what gated-file products actually ship

The commercial category is "secure document sharing / virtual data
rooms." Three representative products:

| Product | Price point | Protection shipped |
| --- | --- | --- |
| DocSend (Dropbox) | ~$250/mo Advanced tier | View links, email-verified access, NDA gate, download toggles, link expiry, dynamic watermarking, page-level analytics. No post-download protection. |
| Digify | ~$150/mo Pro ($1,800/yr); Team $4,500/yr | Everything DocSend has **plus**: persistent protection after download (revoke/expire *in the file* — DRM wrapper), Screenshield (blurred focused-viewing window to degrade screenshots), print/copy blocking, granular per-file permissions. |
| HelpRange | ~$69–87/mo flat; free plan; $299 single-deal pass | Same class: watermarks, NDA-before-access with PDF record of consent, per-document acknowledgment, page analytics, automatic redaction. |

Sources: digify.com/features, digify.com/digify-an-alternative-to-docsend,
ellty.com digify-vs-docsend comparison, helprange.com docsend-vs-digify
comparison (accessed 2026-12-22).

**What they all share — and what they don't do:**

- **Visible dynamic watermarks** (viewer email/IP/timestamp burned into
  the render) — a *deterrence* mechanism, not attribution you could take
  to court over an invisible mark.
- **Access control** — revoke, expiry, NDA gates, view-only. This is
  gatekeeping, i.e., what Iron Giant's delivery/ceremony layer already
  frames.
- **Zero products found that fingerprint the *content itself***
  per-recipient. Digify's "persistent protection" is a file-wrapping DRM
  (revocation), not an embedded per-recipient code in the text/code.
  The forensic-fingerprinting seat — *each delivered copy is uniquely,
  invisibly variant-marked so a leak decodes to a specific seat* — is
  open. Nobody in the indie/tooling tier does it for source code or
  technical deliverables.
- **None of them handle code.** All are PDF/office/image/video oriented.

**Adjacent category: enterprise DLP** (endpoint agents, network
inspection) — surveyed via the academic failure literature rather than
vendor claims, because the failure modes are instructive:

- Endpoint DLP can't stop screenshots (disabled PrintScreen but not
  Windows Snipping Tool), can't inspect content inside encrypted or
  nested archives, can't distinguish authorized misuse from use, and
  misses leaks over unproxied channels (webmail, Skype). Empirical test
  findings, Springer LNCS 2015 ("Do Data Loss Prevention Systems Really
  Work?", doi:10.1007/978-3-319-24123-4_20).
- "A Small Leak Will Sink a Great Ship" (doi:10.1007/978-3-8348-9788-6_34):
  commercial DLP products have exploitable gaps; leaks still happen and
  new vectors emerge.
- The field's own framing: DLP assumes a "dumbest assumable user" — an
  authorized insider who *wants* the data out defeats content-aware
  prevention almost by definition (SCITEPRESS 49517, 2014).
- Anti-screen-capture research confirms the asymmetry: screenshot APIs
  are legitimate (screen sharing, remote control), so blocking is
  usability-destroying; a phone camera is unblockable
  (doi:10.3837/tiis.2021.05.016; Oxford thesis
  doi:10.5287/ora-vym2aeaq5).

**Implication:** prevention-first products either rely on endpoint
agents (install-required, invasive, defeated by authorized users) or
DRM wrappers (Digify PPAD — requires the vendor's viewer to stay in the
loop forever). Iron Giant's posture — *bound the disclosure, mark the
copy, prove the chain* — is the technically honest middle that the
incumbent category skips.

---

## 2. Forensic watermarking techniques — what survives handling

The literature splits by carrier: **text/documents**, **source code**,
and **screen/rendered content**. Iron Giant deliverables are primarily
code + docs, so the code and text channels matter most.

### 2a. Text/document watermarking

- **Brassil, Low, Maxemchuk — "Copyright protection for the electronic
  distribution of text documents"** (Proc. IEEE, July 1999,
  doi:10.1109/5.771071). The canonical paper — and it describes *this
  exact product*: each distributed copy is made unique by
  near-invisible modifications (line-shift, word-shift, feature
  encoding), registered to its recipient, so a recovered copy identifies
  the leaker. Covers marking mechanisms, decoding under distortion,
  attacks (e.g., comparing two copies to locate marks), countermeasures,
  and the registration architecture where the distributor needn't
  manually create each variant. **Iron Giant's traveler model maps 1:1** —
  the recipient is already identified at seal time (delivery_pubkey,
  licensee, seat), which is the hard part most systems lack.
- **Zero-width / control-character marks** (web text): encode bits in
  invisible Unicode; survives copy-paste but not retyping, and is
  detectable/strippable by anyone who knows to normalize
  (doi:10.1080/19393555.2016.1202356). Cheap channel — useful as *one*
  layer, not the only one.
- **Grayscale/font-metric watermarking**: ~15 bits/char in font
  rendering values; survives copy-paste, visually indistinguishable
  (IDEAS 2022, doi:10.1145/3548785.3548794). Applies only where Iron
  Giant controls rendering (PDF/dashboard view), not raw text files.
- **US Patent 20070047758 — text-stream watermarking**: patterned
  whitespace, contractions/abbreviation choices, **ordering of local
  variables and declaration order in source code**, binary fingerprint
  repeated through the document. Decoding doesn't need the original —
  fingerprints survive partial copying and rearrangement. Directly
  applicable to `.mjs` deliverables: declaration order, whitespace
  conventions, and comment presence are all bit-carrying channels that
  compile identically.

### 2b. Source-code watermarking — the hard channel

- **SrcMarker** (IEEE S&P 2024, arXiv:2309.00860 — current state of the
  art): embeds ID bitstrings via **AST-level semantic-preserving
  transformations** (SPTs), dual-channel (rule-based transforms +
  learned embedding), language-agnostic via an AST IR. Functions
  preserved; marks unobtrusive; 46 citations — the technique the field
  converged on.
- **CLASP** (arXiv:2510.11251, Oct 2025): training-free LLM-assisted
  watermarking — embeds bits in a fixed space of SPTs, recovers via
  differential comparison against the most-likely original rather than a
  learned decoder. More robust to refactoring and adaptive removal;
  plug-and-play.
- **The fragility warning** — "Is the Watermarking of LLM-Generated Code
  Robust?" (arXiv:2403.17983): simple SPTs — variable renaming,
  dead-code insertion — **destroy** many code watermarks; true-positive
  rates drop below 50% under mild mutation. Honest implication for Iron
  Giant: **no single channel suffices.** A leaked-but-refactored copy
  must still attribute, which means layered marks (multiple channels:
  ordering + whitespace + structural transforms) and/or a second
  attribution mechanism that doesn't live in the code at all (§2d,
  similarity-based).
- CodeMark (arXiv:2308.14401): watermarking to detect *datasets* scraped
  into LLM training — adjacent use, same SPT machinery.

### 2c. Collusion — the threat model that kills naive schemes

If two recipients each get a unique copy, they can **diff their copies**
and locate every marked position. This is the canonical problem in
traitor-tracing theory:

- Fingerprinting codes (Tardos/Boneh-Shaw family) exist precisely to
  bound what a coalition of traitors can strip; accusations then carry
  statistical confidence, not certainty (CEUR paper17 on accusation
  models; ACM buyer-seller watermarking, doi:10.1145/2482513.2482525).
- Practical translation for Iron Giant:
  - **Hide mark positions** (randomized placement per copy — trivially
    available since generation is per-seal).
  - **Redundant embedding** — repeat the fingerprint across channels so
    a coalition needs *n* colluders to wipe it; one or two colluders can
    only partially erase.
  - **Per-seat asymmetric marks** (the "accusation model" literature):
    don't aim for "one bit string = one user" — aim for "the surviving
    mark-set intersects the coalition's mark-sets," which tolerates
    partial erasure.
- Budget reality: collusion attacks require the attacker to *acquire two
  copies of the same deliverable*. For most customer shapes (solo
  freelancer or single client seat per checkout), two copies reaching
  one adversary means the disclosure-cap machinery already failed
  somewhere else. Collusion resistance is worth one engineering pass
  (redundancy + position hiding), not a crypto research program.

### 2d. Provenance without embedded marks — the backup channel

- **MOSS** (Stanford, theory.stanford.edu/~aiken/moss): winnowing-based
  similarity detection across 26 languages; detects derivation even
  through renaming/reordering that defeats watermarks. Free service,
  account-based. JPlag and SIM are comparable (see quantitative
  comparisons, doi:10.1145/3162087.3162101, doi:10.1080/08993400412331363843).
- MOSS's own caveat matters for legal claims: **similarity scores flag
  candidates for human review — they are not proof of copying.** The
  evidence pattern is watermark *decode* → seat/seat identity, and
  similarity *score* → derivation. Two different questions, two tools.
- For Iron Giant: a `verify-suspect <file>` command that (a) attempts
  watermark decode, and (b) reports similarity to registered shipped
  sections — the second channel needs no mark in the file at all, just
  retained hashes/signatures of what shipped (which the audit chain
  already keeps).

### 2e. Rendered/view-only channel

- When Iron Giant serves content in-session (dashboard view-only mode,
  the spec'd `view` tier), **Digify-style visible dynamic watermarks**
  (seat email + timestamp overlaid) plus a focused-view window are the
  cheap standard. Visible marks deter; invisible marks attribute — ship
  both. Screen capture itself cannot be prevented (§1 DLP evidence); the
  mark's job is to make the capture *identifying*, not impossible.

---

## 3. Legal weight — what attribution evidence actually buys

### 3a. It has put people in prison

- **Academy screener prosecutions** — the direct precedent for "leaked
  artifact → watermark decode → identified source → conviction":
  - **US v. Sprague (2004)**: FBI traced 7 pirated Oscar screeners via
    embedded per-recipient digital watermarks to Academy member Carmine
    Caridi; distributor Russell Sprague pleaded guilty to federal
    copyright infringement. DOJ press release,
    justice.gov/archive/criminal/cybercrime/.../spraguePlea.htm.
  - **Wes DeSoto / Black Swan (2011)**: iTunes screeners to SAG members
    carried watermarks; FBI affidavit traced the BitTorrent upload to
    DeSoto; guilty plea (deadline.com/2011/09/sag-member-cops-plea).
  - **Acas/Demesa (2006)**: MPAA investigators used watermarks to trace
    posted screeners back to an Academy member's mail chain
    (variety.com/2006 duo-arrested-for-piracy).
- These were *criminal copyright* cases built substantially on watermark
  attribution + corroborating investigation. The watermark pointed;
  warrants and admissions closed.

### 3b. Trade-secret and DMCA angles (US civil)

- **Compulife v. Newman** — the on-point trade-secret precedent:
  Compulife embedded a **digital watermark in its proprietary
  insurance-rate database** to identify the source of scraped data; the
  Eleventh Circuit in 2024 **affirmed trade-secret liability** on the
  scraping claim (signaturum.com/pages/case-law.php case digest,
  accessed 2026-12-22). The watermark functioned as the mechanism that
  *proved provenance* — which party the data came from — inside a
  successful DTSA/UTSA theory.
- **DMCA §1202 (17 U.S.C. §1202)** — copyright management information
  (CMI): intentionally removing or altering CMI, or distributing works
  *knowing* CMI was removed, is itself an actionable violation — **a
  claim independent of infringement** (uscode.house.gov/us/usc/t17/s1202).
  - *Stevens v. CoreLogic* (9th Cir. 2018): requires the defendant knew
    removal would "induce, enable, facilitate, or conceal" infringement —
    the scienter bar is real; metadata stripping alone doesn't
    automatically satisfy it.
  - *Mango v. BuzzFeed* (2d Cir. 2020): the scienter can be satisfied by
    the defendant's *own* infringement — removal + republication is
    enough; no need to prove intent about third parties.
  - *Oppenheimer* photo-watermark suits (courtlistener dockets
    ilnd.435139, ohnd.324318): photographers routinely plead §1202 on
    watermark removal alongside infringement — the watermark converts a
    weak infringement claim into a stronger two-claim case with
    statutory damages per §1203 ($2,500–$25,000 per violation + fees).
  - **Design consequence:** mark recipients' copies *as* CMI where
    possible — copyright notice + license terms embedded in the file
    count; a stripped mark can then itself generate the independent
    claim. (CMI excludes the *recipient's* personal info — so embed
    copyright/licensing data, and keep the per-recipient mark as the
    forensic layer.)

### 3c. Evidentiary standard — what a court needs from the mark

- Watermark evidence is admissible as expert-supported technical
  evidence; the defendant's attacks are predictable: (i) unreliable
  handling/chain of custody, (ii) unlawfully gathered, (iii)
  scientifically invalid method (Dutch evidentiary analysis of digital
  watermarks, journals.sas.ac.uk/deeslr 1965; NC Business Court
  *Intersal v. Wilson* 2024 — expert permitted to explain "watermark" as
  a technical term; FRE 702 gatekeeping in *Strictly F/X v.
  Pyrotecnico*).
- *Syntel v. TriZetto* (S.D.N.Y.): forensic reports + expert testimony
  on copied files admitted as "highly relevant" to trade-secret
  misappropriation — the forensic-report-plus-expert vehicle is the
  standard path.
- **Translation into engineering requirements** — what the artifact
  chain must produce:
  1. **Registered uniqueness**: at seal time, record *which* mark-set
     went to *which* seat/grant — the audit entry is the registration
     record. (Iron Giant already signs this; the watermark keys just
     become another audited field.)
  2. **Deterministic decode**: same leaked bytes → same mark recovery,
     repeatable by a third party. Keep the decode algorithm documented
     enough that an expert can defend it under FRE 702.
  3. **Chain of custody**: the *leaked* file needs hash + acquisition
     record; the *shipped* record needs the signed grant + audit chain.
     Iron Giant's hash-chained audit is the chain-of-custody substrate
     most litigants have to reconstruct from scratch.
  4. **Corroboration posture**: watermark says *who*; similarity tools
     say *derived*; the license/grant says *unauthorized*. A court sees
     all three — no single channel has to be perfect.

### 3d. What it does NOT give you

- No scheme makes copying impossible; no court treats watermark
  *presence* as proof of unlawful origin (innocent-channel transfers
  exist — the Acas/Demesa chain, where the Academy member was unaware).
- Marks that identify *people* are personal data in the GDPR sense —
  per-recipient fingerprinting is fine inside the licensed-recipient
  relationship (contract necessity, legitimate interest), but the
  *leak-detection scan* should report to the license-holder org, not
  publish. Aligns with the anonymized-export model (§7 of the design
  doc): marks decode to a seat/grant id, and only the org's own records
  resolve that to a human.

---

## 4. Recommendations for Iron Giant

1. **Ship layered marks, not one technique.** Deliverable types get
   channels: source code → SPT-based structural marks (SrcMarker/CLASP
   class) + declaration-order/whitespace channel (patent-20070047758
   class); text/docs → word/feature-shift + optional zero-width layer;
   rendered/view-only → visible dynamic overlay + invisible metadata.
   No channel alone survives a determined editor; three channels make
   erasure need luck ×3.
2. **Mark at seal time, register in the audit chain.** The recipient is
   already identified (`delivery_pubkey`, licensee, seat). The mark
   payload = seat/grant id (pseudonymous), not a human name — decode
   resolves through the org's own records, keeping exported bundles
   anonymized per §7.
3. **Build `ig verify-suspect <file>`**: watermark decode attempt +
   similarity scoring against shipped-section fingerprints retained in
   the registry. Two independent channels — the answer a lawyer
   actually needs ("who" + "derived").
4. **One collusion pass, not a research program**: randomized mark
   positions + redundant embedding across channels. Document the limit
   honestly ("attribution degrades if adversaries compare two licensed
   copies").
5. **View tier**: in-session rendering with visible dynamic overlay for
   high-sensitivity deliverables — cheap, standard, honest about the
   analog hole.
6. **CMI bonus layer**: embed copyright/license lines in deliverables —
   stripping them becomes an independent §1202 claim, not just proof of
   breach.
7. **Honest pitch (website language)**: "We can't stop a phone camera.
   Every copy is attributable, every disclosure bounded, every leak
   provable." Claims checklist for Vale: ban "theft-proof", "prevents
   leaks", "unleakable", "stops exfiltration"; allow "attributable",
   "bounded disclosure", "provable chain".

**What the market gap is:** DocSend-class products sell access control +
visible deterrents for office docs; DLP sells endpoint agents that fail
against insiders; nobody in the reachable tier sells per-recipient
forensic fingerprinting of *code and technical deliverables* with a
signed provenance chain underneath. That combination is the empty seat —
and Iron Giant's existing audit/grant machinery is the hard half of it
already built.

---

## Sources

- Digify features/comparison: https://digify.com/features.html, https://digify.com/digify-an-alternative-to-docsend.html (accessed 2026-12-22)
- HelpRange DocSend vs Digify table: https://www.helprange.com/docsend-vs-digify (accessed 2026-12-22)
- Digify send-flow/doc security: https://help.digify.com/en/articles/662954 (accessed 2026-12-22)
- ellty Digify vs DocSend: https://www.ellty.com/blog/digify-vs-docsend (accessed 2026-12-22)
- DLP empirical failures: doi:10.1007/978-3-319-24123-4_20; doi:10.1007/978-3-8348-9788-6_34; scitepress 49517 (2014) (accessed 2026-12-22)
- Anti-screen-capture survey: doi:10.3837/tiis.2021.05.016; Oxford thesis doi:10.5287/ora-vym2aeaq5 (accessed 2026-12-22)
- Brassil et al., text-document marking: doi:10.1109/5.771071 (Proc. IEEE 1999) (accessed 2026-12-22)
- SrcMarker: https://arxiv.org/abs/2309.00860 (IEEE S&P 2024) (accessed 2026-12-22)
- CLASP: https://arxiv.org/html/2510.11251 (accessed 2026-12-22)
- LLM-code watermark robustness: https://arxiv.org/html/2403.17983v4 (accessed 2026-12-22)
- CodeMark: https://arxiv.org/abs/2308.14401 (accessed 2026-12-22)
- Text-stream watermark patent: US 20070047758, image-ppubs.uspto.gov (accessed 2026-12-22)
- Grayscale text watermarking: doi:10.1145/3548785.3548794 (IDEAS 2022) (accessed 2026-12-22)
- AITW zero-width web text watermarking: doi:10.1080/19393555.2016.1202356 (accessed 2026-12-22)
- Traitor-Proof PDF watermarking: https://arxiv.org/abs/2109.09712 (accessed 2026-12-22)
- Collusion/accusation models: ceur-ws.org/Vol-2161/paper17.pdf; doi:10.1145/2482513.2482525; pmc.ncbi.nlm.nih.gov/articles/PMC3859583/ (accessed 2026-12-22)
- MOSS: https://theory.stanford.edu/~aiken/moss/; tool comparisons doi:10.1145/3162087.3162101, doi:10.1080/08993400412331363843 (accessed 2026-12-22)
- Sprague plea (DOJ): https://www.justice.gov/archive/criminal/cybercrime/press-releases/2004/spraguePlea.htm + spragueArrest.htm (accessed 2026-12-22)
- DeSoto/Black Swan: https://deadline.com/2011/09/sag-member-cops-plea-on-screener-leak-171497/ (accessed 2026-12-22)
- Acas/Demesa: https://variety.com/2006/biz/news/duo-arrested-for-piracy-1117955138/ + https://variety.com/2004/biz/awards/acad-member-tied-to-piracy-bust-1117898945/ (accessed 2026-12-22)
- 17 U.S.C. §1202: https://uscode.house.gov/us/usc/t17/s1202/ (accessed 2026-12-22)
- Stevens v. CoreLogic (9th Cir. 2018): https://law.justia.com/cases/federal/appellate-courts/ca9/16-56089/16-56089-2018-06-20.html (accessed 2026-12-22)
- Mango v. BuzzFeed (2d Cir. 2020): https://law.justia.com/cases/federal/appellate-courts/ca2/19-446/19-446-2020-08-13.html (accessed 2026-12-22)
- Oppenheimer §1202 complaints: courtlistener ilnd.435139 doc 18; ohnd.324318 doc 1 (accessed 2026-12-22)
- Compulife watermark/trade-secret (11th Cir. 2024 digest): https://signaturum.com/pages/case-law.php (accessed 2026-12-22)
- Evidentiary analysis of watermarks: journals.sas.ac.uk/deeslr article 1965; Intersal v. Wilson (NC Bus. Ct. 2024) courtlistener 11048055; Syntel v. TriZetto (S.D.N.Y.) dkt 825; Strictly F/X v. Pyrotecnico dkt 228 (accessed 2026-12-22)
