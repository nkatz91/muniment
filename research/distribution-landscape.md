# Distribution landscape — how comparable dev tools/CLIs actually ship

Date: 2026-12-22. Author: Devin (research sweep, public sources only).
Companion to `competitive-landscape.md` (that file covers *who* Iron Giant
competes with; this file covers *how* products like it reach machines).
Re-verify before any packaging decision — this space moves monthly.

Scope question: Iron Giant is a zero-dependency Node 22+ CLI (`node ig.mjs`,
plus standalone tools in `dist/`). It must run on customer machines with no
toolchain assumptions. What do comparable CLIs actually do, and what does
each option cost?

## 1. What the reference CLIs ship today

| CLI | Runtime | Primary install paths | Update story | Release integrity |
|---|---|---|---|---|
| **Vercel CLI** | Node.js + native binaries | `npm i -g vercel`; standalone installer `curl -fsSL https://vercel.com/setup.sh \| bash` (macOS/Linux); new `@vercel/vc-native-<platform>` packages wired in as npm `optionalDependencies` — a small JS launcher (`vc.js`) picks the platform binary | `vercel upgrade` (self-updates standalone installs; defers to package manager for npm installs); `vercel doctor` diagnoses multiple installs on PATH | Per-platform packages resolved from registry; launcher checks native package integrity before download |
| **Supabase CLI** | Go today → TypeScript port via **Bun `--compile`** (ADR 0011) | `npm install -D supabase` (project-scoped, run via `npx`); `brew install supabase/tap/supabase`; scoop bucket; `curl …/install \| bash`; `.deb/.rpm/.apk/.pkg.tar.zst` on GitHub Releases | Whatever channel installed it; no self-updater | Per-platform archives + checksums on Releases |
| **Stripe CLI** | Go | Install script `cli.stripe.com/install.sh` / `install.ps1` (**recommended — enables auto-updates**); brew; own apt/yum repos (GPG-signed); winget; scoop; npm wrapper `@stripe/cli`; `stripe/stripe-cli` Docker image | Installer-script installs auto-update; package-manager installs don't — `pkg/installmethod` detects how it was installed and prints the right upgrade command | GitHub Releases ship `*-checksums.txt` **and `*.sig`** (signed checksums); release commits GPG-signed |
| **Turso CLI** | Go (`turso-cli`) → Rust (`turso_cli`) | `curl -sSfL https://get.tur.so/install.sh \| bash`; `brew install tursodatabase/tap/turso`; `go install`; per-release shell + PowerShell installers and per-platform archives with checksums on Releases (cargo-dist-style) | Channel-managed | Per-file checksums on Releases |
| **1Password CLI (`op`)** | Go | `brew install --cask 1password-cli`; `winget install 1password-cli`; apt/dnf/apk repos; manual `.pkg`/`.zip` from their CDN | `op update` downloads latest installer; package-manager upgrades per channel | `.pkg` Developer-ID-signed (fingerprint published); `.zip` + GPG `.sig` w/ published key; a dedicated "verify authenticity" doc page |

Sources: [D1][D2][D3][D4][D5][D6][D7][D8][D9][D10]

**Pattern:** nobody in this set ships "just npm." Every serious CLI offers a
binary or installer path *plus* at least one package-manager path, and the
ones with security reputations (Stripe, 1Password) publish signatures on
release artifacts and document verification. npm is either the primary
channel (Vercel) or a thin wrapper around a binary (Supabase, Stripe).

## 2. Packaging options for a zero-dep Node CLI

### A. Ship source via npm — `npm i -g` / `npx` (status quo +)

How the project runs today (`node ig.mjs`) is already the npm model: the
artifact is the `.mjs` source, Node is the runtime assumption. Publishing an
`irongiant` package with a `bin` entry gives `npx irongiant …` and
`npm i -g irongiant` for free — zero build pipeline. [D11]

- **Cost:** lowest of any option. No bundler, no code signing, no
  platform matrix.
- **Integrity:** the npm registry signs tarballs with ECDSA registry
  signatures; `npm audit signatures` verifies. `npm publish --provenance`
  attaches Sigstore-based build provenance when publishing from CI. [D12][D13]
- **Catch:** requires Node 22+ on the customer machine. The "no toolchain
  assumptions" requirement is only *partially* met — Node is a toolchain.
  For regulated/air-gapped buyers the README's "Node 22+, nothing else"
  pitch actually lands well; for non-devs it's a real barrier.
- npm also gives the update story for free (`npm i -g irongiant@latest`),
  and the `update-notifier` pattern (async, non-blocking check that
  displays on the *next* run) is the standard way to tell users a newer
  version exists without slowing startup. [D14]

### B. Node SEA (single executable application)

Inject a bundled script into the `node` binary itself. Supported since
v18.16/19.7; **v25.5.0 added `--build-sea`**, which builds the SEA blob
with Node's own CLI — no `postject` step needed on that path. SEA supports
both CommonJS and ESM payloads. [D15][D16]

