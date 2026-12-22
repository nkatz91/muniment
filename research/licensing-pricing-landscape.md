# Licensing & pricing landscape — who sells what, at what price

Date: 2026-12-22. Author: Devin (research sweep, public sources only).
Extends `competitive-landscape.md` — that file covers the
agent-ops/memory/control-plane market. This file covers two adjacent
markets Iron Giant sits between: **license-key / licensing-as-a-service**
and **code-attestation / supply-chain provenance tooling** — then maps
them onto the eval/membership/deliverable tiers from
`docs/website-brief.md`. All prices are vendor list prices as accessed;
re-verify before quoting publicly.

## 1. Licensing-as-a-service (license keys, activation, entitlements)

| Vendor | Model | Tiers (as published) | Seat vs usage | Self-host |
|---|---|---|---|---|
| **Keygen** (keygen.sh) | Fair-source licensing + distribution API. Metered by **Active Licensed Users (ALUs)** — unique licensees that validate in a billing period; trials drop off after 90 days' inactivity | Dev: free, ≤100 ALUs + ≤10 product releases. Std 1–5 and Ent 1–3 unlock the Distribution API (npm/OCI/binary release engines), audit logs, SAML/SSO, 99.99% SLA. Add-ons: Whitelabel API $995/yr/domain; Premium SLA $995/mo (Ent). >1MM ALU = custom | **Usage** — you pay per active licensee, not per seat on your own team | **Yes, both**: Keygen CE (free, "fair source") and Keygen EE (paid flat-rate "singleplayer" license, per-server "multiplayer" negotiable; license file required) |
| **Devolens** (formerly Cryptolens) | Licensing platform; node-locked, floating, subscription, offline; hosted payment forms via Stripe/PayPal | Free env: 10 active keys / 15 end users / 1 req per 10 s. Business **€299/mo**: 5,000 licenses, 250k API req. Scale **€699/mo**: 10,000 licenses, 1M req, reseller portal + license server. Enterprise: custom | Flat tier caps — pay for a *license-count ceiling*, not per validation | On-prem license server exists but only at Scale/Enterprise |
| **LicenseSpring** | License manager + entitlement/analytics | Free $0: 1 product, 100 active licenses, 1k API req/mo, node-locked + offline. Business Starter **$199/mo**: 3 products, 1k licenses, 10k req. Business Plus **$750/mo**: 10 products, 10k licenses, 1M req, usage-metering, immutable audit log. Enterprise: custom. Startup program: ≤75% off Plus for 2 yrs | Flat tiers w/ license + API caps | "On-Prem Floating Licenses" feature — the *customer's* deployment can float; the vendor side stays SaaS |
| **Cryptlex** | Full-lifecycle licensing + hosted releases/update delivery + order automation; node-locked/floating/user-locked, offline + air-gapped | Subscription tiers (published pricing varies by page refresh — the shape is a monthly per-account fee with license-count caps, SDKs per language) | Flat tiers | No true self-host — hosted platform |
| **Indie tier** (KeyBouncer, KeyManager.dev, Licensr, Installation Key, Licers) | Thin key-issuance/validation services, mostly Stripe-webhook-driven | Flat **$0–99/mo** bands: e.g. KeyManager.dev Starter $29/mo (1k licenses), Pro $49/mo (10k), Business $99/mo (unlimited + "AI abuse detection"); KeyBouncer: flat monthly, 0% platform fee, you stay merchant of record | Flat | Some offer signed offline `.lic` files — the closest thing to Iron Giant's offline grants |

Sources: [P1][P2][P3][P4][P5][P6][P7][P8]

**Read of the market:** the serious players charge *vendors*
$200–750/mo and meter by license volume or validation traffic. The indie
long tail charges $0–99/mo and monetizes convenience (Stripe glue,
hosted portals). Nobody under ~$200/mo offers audit-grade features —
LicenseSpring literally names its audit log a $750/mo feature. Iron
Giant's differentiator (signed grants + hash-chained audit + holder
registry, offline-verifiable by design) maps to the *feature* set of the
top tiers while running on the customer's own disk.

**On "Hydrant":** the name in the brief resolves to **hydrant.dev — an
issue tracker for humans+agents**, not a licensing service ($0 Free,
$6/mo Solo Pro, $12/human/mo Team, per-seat). [P9] It's actually a light
*competitor* to Iron Giant's coordination layer (workspace-scoped agent
credentials, review sign-off) — worth tracking — and its per-seat indie
pricing is a useful anchor below. If a different Hydrant was intended,
re-flag.

