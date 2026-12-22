# Audit toolchain — free, well-tested tools for product + website

Date: 2026-12-22 · Author: Devin research thread · Status: inventory + recommendation

Purpose: map every audit dimension Nate asked for — security, usability,
safety, legal, errors/fails, ADA compliance, UI ease — to free, mature
tools that can run locally and in CI, for BOTH the Iron Giant CLI
(zero-dep Node 22+) and the future marketing site (Next.js on Vercel, per
`docs/website-brief.md`). Every tool listed is free to use at the tiers
described; paid upsell paths are flagged where they exist.

Cross-references: `research/compliance-checklist.md` (legal obligations
these tools partially discharge), `research/distribution-landscape.md`
(signing/provenance requirements), `research/licensing-pricing-landscape.md`
(claim-boundary posture), `research/community-signals.md`.

Convention: "gate" = fails CI; "report" = generates findings for review.

---

## 1. The CLI / product (Node, zero-dependency)

### 1a. Correctness, errors, failure modes

| Tool | License | What it catches | Where it runs |
| --- | --- | --- | --- |
| `node --test` + `node:test` | Node built-in | The existing suite (100+ cases incl. adversarial). Free, zero install. | Local + CI |
| `node --test --experimental-test-coverage` | Node built-in | Coverage without adding c8/nyc deps. Coarse but honest. | Local + CI |
| fast-check | MIT | Property-based testing / mini-fuzzer: generates hostile inputs instead of hand-picked ones. Purpose-built for exactly Iron Giant's risk surface: `validateScopeManifest`, `validateDeliverables`, `validateRunPolicy`, `decryptFile`, bundle `importBundle`, arg parsing — parser/gate functions where a crafted input should never throw unhandled or produce a grant. Canonicalize round-trip properties (`canonicalize` → parse → identical hash) are classic PBT targets. | Local + CI |
| StrykerJS (`@stryker-mutator/core`) | Apache-2.0 | Mutation testing — kills test-suite mutants to find assertions that don't actually assert. Highest value on the security-sensitive modules (`giant-license.mjs`, `giant-bundle.mjs` verify paths, `giant-tree.mjs` cap checks): a surviving mutant in `verifyGrant` = a test gap in the trust boundary. | Periodic local run (slow — not per-commit) |
| TypeScript `tsc --noEmit --allowJs --checkJs` | Apache-2.0 | Type errors in `.mjs` via inference + JSDoc — catches undefined vars, wrong arg shapes, unreachable branches across the 30+ modules without converting anything. Zero new syntax required. | Local + CI |
| ESLint + `eslint-plugin-security` | MIT | `detect-object-injection`, `detect-non-literal-fs-filename`, `detect-child-process` — all on-point: Iron Giant is a filesystem+exec tool where path traversal and injection are the real bugs, not XSS. | Local + CI |

Why PBT matters here specifically: every security decision in this
product flows through parser/validator functions on untrusted input
(bundles arrive from strangers). Example-based tests prove the cases the
author imagined; fast-check proves the negation — "no input sequence
makes `checkAccess` return truthy without a valid session."

### 1b. Security (SAST, secrets, supply-chain posture)

| Tool | License | What it catches | Fit for Iron Giant |
| --- | --- | --- | --- |
| gitleaks | MIT | Secrets in repo/commits. **Already configured** (`.gitleaksignore` exists). | In place — keep |
| Semgrep CE | LGPL-2.1 | SAST patterns: injection, path traversal, object injection, prototype pollution, insecure crypto. Community rules run fully offline (`semgrep scan --config auto`, `--metrics=off`). JS ruleset is free; some rules marked "Pro" need login — the OSS subset is still meaningful. Custom rules are YAML — could encode Iron Giant invariants ("`appendAudit` calls always pass `signingKey`", "no `writeFileSync` on user-controlled paths outside ROOT"). | Strong — the only free SAST that supports custom per-codebase rules cheaply |
| Bearer CLI | Elastic-2.0 (CLI free; Pro via Cycode) | SAST **plus sensitive-data-flow analysis**: detects PII (names, emails, identifiers) flowing into logs/files — generates RoPA/DPIA-oriented privacy reports. Directly relevant given `compliance-checklist.md` GDPR findings (sink fields, `assigned_users`, audit actors). | Strong — privacy angle no other free SAST has |
| OSV-Scanner | Apache-2.0 | Dependency CVEs via OSV.dev. Product is zero-dep so near-empty output today — but the website + devDeps change that. Also useful as the *claim substantiation* tool: "we run dep scanning" needs a tool that exists. | Website + devDeps |
| Trivy (fs mode) | Apache-2.0 | All-in-one: deps, secrets, misconfigs. Alternative to OSV+trufflehog if one binary is preferred. | Optional |
| OpenSSF Scorecard | Apache-2.0 | Repo posture: branch protection, signed releases, token hygiene, dangerous workflows. Free for public repos; private repos run the CLI without the hosted action. | Post-publish hygiene gate |

