# Show HN draft — launch copy for Quittary

Date: 2026-12-22 · Author: Devin research thread · Status: draft (ready before repo flips public)

Purpose: Show HN is a one-shot. This is the title, post, first
comment, and the pre-answered hostile-question map. Angle per
`go-to-market.md`: **attribution, not prevention** — the honest-
posture framing is what HN rewards; anything DRM-adjacent gets
torched.

**Mechanics:** title ≤80 chars incl. "Show HN: " prefix. Post links
to the repo README (= landing page, per launch-type research) unless
the live-artifact page is up — if it is, link there; a runnable demo
beats a README. Post Tue–Thu, ~9–11am ET. First comment goes up
immediately after posting.

---

## Title (pick one; char counts include "Show HN: ")

```
Show HN: Quittary – forensically-marked deliverables that name their leaker   [74]  <- PICK
Show HN: Quittary – signed deliverables that prove which copy leaked         [73]  (hybrid: names facts, not people - A/B vs pick)
Show HN: Quittary – signed, sealed deliverables; every copy attributable      [74]
Show HN: Quittary – sealed deliverables with invisible per-recipient marks    [73]
```

Reviewer verdict: option 1 (or the hybrid) — "leaker" is a forensic claim that concedes the leak happened; prevention-words are what triggers the DRM pile-on. The hybrid flips from accusing a person to exhibiting a fact, which is what holds up in an actual dispute. Option 2 is the same claim with less click energy; option 3 buries the benefit. First option leads with the capability, not the category — HN clicks
concrete claims. Avoid "control plane", "governance", "DRM",
"protect", "secure" anywhere in the title.

## First comment (post immediately)

```
Author here. The one-sentence version: Quittary ships your work as a
signed, sealed bundle (we call them "travelers") with an invisible
per-recipient mark embedded in every file — so if a copy leaks, you
can name which recipient it came from, and the signed hash chain
proves what you sent and when.

The honest version of the pitch: we can't stop a phone camera, and
anyone who says they can is lying to you. Screenshots and copy-paste
always exist. What we can do is make every copy *attributable* and
every leak *provable* — which is the difference between a leak you
shrug at and a leak you can actually act on. Most freelance/client
disputes today are unprosecutable simply because nobody can prove
what left.

What it is: zero-dependency Node 22+, local-first, offline-capable.
Ed25519 signing, X25519 delivery sealing, hash-chained audit log,
invisible forensic marks at keyed positions, a holder registry for
seat attestation, and a governed agent/worker model on top (clearance
tiers, capability lockers, scope-change approvals — agents are
first-class citizens with caps, not root).

What's deliberately free: the recipient side. qtr-receive/qtr-verify/
qtr-probe are Apache-2.0 in dist/ — the person you deliver to pays
nothing, downloads nothing gated, and can verify the whole bundle.
The license model: BUSL-1.1 with a grant covering eval + recipient
use; production use is licensed. Source converts to Apache-2.0 two
years after each release.

Things I'd love broken: the mark survives whitespace/refactor attacks
by design (redundant keyed positions + a mark-free similarity
fallback), but the obvious attack — collusion between two recipients
diffing their copies — is a known open problem; the doc covers it
honestly in research/ip-theft-guards.md. If you can break the seal,
forge the chain, or lift the marks cheaply, SECURITY.md says what I
care about most.

Ask me anything.
```

## Hostile-question map — answers pre-drafted

**"This is DRM."**
> It's attribution machinery, not prevention machinery. Nothing is
> locked, wrapped, or phoning home — the recipient's files are plain
> files; the mark travels inside them. The honest boundary is in the
> README: we don't claim to prevent copying, we make copies provable.

**"BUSL isn't open source."**
> Correct — it's source-available, and the README says so in the first
> line of the license section. Every release converts to Apache-2.0
> two years after publication. The full grant text is in the LICENSE;
> recipient + eval use is explicitly free.

**"Strip whitespace / run a formatter, marks are gone."**
> Covered in the threat model: marks sit at ~2/3 of candidate lines,
> keyed per-recipient, redundant — and the fallback channel needs no
> mark at all (shingle-similarity against the delivery registry names
> the nearest shipped copy). The honest version: renaming + dead-code
> insertion degrades many schemes including ours; we ship layered
> channels + a similarity oracle precisely because no single mark is
> bulletproof.

**"Two recipients collude and diff — they find the marks."**
> Real attack, documented in research/ip-theft-guards.md — that's the
> traitor-tracing problem. Mitigations: randomized positions +
> redundancy raise the cost, and the similarity channel still names
> the coalition. It's bounded, not solved — we'd rather say that than
> sell you the fantasy.

**"Solo dev, why trust the crypto?"**
> It's boring crypto: Ed25519, X25519, AES-256-GCM, scrypt — Node
> builtins, no dependencies. The repo is source-available; the audit
> toolchain doc lists exactly what ran on it (tsc, property tests,
> Semgrep, gitleaks). External review is on the roadmap; the claim
> today is self-audited, not certified.

**"Who is this for?"**
> The 65%-of-freelancers-had-a-dispute-last-year segment: the purchase
> trigger is the contract itself — you buy a deliverable pack when you
> have something to hand over. Second: shops with subcontractors.
> Third: game-asset sellers who keep asking "how do I prove this
> leaked copy is mine" on forums.

## Timing checklist

- [ ] Repo public + BUSL LICENSE live (done: 5d975a8+)
- [ ] Live-artifact demo page up if possible (link target upgrade)
- [ ] `npm i -g quittary` published (the "try it now" CTA)
- [ ] SECURITY.md, gitleaks-clean, PBT green (done)
- [ ] This file's first comment pasted within 60s of posting
- [ ] Nate available in-thread for 2–4h post-launch — unanswered
      questions kill Show HNs harder than hostile ones
