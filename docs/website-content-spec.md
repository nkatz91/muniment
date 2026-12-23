# Muniment — Website Content Spec (Deliverable 1)

Status: Updated with settled commercial model (Paddle MoR, invite-key gated trial, base + seats + projects pricing) and "traveler" category vocabulary. `src/` and `dist/` remain untouched.
Prices, domain, and contact email addresses use explicit placeholders (`[PRICE_*]`, `[DOMAIN]`).
Licensing frame: Core repo source-available under BUSL 1.1 (converts to Apache-2.0 after 2 years); standalone recipient tools (`mun-receive`, `mun-verify`, `mun-probe`) under Apache-2.0 — "Read every line, verify every claim, buy seats to run it." Every delivery lands a `.mnb` traveler a stranger can verify for free.

---

## Global Navigation & Footer

### Top Nav
- **Brand:** Muniment
- **Links:** Overview (`/`) | Pricing (`/pricing`) | Docs (`/docs`) | FAQ (`/faq`) | Contact (`/contact`)
- **Primary CTA:** Get started (`/pricing`)

### Footer
- **Tagline:** Local-first control plane and licensed-distribution system for AI-assisted work.
- **Links:** Overview | Pricing | Docs & Troubleshooting | FAQ | Contact | Security Policy (`SECURITY.md` link)
- **Boundary notice (persistent):** Muniment governs cooperation and makes violations attributable. It does not physically prevent misuse by a party holding plaintext.

---

## Page 1: Landing (`/`)

### Hero
- **Eyebrow:** Local-first control plane · Node 22+ · Zero dependencies
- **H1:** Ship project context and licensed work product with cryptographic receipts.
- **Subhead:** Muniment is a local-first control plane and licensed-distribution system for AI-assisted work. It gives a project a verified identity, a signed scope perimeter, a tamper-evident audit chain, and a **traveler** — a portable signed handoff bundle that moves working context to another machine, verifiably intact and workable.
- **Primary CTA:** View plans (`/pricing`)
- **Secondary CTA:** Read the quickstart (`/docs`)
- **Proof strip (3 compact stats):**
  - `Ed25519` end-to-end bundle, scope, and grant signatures
  - `X25519 + AES-256-GCM` client-bound payload sealing
  - `10 + 8` automated integrity (`mun-verify`) and workability (`mun-probe`) checks

### Section 1: Two problems, one architecture
- **Heading:** Why trust-me arrangements break down

**Problem 1 — Context loss across machines and agents**
"New chat" is not a valid entry point for serious agent work. A fresh thread knows nothing about the project; a stale thread may be carrying the wrong project entirely. When work moves between machines, contractors, or external AI agents, context degrades silently and nobody can prove the receiving environment matches what was sent.

**Problem 2 — Ungoverned work product**
Sending proprietary code or project state to a contractor, external agent, or licensee usually means handing over an unattributed archive with no scope boundary, no enforceable record of acceptance, and no audit trail. If a copy drifts or turns up where it does not belong, there is no cryptographic receipt tying a grant to a recipient.

### Section 2: The traveler pipeline (Seal → License → Verify)
- **Heading:** How a traveler moves through Muniment
- **Intro:** Every verified handoff object in Muniment is a **traveler** — a sealed, serialized, licensed bundle carrying project state, scope, and receipts from one machine to another. Every stage produces a verifiable record.

1. **Seal**
   `mun send` packages an anonymized traveler from project state and optional file contents (`--content`), running an export-time secret scan that refuses credential-shaped content. Exports are anonymized so travelers carry zero human identity. Forensic watermarking makes every copy attributable and every leak provable — not theft-proof. When `--delivery-pub` is provided, traveler contents are sealed to the recipient's X25519 delivery key (ephemeral ECDH, HKDF-SHA256, AES-256-GCM). A forwarded traveler is ciphertext and self-incriminating; passing it on without the recipient's private key yields nothing readable.