**MoR-adjacent (commerce ↔ licensing boundary):**
- **Lemon Squeezy** historically bundled license-key generation +
  activation limits into the checkout — the reason it was the default
  solo-dev MoR pick. **It stopped new sign-ups 2026-11-16 and stops
  processing 2027-03-31**; migration tooling points to Stripe Managed
  Payments. The website brief's "Lemon Squeezy or Paddle" framing is
  stale — LS is off the table. [P10][P11]
- **Paddle**: still standing, 5% + $0.50 base; **no built-in license
  keys** — you build issuance (their own migration docs say so). [P10][P12]
- **Stripe Managed Payments** (announced Sessions 2025, GA track since):
  MoR at **3.5% + standard processing**, covers indirect tax/fraud/disputes/
  Link support in 80+ countries. Subscription-model products only at
  launch per early previews — verify one-time license sales before
  committing. [P13][P14]

## 2. Code attestation / supply-chain provenance

Different problem than licensing — this market sells "prove the artifact
is what built it claims to be," not "prove the holder may use it."

| Tool | What it is | Cost | Overlap with Iron Giant |
|---|---|---|---|
| **Sigstore / cosign** | OSS signing stack (OpenSSF): keyless signing via Fulcio OIDC identities + ephemeral keys, Rekor public transparency log, self-hostable | **Free**; public-good Rekor instance free | Releases could be cosign-signed for ecosystem conventionality; Rekor ≈ a weaker public cousin of Iron Giant's external anchoring. **Interop surface, not competition** |
| **SLSA framework** | Provenance *standard* (levels L1–L4: exists → authentic → unforgeable → hermetic+reproducible) | Free spec | Same: a vocabulary customers may ask about. `slsa-github-generator` is **archived** — the community has consolidated on **GitHub artifact attestations** (`gh attestation verify`, Attestation API) for SLSA-3-level provenance |
| **npm provenance** | `npm publish --provenance` — Sigstore-backed statement linking the tarball to a CI run | Free | Directly usable on the Phase-1 npm path from `distribution-landscape.md` |
| **JFrog** | Private artifact registry + supply-chain platform (Xray scanning, evidence/curation) | SaaS Pro **$150/mo list** ($50 promo), 25 GB incl., then tiered $/GB storage+transfer; Enterprise X **from $950/mo**; self-managed Pro X **$27k/yr**, Ent X **$51k/yr** | Enterprise segment — Iron Giant's buyers can't justify this and don't need it. Competition only at the high end, and there it's a registry, not a licensing plane |
| **Sonatype Nexus** | Same class: repo manager + firewall/lifecycle policy | Community Ed **free self-hosted** (≤40k components, ≤100k req/day); Pro cloud **$1,950/yr** + consumption ($1.10/GB/mo); Pro self-hosted **$7,500/yr**; Repository Firewall **$4,800/yr**; Pro+/Ent custom | Same read as JFrog |

Sources: [P15][P16][P17][P18][P19][P20]

**Takeaway:** provenance tooling is *free* (Sigstore, GitHub
attestations, npm provenance) and the commercial players monetize private
registries + policy gates — a market Iron Giant isn't in and shouldn't
enter. The adoption signal matters though: the ecosystem now *expects*
signed artifacts + published verification steps as table stakes (every
serious CLI in `distribution-landscape.md` does it). Iron Giant's
Ed25519-native bundles already clear that bar; the gap is interop
(cosign-verifyable release blobs, `gh attestation` provenance on npm
publishes), which is cheap to close.

## 3. Pricing-band recommendation for eval / membership / deliverable

**RECOMMENDATION — not settled pricing.** Anchors only; owner sets
finals. Per `docs/website-brief.md`: Eval = 3 grants / 3 seats;
Membership = 50 grants / 100 seats; Deliverable = unlimited.

Anchors pulled from the tables above:

- Indie dev SaaS prices itself at **$6–15/seat/mo** (Hydrant $6 solo /
  $12 seat; typical dev-tool solo tiers).
- Licensing *infrastructure* starts at **$29–99/mo** (indie) and
  **$199–299/mo** (business floor). Iron Giant is a *product* sold to
  end users, not infrastructure sold to vendors — pricing at vendor-
  infra levels would misposition it.
- MoR fees: budget **~5–9% + $0.50/txn** off the top (Paddle 5%+$0.50;
  Stripe MP 3.5% + ~2.9%+$0.30).