### 1c. CLI usability / "UI ease" for a terminal product

No automation tool tests CLI usability meaningfully. The honest stack:

| Tool | License | What it catches |
| --- | --- | --- |
| `node:test` integration runs on ig.mjs | built-in | Exit codes, JSON shape stability, error-message quality for every failure path (`fail()` text IS the UX). Add a test that asserts every `usage:` string names the missing flag. |
| clig.dev guidelines | CC-BY | The community-accepted CLI UX checklist (human vs machine output, `--json`, stderr/stdout discipline, discoverable `--help`). Treat as the manual checklist — Iron Giant already has `--json`; checklist compliance is a review, not a tool. |
| Try/catch harness on `fail()` paths | built-in | Every user-facing error should exit non-zero with one clean line — testable. |

The ig-serve dashboard is a web UI — it's covered by the website stack
below (axe works on localhost).

---

## 2. The website (Next.js on Vercel)

### 2a. Accessibility / ADA compliance

| Tool | License | What it catches | Notes |
| --- | --- | --- | --- |
| `@axe-core/playwright` | MPL-2.0 | WCAG 2.x A/AA violations in rendered DOM, in CI. Current axe-core (4.14) supports `wcag22aa` tag — the target standard from the compliance doc. Zero violations = the baseline gate. | The industry-standard engine — Deque's axe powers Lighthouse, Accessibility Insights, Pa11y's optional runner |
| `eslint-plugin-jsx-a11y` | MIT | Static JSX a11y errors at lint time (alt text, aria attrs, label association). **Already bundled with Next's `eslint-config-next`** — extend `strict` config + map custom components. | Lint-time gate |
| Pa11y CI | LGPL-3.0 | Batch URL scanning (sitemap-driven), exit-code gate. Runs BOTH HTML_CodeSniffer and axe runners — catches issues axe alone misses. | CI gate on the deployed preview URL |
| Lighthouse CI (`@lhci/cli`) | Apache-2.0 | a11y score + perf/Core Web Vitals + SEO + best-practices in one run, with assertions. Free public server or self-host. | CI gate |
| WAVE browser extension | Free (API paid) | Visual a11y overlay for design review — catches contrast/structure visually. Human-driven pass. | Manual review |
| Accessibility Insights for Web | MIT (Microsoft) | Guided **manual** WCAG 2.x assessment — keyboard nav, focus order, landmarks — the checks automation can't do. | Manual assessment; produces an artifact for legal defensibility |
| NVDA | GPL-2.0 (free) | Real screen-reader pass. Automation finds ~30-40% of WCAG issues; a screen-reader walkthrough is the difference between "scanned clean" and "usable". | Manual |

Important honest boundary: **automated a11y coverage tops out around
30-40% of WCAG criteria** — color-in-context, cognitive load, focus
management in custom flows need human testing. The legal posture from
`compliance-checklist.md` (WCAG 2.2 AA as universal answer) means the
free stack gets you to "systematically tested + documented process,"
which is what actually matters for ADA/EAA defensibility — combined with
an accessibility statement page and a feedback route.

### 2b. Errors, UI ease, E2E