2. **License**
   Every transfer can carry a serialized, Ed25519-signed grant declaring the licensor key, licensee identity, rights (`use`, `work`, `export`, `redistribute`), `max_holders`, serial number, and expiry. On the receiving machine, `--confirm` writes a hash-chained `license-accepted` entry into the local audit log. Re-export from a licensed copy refuses unless the grant includes `redistribute`. When a grant names a `registry_url`, the copy registers its holder seat against `mun-sink`; over-cap licensees receive no receipt and run unattested and attributable.

3. **Verify**
   The receiving machine pins the sender's Ed25519 key fingerprint out of band before anything is written to disk. Once restored, two standalone zero-dependency tools prove the handoff succeeded:
   - `mun-verify` runs 10 checks (registry, next action, manifest hashes, foreign files, audit hash chain, event stream, ACL and secret scan, trusted signer pin, signed scope, project description) and reports `CONTEXT: INTACT` or `DEGRADED`.
   - `mun-probe` runs 8 checks inside the restored copy (identity, next action, launcher load, launch manifest, canonical root resolution on the new machine, launch pack, current state, resume pack) and reports `WORKABLE` or `DEGRADED`.

### Section 3: What sits under the hood (Differentiators)
- **Heading:** Built for receipts, not cloud lock-in

- **Local-first, zero dependencies.** Runs on Node 22+ builtins only. No cloud control plane, no telemetry, no `npm install`. Suitable for regulated or air-gapped environments where SaaS control planes cannot go.
- **Forensic watermarking and anonymized travelers.** Every copy is attributable and every leak is provable — without claiming theft-proofing. Exports are anonymized so travelers carry zero human identity.
- **Five-tier access and governed tool locker.** Role-based access spans five tiers (`viewer`, `operator`, `admin`, `master`, `owner`), with `admin` roles scoped per project. Organization-level tools sit behind a governed tool locker with four-eyes approval.
- **Deterministic intake and signed scope changes.** A deterministic intake analyzer drafts manifests for human sign-off ("the machine proposes, a human signs"), and scope updates move through a signed scope-change workflow.
- **Project lifecycle, spend budgets, and bounded checkouts.** Explicit project lifecycle states pair with three-currency spend budgets, TTL checkout tokens (`igc_`) that fail closed, a cumulative-disclosure ledger enforcing `disclosure_cap`, and per-worker trust scoring (`trusted`, `watched`, `untrusted`).
- **Tamper-evident audit and separated keys.** Every action appends to a hash-chained JSONL log with monotonic external anchoring to `mun-sink` (rollbacks refused). `mun keys --release` separates the licensor identity from the everyday dev key, and `mun keys --encrypt` arms private keys at rest with scrypt-derived AES-256-GCM.

### Section 4: Honest boundary (Trust Model)
- **Heading:** What Muniment enforces — and what it does not
- **Body:** We do not stop screenshots; we make copies provable. Muniment governs cooperation and makes violations attributable — it is not theft-proof and does not physically prevent misuse by a party holding plaintext or private keys. A licensee who already holds decrypted files cannot be physically stopped from copying them, and `mun-sink` records who holds an attested seat rather than bricking unattested copies. Instead, every traveler, watermark, grant, acceptance, and seat registration is serialized, provable, and auditable.
- **Link:** Read the full threat model in the FAQ (`/faq`)

### Bottom CTA
- **Heading:** Start with a local proof or a hosted licensing sink.
- **Body:** Run the zero-dependency CLI locally, or subscribe to an `mun-sink` plan for external audit anchoring, grant registration, and seat receipts.
- **CTA:** Compare plans (`/pricing`) | Quickstart (`/docs`)

---

## Page 2: Pricing (`/pricing`)

### Header
- **H1:** Pricing
- **Subhead:** Paid subscriptions with no free tier. Pricing is structured as **base + seats + projects** line items covering `mun-sink` external audit-chain anchoring, signed grant registration, and holder seat receipts enforced by `max_holders`. Access to a gated trial requires an invite key.
- **Placeholder note (internal — remove before launch):** All prices below are placeholders pending owner confirmation.

