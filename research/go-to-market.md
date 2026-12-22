# Go-to-market — audiences, channels, the page, and spend→revenue math

Date: 2026-12-22 · Author: Devin research thread · Status: recommendation

Answers the four questions for the chosen route (BUSL now, Solo +
per-deliverable first, assurance spend deferred): **who** we advertise
to, **where**, **what the page looks like**, and the **spend→revenue
breakdown** per option. Builds on `market-positioning.md` (ICP/channel
ranking) — this doc adds the dollar math.

---

## 1. Who we advertise to

Three buyers, three different "why now" triggers — advertise to the
trigger, not the job title:

| Buyer | The trigger moment | Where they actually are | Message |
| --- | --- | --- | --- |
| **Freelance dev / micro-agency** (primary) | Just signed a contract and is about to hand over code/design — or just got burned (65% had a dispute last year) | r/freelance, r/webdev, r/ExperiencedDevs, freelancer Discords, dev.to | "Prove it was yours. Every copy attributable." Per-deliverable pack = the impulse-buy shape: $199 at contract time, not a subscription decision |
| **Shop owner with subcontractors** | A sub just shipped something wrong/leaked; owner can't prove scope or disclosure | r/smallbusiness, agency-owner Slack/Discord, LinkedIn organic | "Every disclosure bounded, every handoff signed." Solo→Company upgrade path |
| **Game-asset sellers** (FiveM/Tebex/WP parallel) | Script leaked to a competitor shop; forum threads literally ask "how do I prove it's mine" | Cfx.re forums, seller Discords, Tebex ecosystem | Attribution, never DRM — pitch must lead with the honest boundary or the scene rejects it |
| **Agent-governance watcher** (credibility layer) | Reads HN, follows the agent-tooling space | HN, r/LocalLLaMA, r/AI_Agents, X | "Agents are workers. Govern them like workers." Builds the category, not near-term revenue |

## 2. Where to advertise — with real costs

**$0 channels (the actual engine — spend 80% of effort here):**

- **The reader funnel itself.** Every delivered traveler makes a stranger
  run `mun-verify`. Every delivery is a demo with zero CAC. The recipient
  UX *is* the top of funnel — polish it like a landing page.
- **Repo + README** — for the BUSL-public source model, Show HN's rule is
  "the README is the landing page." Runnable in minutes = the whole test.
- **Comparison SEO** — "DocSend for code," "source code escrow
  alternative," "prove client received my code," "freelancer code theft
  evidence." High intent, near-zero competition, compounds for years.
- **dev.to/Hashnode task tutorials** — "how to prove a client leaked
  your code." Canonical-tagged back to the site.
- **Community membership** — member-first, answer-first, self-promote
  rarely. Bans are permanent; patience is the price.
- **Directories** — BetaList, DevHunt, Fair Source listing (the BUSL
  publication doubles as the listing asset).