| Tool | License | What it catches |
| --- | --- | --- |
| Playwright | Apache-2.0 | E2E flows across real browsers: signup→invite→download→grant flows, checkout gating, form errors, keyboard-only paths. Free, MS-maintained, doubles as the axe runner host. |
| webhint | Apache-2.0 | Cross-cutting: a11y hints, security headers, broken links, perf, Nu HTML validation — one config (`.hintrc`) covers multiple audit dimensions. |
| Lighthouse CI | (above) | CWV budgets — the checkout page conversion killer is LCP/CLS. Gate on `categories:performance >= 0.9`. |
| Nu HTML checker (`@hint/hint-html-checker` or `vnu`) | MIT/W3C | Markup validity — actual errors, not just accessibility. |

### 2c. Live-site security

| Tool | License | What it catches |
| --- | --- | --- |
| OWASP ZAP Baseline | Apache-2.0 | Passive spider + passive scan of the running site — headers, cookies, info leakage. CI-safe by design (no active attacks), ~minutes per run. Official GitHub Action files findings as issues. |
| Mozilla Observatory / securityheaders.com | Free scans | Header posture grade — the cheapest possible check on CSP/HSTS/XFO; run once per release. |
| webhint | (above) | `disown-opener`, `no-vulnerable-libraries`, `https-only` hints. |

### 2d. Prose, links, claims — the "legal exposure" layer nobody automates

| Tool | License | What it catches | Iron Giant angle |
| --- | --- | --- | --- |
| **Vale** | MIT | Prose linting with **custom YAML rules**. | THE fit for the claim-boundary requirement: a `iron-giant/` style pack can hard-fail banned overclaims — "prevents", "guaranteed", "military-grade", "unleakable", "stops exfiltration" — enforcing the attribution-not-DRM positioning at CI time. No other tool does this. Also ships Microsoft/Google style packs for baseline quality. |
| lychee | MIT/Apache-2.0 | Broken links in Markdown/docs/site — fast Rust checker, GitHub Action, cache-aware, JUnit output. | Every research doc + the site links out; a dead citation link = a broken claim. |
| cspell | MIT | Spellcheck with code-aware dictionaries (identifiers, technical terms). | Typos in security docs undermine the credibility thesis. |
| markdownlint (`markdownlint-cli2`) | MIT | Structural consistency of the doc corpus. | Cheap consistency gate. |

### 2e. License/copyright compliance (the legal dimension that's automatable)

| Tool | License | What it catches |
| --- | --- | --- |
| REUSE tool | GPL-3.0 | SPDX headers on every file + `reuse lint` gate. Produces SBOM-quality per-file provenance — which doubles as **export-control hygiene** (the EAR path-A "publishable source" posture from compliance-checklist wants clean license headers anyway). |
| ScanCode Toolkit | Apache-2.0 (+ nexB notices) | License/copyright detection on vendored or copied code — the reference SCA scanner. Zero-dep product has little vendored code today; run on any future `vendor/` dir and on SEA bundles. |
| `license-checker` (npm) | BSD-3 | License enumeration of devDeps + website deps — catches a GPL dep sneaking into the site build. |

---

## 3. What no tool covers — the manual layer

Tools can't audit these; list so they don't get assumed away:

- **Threat model / trust-boundary review** — the cooperative-enforcement
  model (licenses attest, not prevent) is a *design* property a scanner
  can't verify. Needs a structured review: STRIDE-lite per boundary in
  SECURITY.md, or an external pentest when revenue justifies it.
- **Human usability testing** — the "audience: solo founder evaluating
  under time pressure" UX claims (README, website conversion) need 3-5
  hallway tests, not a lint rule.
- **Legal sign-off** — tools generate artifacts; a lawyer (or the
  compliance checklist) interprets them. EAA/GDPR/EAR obligations from
  `research/compliance-checklist.md` are process requirements, not
  scannable code properties.
- **Claim-boundary review** — Vale flags banned words, but honest framing
  ("attribution not prevention") is editorial judgment.
- **Adversarial UX** — dark-pattern review of checkout/cancellation
  (ROSCA/AB 2863 compliance is behavioral: is online cancel actually as
  easy as signup? That's a click-path test Playwright can *mechanize*
  but a human must *judge*).

---

## 4. Recommended minimum viable stack

Ranked by value-per-setup-hour. Everything below is free.

**Day one (product):**
1. fast-check on the parser/gate functions (bundle verify, manifest
   validate, arg parse, cap checks)