### Gated Trial (Invite Key Required)
- **Heading:** Gated trial via invite key
- **Body:** Muniment does not offer an open free tier. Evaluating the full traveler and `mun-sink` licensing loop requires an invite key, entered either on this invite-key gate or directly at Paddle checkout.
- **Form fields:** Invite key input (`MUN-INVITE-...`) + `Unlock trial checkout` button (placeholder until Paddle checkout/invite validation is wired).

### Plan & Line-Item Structure (Base + Seats + Projects)

| Feature | Solo | Company | 100+ Seats (Contract) |
| --- | --- | --- | --- |
| **Base price** | `[PRICE_SOLO_BASE]` | `[PRICE_COMPANY_BASE]` | Invoiced contract (`[PRICE_CONTRACT]`) |
| **Included seats** | 1 seat (operator) | ~10 seats | 100+ seats (custom allocation) |
| **Included projects** | ~5 projects | ~15 projects | Custom / unlimited projects |
| **Additional seat line item** | `[PRICE_ADDON_SEAT]` / seat | `[PRICE_ADDON_SEAT]` / seat | Custom schedule |
| **Additional project line item** | `[PRICE_ADDON_PROJECT]` / project | `[PRICE_ADDON_PROJECT]` / project | Custom schedule |
| **External audit anchoring (`POST /anchor`)** | Included (monotonic, rollback-refusing) | Included (monotonic, rollback-refusing) | Included (monotonic, rollback-refusing) |
| **Grant registry (`POST /grant`)** | Included | Included | Included |
| **Holder seat receipts (`POST /register`)** | Included | Included | Included |
| **Plaintext project content sent to sink** | Never | Never | Never |
| **Billing** | Paddle self-serve checkout | Paddle self-serve checkout | Invoiced contract (PO / net-30) |
| **Best for** | Independent operators shipping travelers across ~5 active projects | Teams (~10 seats, ~15 projects) coordinating contractors and external agents | Organizations with 100+ seats, custom compliance, or dedicated `mun-sink` deployments |
| **Action** | `[CTA_SOLO: Start Solo]` | `[CTA_COMPANY: Start Company]` | `[CTA_CONTRACT: Request contract]` |

### Plan Notes
- **No free tier:** Evaluation is gated by invite keys to keep `mun-sink` anchor and registry capacity reserved for verified operators.
- **What `mun-sink` sees:** The licensing service verifies Ed25519 signatures and stores anchor heads, signed grants, and holder receipts. It never sees plaintext project content or private keys.
- **How seat caps work:** When a grant names a `registry_url`, receiving copies sign a registration with their Ed25519 holder key. Within `max_holders` and plan limits, the sink issues a seat receipt (a sha256 fingerprint, not a sink signature) stored in `state/registry-receipt.json`. Over-cap registrations are refused a receipt (HTTP 403); the copy is not bricked, but runs unattested and attributable.
- **Self-hosted option:** `mun sink` (`dist/mun-sink.mjs`) can also be run on your own infrastructure with `--seed` to register project public keys and plan limits.
- **Taxes & billing:** Checkout, global sales tax, and B2B invoicing are handled by **Paddle** as Merchant of Record.

### Enterprise / Custom Inquiries
- **Heading:** Regulated or air-gapped deployment
- **Body:** If your environment requires self-hosted `mun-sink` licensing, custom seat structures, or security review documentation, contact sales.
- **CTA:** Contact sales (`/contact`)

---

## Page 3: Docs / Troubleshooting (`/docs`)

### Header
- **H1:** Documentation & Troubleshooting
- **Subhead:** Install requirements, CLI quickstart, the sender-to-receiver transfer flow, and exact diagnostics for common errors.

### 1. Install & Requirements
- **Runtime:** Node.js 22 or newer (`node --version`). `package.json` declares `"engines": { "node": ">=22" }`.
- **Dependencies:** None. Muniment uses Node.js built-in modules only. There is no `npm install` step and no build step.
- **Standalone receiver tools:** `dist/mun-receive.mjs`, `dist/mun-verify.mjs`, `dist/mun-probe.mjs`, and `dist/mun-sink.mjs` are self-contained ESM files.

