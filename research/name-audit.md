# Name audit — Iron Giant / Steel Trap / research-backed candidates

Date: 2026-12-22 · Author: Devin research thread · Status: DECIDED — **Muniment** adopted 2026-12-22 (repo-wide rename: `mun-*.mjs`, `mun` binary, `.mnb` bundles, `mun-sink`)

Scope: was "Iron Giant" keepable? Was "Steel Trap" better? What else
survives trademark + namespace screening? "Traveler" (the handoff
object) is settled category vocabulary and is NOT under review.

Method: legal screen (USPTO records), live namespace checks (npm
registry API, GitHub user/org namespace, RDAP domain lookups — all
queried 2026-12-22), semantic-fit scoring against the product's
honest-posture positioning (`ip-theft-guards.md`: we sell
attribution and provenance, never captivity).

---

## The legal problem with "Iron Giant" — it's real

**`IRON GIANT` is a registered and renewed USPTO trademark** (Serial
75465186, Registration 2406757), owned by **Warner Bros. Entertainment**,
filed 1998, renewed through 2030 — and it sits in **Nice Class 9
("Computer & Software Products & Electrical & Scientific Products")**,
the same class software tools file under. The goods description covers
films/media rather than developer tools, so coexistence is *possible* —
but the structural facts are bad:

- **We can never register the mark ourselves** in class 9 — a live,
  renewed WB registration blocks confusingly similar marks. The product
  would build brand equity it cannot own or defend.
- **Warner actively maintains the mark** (renewed 2020; CIPO
  registration live in Canada too, through 2033).
- **SEO is permanently subordinate** to a beloved film — every brand
  search is a fight we lose by default.
- **The codebase is already named after it**: `giant-*.mjs` modules,
  `ig` binary, `ig-sink`, `.igb` bundles, "the giant" in docs. Renaming
  is a real refactor; keeping the name is free *engineering* but
  capped *branding*.

Verdict: workable as a codename, capped as a commercial name. The
recommendation is to rename before public launch — the moment the repo
goes public and licenses are sold, "Iron Giant" starts accruing equity
we can't hold. (Also note: `ig` on npm is taken — an Instagram API
wrapper — so even the binary's package name needs a plan.)

## "Steel Trap" — survives legal, fails semantics

- **Legal/namespaces**: no live conflicting mark found for software;
  `steeltrap` **free on npm**; `steeltrap-dev`/`getsteeltrap` free on
  GitHub; `steeltrap.dev` registered (variants available).
- **The good**: the idiom is *"a mind like a steel trap"* — sharp,
  instant, retentive. "Provable memory" is literally the product's
  audit chain. Attested since the 1800s (Davy Crockett-era praise; Jack
  London, *Martin Eden*, 1908).
- **The bad**: a steel trap is first a **leghold animal trap** — sharp
  teeth, prey "caught and penned." For a product whose entire pitch is
  *"we don't trap your files — the reader is free, nothing is locked"*
  the metaphor actively argues against us. Second-order: "trap" also
  reads as honeypot/entrapment in security contexts.

Verdict: better owned than Iron Giant, wrong metaphor for the honest
posture. Keep as a fallback only.

## Candidate screen — what survives

Pool built from the product's actual semantic fields: attribution
marks on physical goods (assay/mint/counterfeit literature), receipt
and title documents, the manufacturing lineage "traveler" already
comes from. Every real word was checked live:

| Candidate | Meaning / why it fits | npm | GitHub | Domain | Notes |
| --- | --- | --- | --- | --- | --- |
| **muniment** | Archaic-but-real legal term: a document kept **as evidence of rights or title**. A traveler *is* a muniment — proof you hold what you say you hold. | **FREE** | user taken; `muniment-dev`, `getmuniment` free | bare TLDs squatted; **`getmuniment.dev`, `muniment.tools` FREE** (see postscript) | 3 syllables, learnable, ownable search space (zero brand collisions). Root *munire* = fortify. |
| **chopmark** | Bankers'/assayers' stamps hammered onto traded silver coins — each unique to its maker, literally the world's oldest forensic attribution mark on goods in commerce. | taken | org taken; `chopmark-io`, `getchopmark` free | **chopmark.io FREE** | Most evocative candidate; namespace crowded but winnable via `chopmark-io`/`chopmark.co`. |
| **tallystick** | Exchequer tally: contract carved into wood, split lengthwise — each party's half proves the whole; mismatch = fraud detected. 800 years of bipartite tamper-proof receipts. | taken | org taken | tallystick.dev registered | The signed-bundle + registry model, in wood. npm needs scoped/compound name. |
| **assaymark** | The hallmark an assay office stamps after testing metal purity — certified attribution. | **FREE** | **FREE** | unknown (RDAP error) | Meaningful but clunky to say; "assay" alone is npm-taken. |
| **privymark** | A mint's *secret* anti-counterfeit mark — the historical name for exactly what forensic watermarking is. | **FREE** | **FREE** | **privymark.dev FREE** | Technically perfect... but "privy" = outhouse in colloquial English. Liability. |
| **chartulary** | The bound register where institutions kept copies of every title document — mun-sink *is* a chartulary. | **FREE** | org taken | **chartulary.dev FREE** | Deep-cut accurate; hardest to spell/pronounce of the list. |
| **gavelock** | Coined: gavel (governance) + lock (custody). | **FREE** | **FREE** | **gavelock.dev FREE** | Clean-slate trademarkable; generic-crypto vibes, no story. |
| **sealship** | Coined: seal + relationship/workmanship. | **FREE** | — | unknown | Meh. |