- **Show HN** — one shot, free. Honest-posture framing ("attribution,
  not prevention") is the angle that survives HN; anything DRM-adjacent
  gets torched.

**Paid channels (sourced rates):**

| Channel | Real cost | Expected return | Verdict |
| --- | --- | --- | --- |
| **Reddit ads, subreddit-targeted** | CPC **$0.60–1.80** in dev subs (r/webdev, r/selfhosted, r/devops; CPM $3–7); click→signup 4–9% free tools, 1–2.5% paid trials; **paid-customer CPA $180–450** | ~250–800 clicks/mo per $500; 2–8 paying leads | **Best paid channel by far** — dev CPCs are ½ of LinkedIn, ⅓ of X, fraction of Google infra keywords. Write promoted posts as founder-voice posts, comments on |
| **Niche newsletters** | Small lists (5–10k subs): **$200–500**/issue; mid (30–40k): **$600–2,500**; JavaScript Weekly primary: $3,680 | Rule from the channel research: buy ONE primary slot, link to a tutorial not the homepage, judge on activated users | Worth 1–2 tests/quarter once a convert-worthy tutorial exists |
| **Big newsletters** (TLDR, Console.dev, Bytes, Pointer) | Quote-only; the published benchmark for top slots is **$1,100–3,700**/issue | Scale play for later | Defer — same math as assurance spend: enterprise reach, not freelancer density |
| **Google Ads** | Dev-tool keywords run **$25–40 CPC**; you'd be bidding against Datadog-class budgets | Poor at <$5k/mo budgets | **Skip** — structurally wrong for indie dev tools |
| **X / LinkedIn ads** | CPC ~2× Reddit | Weak CTR for dev tools | Skip paid; founder organic posts instead |
| **Product Hunt** | Free (+ prep) | Spike + badge; needs polished demo | Worth it once — at launch, not before |

## 3. What the webpage looks like

One page, six sections, built for the honest posture. The Vale banned-
words list from `audit-toolchain.md` enforces itself here: **no
"prevents," "protects," "theft-proof," "secure your code"** — ever.

```
HERO        "Every copy attributable. Every leak provable."
            Muniment ships your work as a signed, sealed traveler —
            forensically marked to its recipient, verifiable by them,
            free for them to open.
            [Try the reader — free forever] [See a traveler]

THE DEMO    A live artifact, not screenshots: download a real .mnb,
            run `mun verify`, watch it say INTACT. 60 seconds,
            zero signup. (The page's job is getting them to run
            the reader once.)

THREE PILLARS
            Attribution — invisible per-recipient marks survive in
              shipped files; `mun verify-suspect` names the source.
            Bounded disclosure — caps + checkout union tracking;
              piecemeal reconstruction is refused.
            Provenance — hash-chained, signed, sink-anchored record
              of what shipped, to whom, when. Dispute-grade.

THE HONEST LINE (its own band, styled as a feature)
            "We can't stop a phone camera. Anyone who says they can
            is lying to you. What we do is make every copy attributable
            and every leak provable — which is what makes leaks worth
            prosecuting and disputes worth winning."

PRICING     Trial by invite · Deliverable packs from $149–299 ·
            Solo from $39/mo · Company / contract on request.
            "Recipients never pay."

TRUST       Self-audited (property-tested, tsc, Semgrep) · BUSL-1.1
            source available · independent review in progress ·
            zero dependencies · Node 22+.
```

Design rule: the page sells **the reader download**, not the purchase.
The purchase is triggered by a contract, not an ad — so the site's job
is "be installed and trusted when the contract moment arrives."

## 4. Spend → revenue breakdown by option

Benchmarks used (sources below): dev-tool visitor→signup median ~10%;
free→paid within 6 months median 5% for dev tools, ~12% trial→paid for
self-serve devtools; Reddit paid-customer CPA $180–450; blended free-
signup CPA $20–60. Pricing: Solo $39/mo, Deliverable pack $199,
Company $250/mo.

| Option | Spend/mo | What it buys | Modeled outcome (6-mo ramp) | Spend:revenue |
| --- | --- | --- | --- | --- |
| **A — organic only** | **$0** | Reader funnel, Show HN once, 4–6 SEO/tutorial posts, directory listings, community presence | 0–3 pack sales/mo + 1–4 Solo subs/mo by month 3–4 → **~$200–600/mo MRR-ish + pack one-times** | 0% — all labor. Slowest but fully honest; correct default until funnel data exists |
| **B — organic + test spend** | **$300–800** | ~$400 Reddit promoted posts (2 audiences) + one niche newsletter slot/quarter ($300–600) | Reddit: ~300–600 clicks → 10–25 reader installs or trials → 1–3 paying customers/mo at $180–450 CPA → **$400–1,200/mo new revenue** steady-state, compounding with organic | **~60–150% of new MRR at first → target <40%**; packs ($199, no trial needed) pay back in ~1 click-to-sale at ~$50 CPA ≈ 4× return |
| **C — paid push** | **$2,000–3,500** | $1.5k Reddit + one mid newsletter/quarter ($1.3–3.7k) + directories | 5–12 customers/mo at worse marginal CPA (audience exhaustion) → **$1,500–4,000/mo** | **>100% early — only justified after conversion data proves CPA < LTV/2** |

**The honest math:**
- A pack sale ($199, one-time) at ~$50–90 CPA is profitable on the
  first transaction. **Packs are the paid-ads product** — sell the
  moment, not the subscription.
- A Solo subscriber at $180–450 CPA vs ~$250–470 LTV (6–12 mo at $39)
  is breakeven-to-2.6× — fine, but only if retention holds, so Solo ads
  should wait for 60–90 days of churn data.
- **CAC asymmetry is the whole argument for the funnel:** a recipient
  who verifies a traveler has the highest possible intent signal and
  costs $0. Paid ads exist to *seed* deliveries; the funnel multiplies
  them.

**Recommended spend policy:** Option A for the first 60–90 days (collect
funnel baselines: reader installs → trials → conversions), then Option B
with a hard cap of **≤40% of trailing 90-day revenue**. Option C is
unjustifiable until a newsletter/Reddit CPA is measured against a real
LTV.

## Sources

- Reddit benchmarks: adplus.com/tools/ad-budget-calculator/reddit-for-developers (CPC $0.60–1.80, CPA $180–450); topb2d.com dev-ads guide + Render experiment; successfulsoftware.net $851 real campaign ($3.55/install) (accessed 2026-12-22)
- Newsletter rates: studio1hq.com/blog/developer-newsletter-sponsorships ($200–2,500/issue survey), brandmyolto.nanocorp.app rate-card table, tldr.tech/advertise, console.dev/advertise (accessed 2026-12-22)
- Conversion: OpenView/Boldstart dev-tool medians (10% visit→signup, 5% free→paid), saasly.app devtools trial→paid 12% median, unbounce SaaS landing 3.8% median, firstpagesage trial benchmarks (accessed 2026-12-22)
- Freelancer pain stats: see `market-positioning.md` sources