### 2. CLI Quickstart
Run all commands from the project root using the unified entry point `mun.mjs`:

```bash
# 1. Seed project identity, registry, and metrics
node mun.mjs init

# Optional: also create the admin tree for dashboard sign-in and checkouts
node mun.mjs init --admin <admin-id> -p <password>

# 2. Prove the closed coordinator loop (assign -> scan -> report -> verdict)
node mun.mjs demo

# 3. Inspect current status (what is happening, blocked, and next)
node mun.mjs status

# 4. Launch the read-only local dashboard at http://127.0.0.1:4173
node mun.mjs serve

# 5. Run the test suite (synthetic fixtures only)
node mun.mjs test
```

### 3. Transfer & Receive Flow

#### Step A: Receiver mints keys (for sealed payloads and registry seats)
On the receiving machine, generate an X25519 delivery keypair (for payload sealing) and, if using a holder registry, an Ed25519 holder keypair (for signing seat registrations):

```bash
node mun.mjs keys --delivery   # creates state/keys/delivery.x25519.pem + .pub
node mun.mjs keys --holder     # creates state/keys/holder.ed25519.pem + .pub
```

Share only the `.pub` files with the sender. Never share `.pem` private keys.

#### Step B: Sender mints a grant and exports a signed bundle
```bash
node mun.mjs send exports/client-x \
  --licensee client-x \
  --content \
  --delivery-pub their-x25519.pub \
  --holder-pub their-ed25519.pub \
  --registry https://your-sink-host
```

Output in `exports/client-x/`:
- `<project-id>.mnb.json` — signed, checksummed bundle (with payload sealed to `their-x25519.pub`)
- `signer.pub.pem` — sender's Ed25519 public key (share out of band so the receiver can verify `key_id`)

#### Step C: Receiver pins, confirms, and verifies
Nothing is written to `<target-dir>` until checksums, Ed25519 signature, signer pin, and `--confirm` all pass.

```bash
# 1. Inspect bundle and read the sender's key_id fingerprint
node dist/mun-receive.mjs <bundle.mnb.json> ./restored

# 2. Verify key_id with the sender out of band, then pin the public key
node dist/mun-receive.mjs <bundle.mnb.json> ./restored \
  --pin <key_id> --pubkey signer.pub.pem

# 3. Unseal, unpack, record license-accepted in the audit chain, and register seat
node dist/mun-receive.mjs <bundle.mnb.json> ./restored \
  --pin <key_id> --pubkey signer.pub.pem \
  --delivery-key delivery.x25519.pem \
  --holder-key holder.ed25519.pem \
  --confirm
```

#### Step D: Verify context integrity and workability
```bash
# 10 integrity checks -> CONTEXT: INTACT (exit 0) or DEGRADED (exit 3)
node dist/mun-verify.mjs ./restored

# 8 workability checks -> WORKABLE or DEGRADED (must run inside the restored copy)
cd ./restored && node dist/mun-probe.mjs
```

### 4. Key Hardening & External Anchoring
```bash
# Separate the licensor signing identity (bundles + grants) from the dev audit key
node mun.mjs keys --release --key-pass <passphrase>

# Encrypt all plaintext private keys under state/keys/ at rest (scrypt + AES-256-GCM)
node mun.mjs keys --encrypt --key-pass <passphrase>

# Sign and publish an audit chain-head attestation to an external sink
node mun.mjs anchor --publish https://your-sink-host/anchor
```

### 5. Troubleshooting Common Errors

#### Untrusted signer
- **Error:** `UNTRUSTED: signer <key_id> not pinned.`
  - **Cause:** `mun-receive` refuses to unpack bundles from any signer not already recorded in `state/trusted-keys.json`.
  - **Fix:** Verify `<key_id>` with the sender over an out-of-band channel, then re-run with `--pin <key_id> --pubkey <signer.pub.pem>`, followed by `--confirm`.