- **Cost:** per-platform build matrix (you produce a binary per OS/arch —
  cross-building is your CI's problem). Binary size ≈ a full Node runtime
  (~100 MB class), versus ~10–20 MB for a Go binary.
- **Signing burden is real:** on macOS arm64 an injected-but-unsigned
  binary is *killed on launch*; ad-hoc `codesign` works on the build
  machine, but distributing to other Macs needs a Developer ID cert +
  notarization ($99/yr Apple Developer). On Windows, unsigned → SmartScreen
  block (see §4). [D17][D18]
- Stability index 1.1 ("active development") — usable, still moving. [D15]
- Vercel's own trajectory is the tell: they started with npm-only, and in
  late 2026 moved to per-platform native packages as the *default* with
  the Node CLI kept for Windows specifically *because their Windows
  binaries aren't signed yet*. [D3] Even Vercel treats signing as the
  gating issue.

### C. `@yao-pkg/pkg` (community fork of archived `vercel/pkg`)

`vercel/pkg` was archived January 2024; `yao-pkg/pkg` is the maintained
drop-in. Two modes: Standard (patched Node + V8 bytecode + virtual FS)
and `--sea` (stock Node SEA). Builds Node ≥22 on the build host,
cross-compiles win/mac/linux. [D19][D20]

- Slightly friendlier than raw SEA: bytecode compilation keeps source out
  of the binary, VFS makes `fs`/`path` behave, and `--sea` mode reuses the
  stock-runtime path. Same signing/notarization burden as SEA.
- A solo maintainer fork is a supply-chain consideration for a security
  product — worth noting, not disqualifying.

### D. `bun --compile` / `deno compile`

Single-file executables produced by the Bun/Deno runtimes. **Supabase's
ADR 0011 chose Bun `--compile`** for their Go→TypeScript CLI port,
keeping identical artifact shape to their old GoReleaser output. [D5]

- Smaller/faster to build than SEA and skips postject-style injection.
- Catch: it runs under *Bun's* runtime, not Node's. Iron Giant's value is
  "auditable, boring, Node-builtins-only" — swapping runtimes changes
  crypto/file-system edge behavior and the audit surface. A port to Bun
  semantics is a correctness re-test, not a packaging toggle.

### E. Port the deliverable to Go/Rust

What Stripe, Turso, 1Password, and (originally) Supabase ship: a real
static binary, ~10–20 MB, trivially cross-compiled, signing story is
mature. Cost = rewriting the product. Not a packaging choice — a
re-platforming choice. Only listed because it's what the market's
"serious CLIs" converge on.

## 3. Install + update channel patterns

- **`curl \| bash` installers** (Turso `get.tur.so`, Stripe `cli.stripe.com`,
  Vercel `setup.sh`): drop a binary into a user-owned dir, edit PATH in the
  shell profile, print verification output. Stripe's installer *enables
  auto-update* while package-manager installs *can't* — the install
  channel determines which update mechanism is even legal. [D7][D8][D9]
- **Package managers** (brew tap, scoop bucket, winget, apt repo): updates
  and trust ride the ecosystem. Stripe handles the resulting fragmentation
  by *detecting the install method at runtime* and printing the correct
  upgrade command — a cheap, copyable pattern (`pkg/installmethod`). [D8]
- **npm global**: updates via the package manager; `update-notifier`
  (detached-child, cached result, notify-next-run) is the polite pattern
  for telling users. [D14]
- **Self-update commands** (`vercel upgrade`, `op update`): only sane when
  the binary can verify what it downloads — Stripe ships signed checksums,
  1Password signs installers and publishes fingerprints. [D6][D10] For a
  product whose pitch is verification, an unverified self-updater would be
  self-defeating.
- **Hosted update APIs** (e.g., Keygen's Distribution API): see
  `licensing-pricing-landscape.md` — it's a paid service, not worth it
  over GitHub Releases + signed checksums at this size.

## 4. The real gate: code signing + reputation

This is the part that decides the binary-vs-source question.

- **Windows SmartScreen is reputation-based.** Unsigned binaries get a
  strong block ("Windows protected your PC"), and **signing alone doesn't
  clear it** — reputation accrues over weeks of clean installs. EV certs
  no longer bypass it. OV cert ≈ $150–300/yr (+ hardware token per CA/B
  rules); Azure Artifact Signing ≈ $9.99/mo but only for individuals in
  US/Canada and orgs in US/CA/EU/UK. Self-signed = same as unsigned to
  SmartScreen. [D17][D21]
- **macOS** is binary: Developer ID + notarization or the binary is
  killed/quarantined. Ad-hoc signing works only on the machine that
  built it. [D18][D22]
- **Source/script distribution skips all of it.** `node ig.mjs` has no
  executable to sign; integrity rides on npm registry signatures +
  provenance instead. That is a genuine architectural advantage of the
  current zero-dep source model — *as long as Node on the target is
  acceptable*.

## 5. Recommendation for Iron Giant (recommendation, not settled decision)

**Phase 1 (now): npm + GitHub Releases, source-included.** Publish
`irongiant` to npm with `bin`, publish `--provenance` from CI, attach
signed checksums (Stripe pattern) to Releases. Cost ~$0, matches the
audit-first posture, and every install path already exists. The
"requires Node 22+" line is honest positioning for the dev-tool buyer.

**Phase 2 (when a non-Node customer appears): SEA binaries, signed.**
`--build-sea` on Node 25.5+ gives per-platform binaries with zero extra
deps. Budget for: OV cert or Azure Artifact Signing (Windows), Apple
Developer ID (macOS), and a SmartScreen reputation warm-up period —
launch the binaries *before* you need them to be warning-free.

**Deliberately skip for now:** curl|bash installers (no verified
self-update story → unverifiable pipe-to-shell hurts the brand), Go/Rust
ports (re-platforming), hosted update APIs (overkill), Bun/Deno
repackaging (runtime change ≠ packaging change).

## Sources

- [D1] https://www.npmjs.com/package/vercel — npm install + `setup.sh`
  standalone installer, `vercel upgrade`/`doctor` (accessed 2026-12-22)
- [D2] https://vercel.com/docs/cli — install/upgrade matrix
  (accessed 2026-12-22)
- [D3] https://github.com/vercel/vercel/blob/main/packages/cli/docs/launcher.md
  — `vc.js` launcher, `@vercel/vc-native-*` optionalDeps, Windows caveat
  (accessed 2026-12-22)
- [D4] https://supabase.com/docs/guides/local-development/cli/getting-started
  — npm/brew/scoop/Linux-package install paths (accessed 2026-12-22)
- [D5] https://github.com/supabase/cli/blob/develop/docs/adr/0011-cli-release-and-distribution-strategy.md
  — Bun `--compile` decision, channel inventory (accessed 2026-12-22)
- [D6] https://github.com/stripe/stripe-cli/blob/master/README.md —
  install script enables auto-updates; apt/yum/winget/scoop/npm/docker
  (accessed 2026-12-22)
- [D7] https://github.com/stripe/stripe-cli/releases — per-platform
  checksums + `.sig` files (accessed 2026-12-22)
- [D8] https://github.com/stripe/stripe-cli/blob/v1.56.2/pkg/installmethod/installmethod.go
  — install-method detection → per-channel upgrade advice (accessed
  2026-12-22)
- [D9] https://github.com/tursodatabase/turso-cli and
  https://github.com/tursodatabase/turso-install — get.tur.so script,
  brew tap, go install (accessed 2026-12-22)
- [D10] https://www.1password.dev/cli/verify and
  https://www.1password.dev/cli/get-started — signed pkg/zip, published
  fingerprints, `op update` (accessed 2026-12-22)
- [D11] https://docs.npmjs.com/ — package `bin` publishing model
  (accessed 2026-12-22)
- [D12] https://docs.npmjs.com/about-registry-signatures — ECDSA
  registry signatures, `npm audit signatures` (accessed 2026-12-22)
- [D13] https://docs.npmjs.com/generating-provenance-statements —
  `npm publish --provenance` (Sigstore) (accessed 2026-12-22)
- [D14] https://github.com/sindresorhus/update-notifier — deferred,
  non-blocking update check pattern (accessed 2026-12-22)
- [D15] https://nodejs.org/api/single-executable-applications.html —
  SEA mechanics, `--build-sea` (v25.5.0), signing steps, Stability 1.1
  (accessed 2026-12-22)
- [D16] https://joyeecheung.github.io/blog/2026/01/26/improving-single-executable-application-building-for-node-js/
  — `--build-sea` background (accessed 2026-12-22)
- [D17] https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options
  — SmartScreen behavior per signing option, EV no longer bypasses,
  Azure Artifact Signing $9.99/mo eligibility (accessed 2026-12-22)
- [D18] https://github.com/nodejs/postject/issues/76 — macOS arm64 kills
  injected unsigned binaries; ad-hoc codesign fix (accessed 2026-12-22)
- [D19] https://yao-pkg.github.io/pkg/ — Standard vs SEA modes, Node ≥22
  build host (accessed 2026-12-22)
- [D20] https://github.com/vercel/pkg — archived Jan 2024, points at
  Node SEA (accessed 2026-12-22)
- [D21] https://sundrymill.com/blog/windows-protected-your-pc-code-signing-cost
  — SmartScreen reputation accrual, "Run anyway" UX cost (accessed
  2026-12-22)
- [D22] https://whoooop.co.uk/blog/node-single-executable-application —
  ad-hoc vs Developer ID signing boundary (accessed 2026-12-22)