**Screened and dead** (npm and/or GitHub taken, or wrong connotation):
hallmark (Markdown linter — genuinely great name, fully colonized),
mintmark, countermark, touchmark, billet, fettle, imprimatur, codicil,
custodian, warden, steward, bursar, docent, exchequer, cartulary,
proctor (surveillance-software connotation — Proctorio/ProctorU —
avoid hard), overseer (connotation), waybill, lading, ingot, traveler
(object name anyway), manifest, sigil.

## Recommendation

1. **Rename.** Iron Giant's ceiling is someone else's trademark; Steel
   Trap's metaphor argues against the free-reader funnel. The codebase
   refactor cost is real but bounded (grep-able `giant-` prefix, `ig`
   binary, `.igb` extension can survive as a neutral artifact name or
   get a successor like `.munb`/`.chop`).
2. **Top pick: `muniment`** — the only candidate that is *semantically
   exact* (a document held as evidence of rights — the product makes
   muniments out of work), npm-free, `.io`-free, org-variants free,
   and totally ownable in search. It pairs with traveler: *the
   traveler is the muniment that moves; the sink is the cartulary that
   keeps it.* Binary: `mun`. Package: `muniment` or `@muniment/cli`.
3. **Runner-up: `chopmark`** — most evocative and brandable
   ("every copy carries a chopmark") but costs an org-variant and the
   `.io`. Binary `chop`. **Dark horse: `tallystick`** for the same
   reason with better legal room.
4. Whatever lands: check USPTO class 9/42 before committing (muniment
   returned no live marks in class-9 software on a quick screen —
   confirm via TESS before filing), and decide *before* the repo goes
   public — the BUSL publication moment is also the trademark
   first-use moment.

## Postscript — domain correction (2026-12-22)

The original sweep reported `muniment.io` as free — that was an
rdap.org aggregator miss (stale 404). A second check against
`www.registry.google/rdap/` reported `.dev` free — that endpoint 404s
on *everything* including registered domains; it is not an RDAP
service. Authoritative verification (`rdap.identitydigital.services`
for .io/.tools/.sh, `pubapi.registry.google` for .dev/.app, DNS NS):

**REGISTERED (all parked, no A records):** `muniment.io`, `.dev`,
`.app`, `.sh`, `.com`, `.net`, `muni.dev`. The .io/.dev/.sh share a
single Cloudflare nameserver pair — one holder is squatting the
namespace; aftermarket purchase only, not an active product (no
conflict of substance).

**FREE (authoritative 404):** `getmuniment.dev`, `usemuniment.dev`,
`getmuniment.io`, **`muniment.tools`**. `muniment.co` shows no NS —
likely free, confirm at checkout.

Recommendation: **`getmuniment.dev`** (verb-prefix is standard for
dev tools — getsentry, getporter, usemotion) or **`muniment.tools`**
(descriptive fit for a toolkit). Buy at standard price; don't pay
squatter aftermarket for the bare word — the brand is the product
name, not the TLD-less domain. Lesson recorded twice over: only the
TLD's *authoritative* RDAP counts, and validate the endpoint against
a known-registered domain before trusting its 404s.

## Sources

- USPTO record: trademarkelite.com/trademark/trademark-detail/75465186/IRON-GIANT + trademarkia.com/iron-giant-75465186 (accessed 2026-12-22)
- CIPO IRON GIANT TMA1000590: ised-isde.canada.ca/cipo/trademark-search/1731450 (accessed 2026-12-22)
- Steel trap idiom/etymology: phrases.org.uk, dictionary.cambridge.org, etymonline (accessed 2026-12-22)
- npm availability: registry.npmjs.org live queries (2026-12-22)
- GitHub namespace: api.github.com/users/* live queries (2026-12-22)
- Domains: rdap.org live queries (2026-12-22)
- Chopmark/tallystick/muniment/cartulary/privy-mark semantics: numismatic and legal-history literature (standard references)