- **Error:** `pinned pubkey does NOT match bundle signer - refusing (possible substitution)`
  - **Cause:** The `--pubkey` file supplied does not match the public key embedded in the bundle byte for byte, or conflicts with an existing pinned key for that `key_id`.
  - **Fix:** Stop and confirm with the sender. Do not overwrite `state/trusted-keys.json` unless you have verified a legitimate key rotation out of band.

#### Sealed payload without delivery key
- **Error:** `bundle payload is sealed to the licensee delivery key - re-run with --delivery-key <your-x25519.pem>`
  - **Cause:** The bundle was exported with `--delivery-pub` and its contents are encrypted with AES-256-GCM under an ephemeral X25519 key agreement.
  - **Fix:** Re-run `mun-receive` with `--delivery-key <path-to-your-delivery.x25519.pem>`.
- **Error:** `decryption failed - ciphertext tampered or wrong delivery key` or `ECDH failed - wrong delivery key?`
  - **Cause:** The `.pem` file does not match the `.pub` key the sender sealed the bundle to, or the ciphertext was modified in transit.
  - **Fix:** Confirm you passed the matching X25519 private key (not an Ed25519 holder or signing key) and that the bundle file was not truncated or edited.

#### Expired checkout
- **Error:** `checkout expired` or `checkout expired - it has been (or will be) swept`
  - **Cause:** Checkout tokens (`igc_`) carry a TTL and fail closed once expired. `sweepExpiredCheckouts` automatically releases expired holds and logs a `checkout-expired` audit entry.
  - **Fix:** Authenticate and request a fresh checkout with `node mun.mjs checkout <project_id> -u <user> -p <password> [--ttl <ms>]`.

#### Locked keys or missing passphrase
- **Error:** `passphrase required - set MUNIMENT_KEY_PASSPHRASE or pass --key-pass`
  - **Cause:** Private keys under `state/keys/` have been encrypted at rest (`mun ENCRYPTED PRIVATE KEY` envelopes) via `mun keys --encrypt` or `mun keys --release`. Signing operations (`grant`, `send`, `export`, `anchor`) fail loudly when keys are locked; routine audit entries fall back to unsigned entries.
  - **Fix:** Pass `--key-pass <passphrase>` on the CLI or export `MUNIMENT_KEY_PASSPHRASE` in the shell environment for the session.
- **Error:** `key decryption failed - wrong passphrase or tampered envelope`
  - **Cause:** The supplied passphrase does not decrypt the scrypt-derived AES-256-GCM key envelope, or the key file was modified.
  - **Fix:** Verify the passphrase (minimum 8 characters when encrypted) and check `node mun.mjs keys` to see which key files are encrypted.

---

## Page 4: FAQ (`/faq`)

### Header
- **H1:** Frequently Asked Questions
- **Subhead:** Threat model boundaries, key management, and what the licensing registry enforces.

### Threat Model & Honest Boundaries

**Q: Can Muniment stop a licensee from copying plaintext files or taking screenshots once they unseal a traveler?**
No. We do not stop screenshots; we make copies provable. Muniment governs cooperation and makes violations attributable — it is not theft-proof and does not physically prevent misuse by a party holding plaintext. Once a recipient decrypts a sealed traveler with their own delivery key, the files are readable on their machine. What Muniment provides is forensic watermarking ("every copy attributable, every leak provable"), a serialized signed grant, and a hash-chained `license-accepted` record.

**Q: Do exported travelers carry human identity?**
No. Exports are anonymized so travelers carry zero human identity.

**Q: How do access tiers, tool permissions, and scope changes work?**
Muniment enforces five-tier access (`viewer`, `operator`, `admin`, `master`, `owner`), where `admin` roles are project-scoped. Organization-level tools are gated by a governed tool locker requiring four-eyes approval. A deterministic intake analyzer drafts project manifests for human sign-off ("the machine proposes, a human signs"), and updates to a project's scope go through a signed scope-change workflow alongside explicit project lifecycle states and three-currency spend budgets.

