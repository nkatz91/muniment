# Decisions

Settled calls. Do not re-litigate without explicit reason — these exist so
a fresh session never re-derives (or worse, re-decides) them.

## Purpose (above every principle below)

**The project owns its context. Agents are replaceable workers.**

Primary success criterion: new machine, new IDE, no chat history - continue.
Governance, custody and client delivery serve that; none of them may cost it.

## Current model (0.2.0 candidate, not yet published)

- **Local is free** for one person's own projects and AI tools, commercial work
  included: unlimited projects, checkpoints, check-in/out, working travelers.
  Local checkout needs no purchase.
- **Pro** ($12/month or $120/year, one person) adds licensed client deliveries
  and portfolio reporting. **Team** ($15/person/month or $150/year) is a private
  pilot by agreement. No project slots are sold.
- Commercial features are contractual, not metered. Legacy Solo and pack
  purchases keep their contractual rights.
- Name and branding stay Quittary. Landing page address: quittary.com/travelers;
  API, email, checkout and installer endpoints stay on quittary.dev.
- Working travelers are signed; encryption for transfer is optional. Client
  deliveries never include working memory.

## Identity & naming

- **Name**: Quittary — from *quittance*, the legal receipt-of-discharge:
  proof a debt is settled. The product is the receipt your deliverable carries.
- **Product nouns**: `traveler` (the signed/marked bundle), `qtr` (CLI),
  `.qtb` (bundle), `qtl_` (license serials), `qts_` (sessions), `qtb` archives.

## Architecture (do not break)

- **Identity is cryptographic, not an account.** No OAuth/social login —
  there is no server to federate against, and a third-party identity
  inverts the self-sovereign trust model ("your keys, your audit chain,
  no phone-home"). OAuth belongs to a hypothetical future *hosted* layer.
  Human login = password + optional TOTP; agents = Ed25519 keypair.
  Agreed direction for better UX: key-based unlock + machine unlock, not OAuth.
- **Wire-compat shims are load-bearing.** Preserve `LEGACY_FORMATS` /
  `LEGACY_MARKERS` (`src/qtr-keys.mjs`), `LEGACY_SEAL_INFOS`
  (`src/qtr-seal.mjs`), `BUNDLE_FORMATS` (`src/qtr-bundle.mjs`,
  `dist/qtr-receive.mjs`); armor regex `(?:QTR|MUN|IG)`; signature payload
  uses `body.format`. Receivers must read all three envelope versions.
- **Attribution, not DRM.** The tool records and proves; it does not gate
  or prevent. License limits are contractual, enforced by terms + audit
  trail — never by metering. `qtr activate` records a serial; it doesn't unlock.
- **Offline-first.** `activate` records even when the license API is
  unreachable. Network use is explicit: `activate`/`reverify` (→ /api/license),
  anchor or grant publishing (→ configured registry) and the optional planner
  backend.

## Product boundaries (historical; superseded where it differs from the current model)

- **The CLI is the wedge; the control plane is the product.** Storefront
  sells forensic marking; the tree/locker/dashboard is the larger system —
  agent coordination + IP custody. Judge the dashboard as the operator's
  surface: progression, access, the cage, the audit.
- **Post-purchase bar**: a buyer must never land on "a bunch of npm codes."
  Serial → `qtr activate` → guided `init` (2FA + backup offered) is the path.
- **Onboarding standard**: new users get setup + 2FA offer + backup nudge —
  established when guided `init` was built (user's explicit ask).

## Commercial model (historical: settled 12/23, superseded for new purchases)

- **Travelers are never metered.** A traveler is the sealed bundle;
  checkin/checkout is custody *recording*, not a billable unit. Every
  plan: unlimited custody. What packs sell is traveler **issuance** —
  new licensed copies handed to outsiders.
- **Solo $39/mo = 1 seat + 3 project slots, unlimited travelers.**
  Slots are **permanent** — completing/archiving a project never frees
  one. More slots = one-time purchase, stack forever.
- **Add-ons**: Extra Seat $15/mo (stacking); Project Slot $79 one-time;
  Slots×3 $199 (volume discount mirrors pack pricing shape).
- **Capacity is cooperative, not enforced.** `state/purchases.json`
  sums every activated serial's entitlements (declared capacity);
  a vendor-signed `state/org-grant.json` wins when present. Roster
  reports `cap_source` so the UI shows which path set the caps.
- **Custody is the subscription service.** Slots/packs/seats are
  permanent — they survive cancellation. Checkout does not: with no
  active Solo subscription, `qtr checkout` and `/api/checkout` refuse
  (`assertActiveSubscription`). The record goes stale after 35 days
  without re-verification — `qtr activate` refreshes it (keeps the
  explicit-network rule: checkout never phones home on its own).
- Worker maps `price_id` → entitlements on the serial record
  (`worker.js` ENTITLEMENTS table) so activation is purchase-proof,
  not local claim.

## Ops topology

- Site = Cloudflare Workers static assets (`site/` + `worker.js`), manual
  `wrangler deploy` (git auto-deploy reconnected 12/23 — verify per-push).
- Paddle is merchant of record; webhook → Worker → KV serial → success page.
  Webhook dest `ntfset_01maghqmej6002jjbfqdfkx6az`; KV `LICENSES` =
  `dbeefd0cff3c4e05afaa6d4b52f69078` (dual keys: `serial:` + `txn:`).
- npm: trusted OIDC publish via `.github/workflows/publish.yml` on release —
  no tokens. **Publish only on explicit user say-so** (established 12/23).
- Copyright: eCO case 1-15330982661, Literary Work, filed 12/22/2026.
  Deposit PDF stays untracked (`deposit-quittary-v1.pdf`).

## Machine context (SUPERCOMPUETOR)

- Portable Node `C:\Tools\node-v24.24.0-win-x64` (prefix PATH per shell);
  `C:\ig-serve\node.exe` for repo tools.
- PowerShell: `npm.cmd`/`qtr.cmd` shims (`.ps1` blocked), no PTY, no
  heredocs, `utf8` writes add BOM (write bytes, not `Set-Content utf8`).
- 1252↔UTF-8 corruption caused site mojibake once — decode runs via a
  CP1252 table, never `Set-Content` on site files.