2. `tsc --noEmit --allowJs --checkJs` over `src/`
3. Semgrep CE `--config auto` + 3-5 custom rules for project invariants
4. Bearer CLI scan → privacy report (feeds the GDPR RoPA question)
5. gitleaks already in place — add to CI if not already
6. `node --test --experimental-test-coverage` wired into the existing runner

**Website when built:**
7. `eslint-plugin-jsx-a11y` strict (ships with Next anyway)
8. `@axe-core/playwright` with `wcag2a wcag2aa wcag21a wcag21aa wcag22aa`
   on every page + interactive states
9. Playwright E2E for the invite→checkout→download path
10. Lighthouse CI gates (perf ≥0.9, a11y = 1.0, best-practices ≥0.9)
11. Pa11y CI against the sitemap (second engine catches axe misses)
12. ZAP baseline action on the deploy URL + Observatory header check
13. Vale with an iron-giant claim-boundary style pack
14. lychee on docs + site links
15. Accessibility Insights guided assessment + NVDA pass before launch
    (the documented-process layer legal defensibility needs)

**Periodic:**
16. StrykerJS on `giant-license`, `giant-bundle`, `giant-tree` (mutation
    score on trust-boundary modules)
17. ScanCode when vendored content or SEA bundling ships
18. OpenSSF Scorecard post-publication

**CI sketch** (GitHub Actions — free minutes on public repo; private
repos have free-tier minutes that are tight):
- per-commit: tests + tsc + eslint + gitleaks + lychee
- per-PR to main: + semgrep, bearer, coverage
- on deploy: + axe/playwright, lighthouse-ci, pa11y, zap-baseline
- nightly/weekly: stryker (slow), osv-scanner, scorecard

**Cost: $0.** Every tool above is open source or has a free tier
sufficient for a solo operator. The first paid upgrade worth buying is a
real security audit (human pentest) once revenue exists — no tool
substitutes for it.

---

## Sources

- axe/Pa11y/Lighthouse comparison: https://accessibility.build/guides/accessibility-testing-ci-cd (accessed 2026-12-22)
- axe vs Lighthouse vs WAVE vs Pa11y: https://www.a11yflow.dev/blog/axe-vs-lighthouse-vs-wave-vs-pa11y (accessed 2026-12-22)
- pa11y-ci: https://github.com/pa11y/pa11y-ci (accessed 2026-12-22)
- Semgrep CE: https://semgrep.dev/products/community-edition/ + https://docs.semgrep.dev/deployment/oss-deployment (accessed 2026-12-22)
- OSV-Scanner: https://google.github.io/osv-scanner/ + https://github.com/google/osv-scanner (accessed 2026-12-22)
- Vale: https://github.com/vale-cli/vale + https://docs.vale.sh/ (accessed 2026-12-22)
- eslint-plugin-jsx-a11y: https://github.com/jsx-eslint/eslint-plugin-jsx-a11y + https://nextjs.org/docs/architecture/accessibility (accessed 2026-12-22)
- webhint: https://webhint.io/ + https://github.com/webhintio/hint (accessed 2026-12-22)
- REUSE: https://github.com/fsfe/reuse-tool + https://reuse.software/comparison/ (accessed 2026-12-22)
- ScanCode: https://github.com/aboutcode-org/scancode-toolkit (accessed 2026-12-22)
- ZAP baseline: https://github.com/zaproxy/action-baseline + https://www.zaproxy.org/docs/docker/baseline-scan/ (accessed 2026-12-22)
- fast-check: https://github.com/dubzzz/fast-check + https://fast-check.dev/advanced/fuzzing (accessed 2026-12-22)
- StrykerJS: https://stryker-mutator.io/ + https://github.com/stryker-mutator/stryker-js (accessed 2026-12-22)
- lychee: https://github.com/lycheeverse/lychee + https://github.com/lycheeverse/lychee-action + https://lychee.cli.rs/continuous-integration/github/ (accessed 2026-12-22)
- Bearer CLI: https://docs.bearer.com/ + https://github.com/Bearer/bearer + https://docs.bearer.com/guides/privacy/ (accessed 2026-12-22)
- OpenSSF Scorecard: https://scorecard.dev/ + https://github.com/ossf/scorecard-action (accessed 2026-12-22)