**Q: Is Muniment DRM?**
No. DRM attempts to physically restrict what a user can do with plaintext on their own hardware. Muniment does not use obfuscation, kernel drivers, or remote kill switches, and it does not brick unattested copies. It enforces cooperative rules (signature verification, trust pinning, re-export refusal without `redistribute`, checkout TTLs, disclosure caps) and produces tamper-evident receipts.

**Q: What happens if a licensee forwards a sealed bundle to a third party?**
A sealed bundle's contents are encrypted to the licensee's X25519 delivery public key. Without the corresponding private key, a forwarded bundle is ciphertext and cannot be unpacked. Handing over usable access collapses to handing over the licensee's own private key — which makes the source of the redistribution attributable.

**Q: What counts as a security vulnerability in Muniment?**
Per `SECURITY.md`, vulnerabilities include: Ed25519 signature bypass on bundles, grants, scope manifests, or anchor attestations; secret leakage into exported `.mnb.json` bundles, events, or audit logs despite the export-time secret scan; path traversal outside `canonical_root`; undetected audit-chain forgery or truncation; trust-pinning bypass in `mun-receive`; and recovering sealed payload contents without the licensee's X25519 delivery private key.

**Q: What is explicitly outside the threat model?**
Social engineering (tricking a human into pinning an unverified `key_id` fingerprint or running `--confirm`), compromise of a licensee's own private key, and an attacker who already controls the operator's host filesystem. Out-of-band verification of the `key_id` fingerprint is a human responsibility by design; external anchoring exists specifically to detect history rewriting by a dishonest operator.

### Key Management

**Q: Are signing keys encrypted at rest by default?**
No. Initial project signing keys (`state/keys/*.ed25519.pem`, mode `0600`) are created as plaintext until the operator runs `node mun.mjs keys --encrypt --key-pass <passphrase>`. Encryption wraps each key in a scrypt-derived AES-256-GCM envelope (`mun ENCRYPTED PRIVATE KEY`), unlocked with `--key-pass` or `MUNIMENT_KEY_PASSPHRASE`.

**Q: Why are there separate dev, release, delivery, and holder keys?**
Each key has a narrow job:
- **Dev key (Ed25519):** Routine local audit signing.
- **Release key (Ed25519, `mun keys --release`):** Licensor identity for signing bundles and grants, kept separate from everyday dev operations.
- **Delivery key (X25519, `ig keys --delivery`):** Recipient-side key used to seal and unseal bundle payloads. X25519 keys seal payloads and cannot sign.
- **Holder key (Ed25519, `ig keys --holder`):** Recipient-side key used to sign seat registrations against `mun-sink`.

**Q: Do imported copies receive the sender's private signing keys?**
Never. `state/keys/` never leaves the originating machine, and the export-time secret scanner refuses bundles containing private keys or credential-shaped strings. Imported copies append unsigned local audit entries by design, and verifiers report unsigned counts explicitly rather than treating them as authentic.

**Q: Does Muniment prevent replaying an older legitimately signed bundle?**
No. A legitimately signed older bundle replays cleanly if re-imported. `exported_at` is signed inside the bundle and recorded in the audit log so operators can inspect bundle age.

### Registry & `mun-sink`

**Q: What does `mun-sink` enforce — and what does it not enforce?**
`mun-sink` performs three jobs:
1. **Anchor store (`POST /anchor`):** Stores signed audit-chain heads monotonically per project. Any sequence number lower than the stored head is refused as a rollback.
2. **Grant registry (`POST /grant`):** Verifies signed grants against seeded licensor public keys and enforces plan limits (`max_grants`, `max_holders_per_grant`, `max_seats_total`).
3. **Holder registry (`POST /register`):** Enforces `max_holders` by issuing seat receipts (sha256 fingerprints) up to the cap and refusing over-cap requests (HTTP 403).

`mun-sink` never accepts public keys over the wire (accounts are seeded by the operator) and never sees plaintext project content. It does not brick copies that fail to register or never contact the registry — those copies simply hold no seat receipt and run unattested.