| Tier | Recommended band | Rationale |
|---|---|---|
| **Eval** | **$0**, self-serve, no card | 3 grants / 3 seats is genuinely useful for one real handoff — that's the demo. The eval tier's job is adoption and word of mouth; any paywall here trades reach for pocket change. If free-signup abuse is a worry, gate on registration, not price. |
| **Membership** | **$20–45/mo or $200–400/yr** | Anchors at indie dev-tool scale (Hydrant $12/seat; GitHub Copilot-class tools ~$10-20). 50 grants covers a real consultancy's client book. Well under the $199/mo floor licensing infra vendors charge *their* customers — a good "you'd pay this just for the license server" argument in copy. |
| **Deliverable** | **$99–199/mo or ~$1,000–2,000/yr** | Unlimited grants/seats = the "you are a vendor now" tier. Still under licensing-infra business tiers ($199–750/mo) and a rounding error vs. the registry platforms ($2k–51k/yr). Annual-only would also simplify auto-renewal compliance surface. |
| Self-hosted `ig-sink` / air-gapped | **Custom, high-touch** | Regulated/local-only buyers are the differentiated segment from `competitive-landscape.md` §Segment map; price per deployment, not per seat. |

Caveats: (a) these bands assume USD list prices with MoR absorbing tax;
(b) "per grant" vs "per seat" vs "per MAU" metering is a real design
choice — `max_holders` already gives grants natural seat semantics, so
grant-count limits map cleanly onto the sink's enforcement model; (c) a
free eval that downloads unrestricted has export-control interaction —
see `compliance-checklist.md` §3.

## Sources

- [P1] https://keygen.sh/pricing/ — Dev/Std/Ent tiers, ALU definition,
  90-day drop-off, free Dev ≤100 ALU + 10 releases, add-on prices
  (accessed 2026-12-22)
- [P2] https://keygen.sh/docs/self-hosting/ — CE free / EE licensed
  self-host, license-file env vars (accessed 2026-12-22)
- [P3] https://pocketlantern.dev/briefs/keygen-cloud-vs-self-hosted-license-api-pricing-2026
  — ALU metering summary, Dev-tier caps (secondary; access 2026-12-22)
- [P4] https://licenseseat.com/alternative-to-cryptolens-devolens —
  Devolens rebrand, free-env caps, €299/€699 tier contents (read
  2026-11-22; accessed 2026-12-22)
- [P5] https://www.capterra.com/p/196861/Cryptolens/ — corroborates
  $299/$699 flat tiers + free version (accessed 2026-12-22)
- [P6] https://licensespring.com/pricing — four tiers, product/license/
  API caps (accessed 2026-12-22)
- [P7] https://licensemanager.dev/blog/licensespring-pricing — per-tier
  limits incl. startup discount ≤75% (accessed 2026-12-22)
- [P8] https://dev.getkeymanager.com/pricing + https://www.keybouncer.com/ +
  https://cryptlex.com/docs/llms-full.txt — indie-tier pricing and
  feature shape (accessed 2026-12-22)
- [P9] https://hydrant.dev/faq + https://hydrant.dev/help/agents/connect
  — what Hydrant actually is; per-seat pricing (accessed 2026-12-22)
- [P10] https://clavem.io/compare/lemon-squeezy-vs-paddle — LS shutdown
  dates, fee comparison, Paddle no-license-keys (accessed 2026-12-22)
- [P11] https://docs.lemonsqueezy.com/help/licensing/generating-license-keys
  — LS built-in license keys/activation limits (accessed 2026-12-22)
- [P12] https://developer.paddle.com/migrate/other-platforms/lemon-squeezy/migration-checklist.md
  — Paddle's own docs: you rebuild keys/files yourself (accessed
  2026-12-22)
- [P13] https://stripe.com/managed-payments/pricing — 3.5% MoR fee +
  standard processing, feature list (accessed 2026-12-22)
- [P14] https://stripe.com/blog/top-product-updates-sessions-2025 —
  Managed Payments announcement (accessed 2026-12-22)
- [P15] https://docs.sigstore.dev/about/overview/ +
  https://www.sigstore.dev/ — cosign/Fulcio/Rekor model, free public
  good, self-hostable (accessed 2026-12-22)
- [P16] https://github.com/slsa-framework/slsa-github-generator —
  archived; recommends GitHub artifact attestations (accessed
  2026-12-22)
- [P17] https://github.com/slsa-framework/slsa/blob/main/spec/build-requirements.md
  — SLSA L1–L4 requirements (accessed 2026-12-22)
- [P18] https://jfrog.com/pricing/ — Pro $150/$50-mo, Ent X $950+/mo,
  self-managed $27k/$51k/yr + consumption tiers (accessed 2026-12-22)
- [P19] https://www.sonatype.com/products/pricing — CE free, Pro
  $1,950/yr cloud + consumption, self-hosted $7,500/yr (accessed
  2026-12-22)
- [P20] https://help.sonatype.com/en/nexus-repository-tiers-and-feature-availability.html
  — edition limits (40k components / 100k req-day CE caps) (accessed
  2026-12-22)
