# Website brief — Quittary Local

Lead with the working Traveler: keep your goal, decisions and next step
when a chat ends or you change tools. Let people try a handoff before
setup. Show what ships now separately from prototypes and planned work.
Local is free for individual use on your own projects. Support is optional,
not a license purchase. Preserve existing purchase and recovery paths.

The current site is in `site/`; see `research/traveler-launch.md` for the
outreach experiment. The earlier brief below is historical, not instructions
to change the stack, reopen checkout or restore the old prices.

## Archived brief — Quittary marketing + sales site

This file is the single source of truth for the Devin Cloud session that
builds the product website. Read `SECURITY.md`, `README.md`, and
`docs/project-Quittary.md` in this repo before writing any copy.

## The product (for the site — use this language)

Quittary is a **local-first control plane and licensed-distribution
system for AI-assisted work**. It gives a project a verified identity, a
signed scope perimeter, a tamper-evident audit chain, and a portable
signed bundle that carries the whole working context to another machine —
verifiably intact and workable.

On top of that sits the ownership layer: work product ships as **sealed,
serialized, licensed artifacts** — a bundle encrypted to the recipient's
own key, carrying a signed grant (rights, seat cap, expiry) whose
acceptance is written into the audit chain. `qtr-sink` is the licensing
service: external audit anchoring, grant registry, and holder seats
enforced by `max_holders`.

### Proven claims (all tested, all real)

- Signed bundles verify Ed25519 end-to-end; tampered content fails loud.
- Sealed payloads (X25519 + AES-256-GCM) open only under the recipient's
  key — a forwarded bundle is ciphertext and self-incriminating.
- `license-accepted` is a hash-chained audit entry on the far machine.
- `qtr-verify` (context INTACT, 10 checks) and `qtr-probe` (WORKABLE, 8
  checks) prove a restored copy can actually seed work.
- External anchoring makes history rewriting detectable; the sink refuses
  rollbacks.
- Holder registration: over-cap licensees get no receipt — unattested,
  attributable copies.

### HARD RULE — honest boundary, do not overclaim

Quittary governs **cooperation** and makes violations **attributable**.
It does NOT physically prevent misuse by a party holding plaintext. Any
copy that says or implies "prevents leaks", "guarantees secrecy", "DRM",
or "makes theft impossible" is wrong and must not ship. The trust model
section of `SECURITY.md` is the canonical language — reuse it.

## Audience

Small teams and independent operators who send proprietary work to
external AI agents, contractors, and licensees — and want receipts, not
trust-me arrangements. Secondary: regulated environments where SaaS
control planes can't go (local-first, zero-dependency, Node-only).

## Pages

1. **Landing** — the two problems (context loss; ungoverned work product),
   the artifact pipeline (seal → license → verify), differentiators.
2. **Pricing** — subscription tiers mapping to `qtr-sink` plans:
   - **Eval** — 3 active grants, 1 seat/grant, 3 seats total — free/cheap
   - **Membership** — 50 active grants, 5 seats/grant, 100 seats — mid tier
   - **Deliverable** — unlimited grants/seats — top tier
   (Prices TBD by owner — use placeholders, not invented numbers.)
3. **Docs / Troubleshooting** — install (Node 22+, zero deps), `qtr`
   quickstart, receive flow, common errors (untrusted signer, sealed
   payload without delivery key, expired checkout, locked keys/passphrase).
4. **FAQ** — threat model questions, "can this stop X", key management,
   what the registry does and doesn't enforce.
5. **Contact** — sales + security contact (security@ placeholder).

## Stack + commerce

- **Next.js on Vercel** (App Router), TypeScript, Tailwind.
- **Commerce:** Lemon Squeezy or Paddle as merchant of record (handles
  global sales tax) — recommend one, flag the choice for owner approval.
- **Downloads:** release artifacts behind license-key gating (stretch).
- Site lives in `site/` inside this repo OR a new repo `iron-qtr-site`
  — recommend one, flag for owner. **Do not modify `src/` or `dist/`** —
  the product is under security review.

## Deliverable order

1. **Spec + copy draft** — page-by-page structure, full copy, pricing
   table with placeholder prices, and a **claim-boundary checklist**
   (every security-adjacent claim mapped to the honest-boundary rule).
   STOP for owner review before building.
2. **Scaffold** — Next.js app, placeholder content, CI.
3. **Build** — copy in, commerce wired, preview deploy.

## Tone

Technical, confident, precise. This product sells on receipts and
verification — the copy should read like the audit reports, not like SaaS
marketing. No exclamation points, no "revolutionary", no fear language.