**Q: Can I run `mun-sink` on my own server instead of using a hosted plan?**
Yes. `dist/mun-sink.mjs` is a standalone, zero-dependency Node.js HTTP server (`node mun.mjs sink --port 4180 --state ./sink-state --seed seed.json`). No hosted default is hardcoded into the CLI.

---

## Page 5: Contact (`/contact`)

### Header
- **H1:** Contact
- **Subhead:** Reach the team for licensing plans, self-hosted deployments, or private security disclosures.

### Sales & Licensing
- **Heading:** Plans, custom seats, and self-hosted `mun-sink`
- **Body:** For invite-key trial requests, 100+ seat invoiced contracts, custom `mun-sink` limits, or regulated-environment deployment questions, email our sales contact or use the form below.
- **Email:** `sales@[DOMAIN]` *(placeholder)*
- **Form fields:**
  - Name (required)
  - Work email (required)
  - Organization / team size (optional)
  - Topic (select: `Invite key / gated trial`, `Solo / Company plans`, `100+ seats invoiced contract`, `Self-hosted / regulated environment`, `Other`)
  - Message (required)
  - Submit button: `Send inquiry`

### Security Disclosures
- **Heading:** Report a security vulnerability
- **Body:** Do not open a public GitHub issue for security reports. Report privately using one of the channels below:
  - **Email:** `security@[DOMAIN]` *(placeholder)*
  - **GitHub:** Private security advisory on the `nkatz91/muniment` repository (Security tab → "Report a vulnerability") or direct message to `@nkatz91`.
- **What to include:** Reproduction steps, the affected command or module, and the impact you believe is possible. Confirmed issues receive an acknowledgement within a few days and a fix before public disclosure.
- **Supported versions:** Muniment is pre-1.0. Only the latest `0.1.x` line receives security fixes.

---

## Claim-Boundary Checklist

Every security-adjacent claim in the copy above mapped to its proven basis and the honest-boundary rule (`docs/website-brief.md` + `SECURITY.md`).

| # | Page / Section | Claim in Copy | Proven Basis | Honest Boundary Check | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Landing / Hero & Pipeline | Signed bundles verify Ed25519 end-to-end; tampered content fails loud. | `mun-receive.mjs` checksum + Ed25519 verification; brief proven claim #1. | Claims integrity verification, not secrecy or anti-copying. | PASS |
| 2 | Landing / Pipeline (Seal) | Export-time secret scan refuses credential-shaped content. | `giant-bundle.mjs` secret scanner; `SECURITY.md` vulnerability scope. | Describes export gate; does not claim impossibility of all leakage. | PASS |
| 3 | Landing / Pipeline (Seal) & FAQ | Sealed payloads (X25519 + AES-256-GCM) open only under the recipient's key; a forwarded bundle is ciphertext and self-incriminating. | `giant-seal.mjs` + `mun-receive.mjs` `openSealed`; brief proven claim #2. | Explicitly paired with FAQ/Boundary: once decrypted, plaintext is not physically protected. | PASS |
| 4 | Landing / Pipeline (License) | `--confirm` writes a hash-chained `license-accepted` entry into the local audit log. | `mun-receive.mjs` license acceptance; brief proven claim #3. | Claims auditable acceptance record, not physical lock-in. | PASS |
| 5 | Landing / Pipeline (License) & FAQ | Re-export from a licensed copy refuses unless the grant includes `redistribute`. | `giant-license.mjs` + `docs/project-iron-giant.md` G14. | Framed as cooperative product enforcement, not physical prevention. | PASS |
| 6 | Landing / Pipeline (License), Pricing & FAQ | Over-cap licensees get no seat receipt from `mun-sink`; copies run unattested and attributable, not bricked. | `mun-sink.mjs` `POST /register` + `SECURITY.md` Known accepted risks; brief proven claim #6. | Explicitly states cooperative enforcement; never implies DRM or bricking. | PASS |
| 7 | Landing / Pipeline (Verify) & Docs | `mun-verify` (10 checks -> `CONTEXT: INTACT`) and `mun-probe` (8 checks -> `WORKABLE`) prove a restored copy can seed work. | `dist/mun-verify.mjs`, `dist/mun-probe.mjs`, `docs/live-testing.md`; brief proven claim #4. | Accurately notes `mun-probe` must run inside the restored copy. | PASS |
| 8 | Landing / Differentiators & FAQ | External anchoring to `mun-sink` makes history rewriting/truncation detectable; sink enforces monotonic sequences and refuses rollbacks. | `giant-anchor.mjs` + `mun-sink.mjs` `POST /anchor`; brief proven claim #5. | States detection and rollback refusal, not prevention of local file editing. | PASS |
| 9 | Landing / Differentiators & Docs | Checkout tokens (`igc_`) expire on TTL and fail closed; cumulative-disclosure ledger refuses requests crossing `disclosure_cap`. | `giant-tree.mjs` G15 + `giant-disclosure.mjs` G16. | Scoped to active checkout cooperation on the host, not plaintext already served. | PASS |
| 10 | Landing / Trust Model & FAQ | Muniment governs cooperation and makes violations attributable; it does not physically prevent misuse by a party holding plaintext or private keys. | `docs/website-brief.md` HARD RULE + `SECURITY.md` "What does not count". | Canonical boundary language reused verbatim; explicitly rejects "DRM". | PASS |
| 11 | Docs & FAQ | Signing keys are plaintext (`0600`) until `mun keys --encrypt` / `--release` is run; locked keys fail loudly for grant/send/anchor and degrade routine audit to unsigned entries. | `SECURITY.md` Known accepted risks + `giant-keys.mjs`. | Honest disclosure of default at-rest key state and fallback behavior. | PASS |
| 12 | Docs & FAQ | Out-of-band `key_id` fingerprint verification is a human responsibility; legitimately signed older bundles replay cleanly (`exported_at` is signed/logged). | `SECURITY.md` "What does not count" + Known accepted risks. | No overclaiming of automatic trust or bundle freshness/anti-rollback. | PASS |
| 13 | Landing / Pipeline, Differentiators & FAQ | Forensic watermarking ("every copy attributable, every leak provable") and anonymized travelers carrying zero human identity. | Owner-approved feature surface update. | Explicitly paired with "not theft-proof" and "we do not stop screenshots; we make copies provable." | PASS |
| 14 | Landing / Differentiators & FAQ | Five-tier access (`viewer`/`operator`/`admin`/`master`/`owner`, project-scoped admins), four-eyes governed tool locker, signed scope-change workflow, deterministic intake analyzer ("the machine proposes, a human signs"), project lifecycle states, three-currency spend budgets. | Owner-approved feature surface update. | Describes deterministic human-in-the-loop governance, not autonomous enforcement or physical prevention. | PASS |
| 15 | Global Tone Check | Zero exclamation points, zero hype words ("revolutionary", etc.), zero fear language, zero invented prices. | Audited across all 5 pages. | All prices use `[PRICE_*]` placeholders; tone matches audit reports. | PASS |

---

## Architecture & Commerce Decisions (Settled)

### (a) Commerce (Merchant of Record): **Paddle** (Settled)
- **Decision:** Use **Paddle** as Merchant of Record for global sales tax, self-serve subscriptions (base + seats + projects line items), and B2B invoicing (100+ seat contracts).
- **Rationale:** Lemon Squeezy is discontinued/dead; Stripe Managed Payments carries an effective ~7%+ rate and remains limited-rollout. Paddle natively supports line-item seat/project billing and invoiced B2B contracts.
- **Commercial model:** No free tier; gated trial via invite keys (entered on the pricing invite gate or at Paddle checkout).

### (b) Repository Layout: **Separate repo (`muniment-site (current GitHub repo: iron-giant-site)`)** (Settled)
- **Decision:** Build and deploy the website in `nkatz91/muniment-site` rather than `site/` inside `nkatz91/muniment`.
- **Rationale:** Preserves the zero-dependency invariant, `.gitleaksignore` scope, and security-review boundary of `nkatz91/muniment` with no `node_modules` in the product repo.
