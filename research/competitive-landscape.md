# Muniment - Competitive Landscape Dossier

Date: 2026-12-21. Author: Devin (research sweep, public sources only).
Purpose: ground truth for "is this a legitimate product with a real need"
and where Muniment must differentiate. Re-verify before any launch
decision - this space moves monthly.

## What Muniment actually is, in market terms

Not a memory tool, not an agent framework, not an observability platform.
The closest honest category: **a local-first agent operations control
plane with portable project context**. It combines, in one product:

1. Durable structured project/task state (not chat memory)
2. Project perimeters and isolation (which dirs/tools/models are in scope)
3. Multi-agent coordination with bounded task lifecycle and review gates
4. Portable, verifiable context bundles (move work across machines/agents)
5. Secrets kept outside bundles (locker interface)
6. Human-visible status without exposing private content

No surveyed product does all six. Several do two or three well.

## Competitor survey by category

### A. Task/session continuity for coding agents (closest competitors)

| Product | What it does | Gaps vs Muniment |
|---|---|---|
| **agentpack** (ihorponom) | Repo-native task state in `.agentpack/`; MCP tools record goal, decisions, dead ends, checkpoints; AGENTS.md/CLAUDE.md integration | Single-repo task scope only. No project perimeter, no isolation enforcement, no secrets model, no multi-agent coordinator, no dashboard, no signed bundles |
| **ctx** (RiddhiKatarki) | Exports git metadata + modified files + prompt history + AI summary into a `.ctx` zip bundle; import elsewhere | Snapshot mover, not a control plane. No task lifecycle, no security perimeter, no watcher, no status visibility |
| **cct** (ahmojo/codex-claude-transfer) | Moves local Codex/Claude session files between machines; cross-agent translation | Depends on vendor-internal session formats (fragile by design, self-admitted). No task model, no governance, no privacy perimeter |
| **OpenSelf** (Open-Self) | "Personal Context OS": typed memories with source/time/scope/confidence/sensitivity/trust; context compiler; Ed25519-signed exports; secret-scan + redact on export; trust clamping on import; authenticated dashboard | The single closest product on security+portability. But it is a *personal memory* system, not a *work coordination* system: no bounded task lifecycle, no handoff events, no worker supervision, no project isolation enforcement, no review/gate loop |
| **MacPaw portable-memory** | Open `.mem` bundle standard: JSONL + manifest + checksums; vendor-neutral memory portability proposal | A standard, not a product: no task state, no coordination, no perimeter. Potential interop target rather than competitor |
| **Decispher Chat Clipboard** | `copy_chat` MCP tool serializing mid-task state | Copy mechanism only; no persistence model, no coordination |
| **beads** (~26.8k stars) | Dolt-backed dependency graph of issues; `bd ready`, claims, audit trail; CLI+MCP | Strong execution-state substrate, but no project perimeter, no context bundles, no secrets model, no human status view, assumes dev workflow |
| **backlog.md** (~6.6k stars) | Markdown task board in-repo; three human review checkpoints | Task specs only; no runtime state, no handoffs, no isolation, no portability |
| **Task Master, Shrimp, OpenSpec, spec-kit (~132k stars), agent-os, BMAD, vibe-kanban** | Spec/plan/task decomposition frameworks and kanban UIs for agent runs | Planning artifacts and kanban, not operational control planes. None enforce perimeters, sign bundles, or supervise workers |

### B. Agent memory layers

| Product | Model | Gap |
|---|---|---|
| Mem0 | Extraction-based fact store beside your agent | Recalls observations, not operational task state; no notion of binding decisions or perimeters |
| Zep/Graphiti | Temporal knowledge graph, validity windows | Best-in-class "what was true when," but still a context service, not coordination or isolation |
| Letta (ex-MemGPT) | Agent runtime with self-managed memory blocks | The memory lives inside one agent runtime; not a neutral plane for many agents/projects |
| MCP memory servers (official KG server, memento-mcp, mcp-memory-graph, MEMAXX, graph_mem, basic-memory) | File/SQLite/vector stores exposed over MCP | Persistence plumbing; none coordinate tasks, enforce perimeters, or produce portable governed bundles |

### C. Enterprise agent control planes / governance

| Product | Angle | Gap vs our buyers |
|---|---|---|
| Microsoft Foundry Control Plane | Guardrails, observability, governance in Azure/Foudry estate | Cloud-coupled to Microsoft stack; not local-first; no portable bundles; not for solo users |
| MuleSoft Agent Fabric, Boomi Agent Control Tower, Covasant | Fleet discovery, registry, policy, audit | Assume enterprise SaaS estate; heavyweight sales cycles; no local single-user story; no context portability |
| Rubrik Agent Cloud, Zenity, Opal Zero, Cequence, Broadcom AgentMinder, ManageEngine SecureAI | Runtime security: agent identity, JIT scoped tokens, behavioral containment, immutable audit, undo | Genuinely strong on the security axis, but they *govern* agents - they don't *carry work* between them. No project context portability, no local-first single user, large-contract pricing |

### D. Protocols (plumbing, not products)

MCP (tool access), A2A v1.0 (agent handoff/discovery), ACP, ANP.
Documented gaps in the wild: ambiguous Message/Artifact semantics,
JSON-RPC vs enterprise routing, incomplete session management for
long-running async work, no portable identity, no compliance metadata.
These are layers Muniment can *use*; they do not replace it.

### E. The free incumbent: files + discipline

CLAUDE.md/AGENTS.md rules files, handoff summary rituals, `claude
--resume`, session-end hooks. Zero cost, no install - the real competitor
for casual users. Its failure modes (forgot the handoff, stale rules,
no verification, no perimeter, wrong-project drift) are exactly what
Muniment exists to remove.

## Where everyone is weak - the gap Muniment targets

1. **No product joins coordination + perimeter + portability.**
   Memory tools store facts; task tools track tickets; governance
   platforms police agents; transfer tools copy sessions. Nobody sells
   "the work itself is a signed, perimeted, portable object."
2. **Isolation/perimeter is unenforced below the enterprise tier.**
   Solo and small-team users get zero wrong-project protection.
3. **Portability is fragile or unsupervised.** cct relies on vendor
   internals; ctx is a snapshot; neither carries verified task state,
   perimeters, or provenance.
4. **Trust is not portable.** Only OpenSelf and portable-memory touch
   signing/trust-clamping; neither coordinates work.
5. **Local-first + enterprise-grade security is an empty quadrant.**
   Everything with real governance assumes a cloud estate; everything
   local has hobby-grade security.
6. **Status visibility is an afterthought.** Few tools let a human see
   "what is my agent doing and what is it allowed to do" without
   reading logs.

## Differentiation strategy

Position: **"Version control for agent work"** - the unit of product is
the *project bundle*: verified identity + task state + perimeter +
provenance + audit, portable across machines and agents.

1. **Perimeter-first design.** Signed scope manifests, capability
   declarations, identity guard that fails closed (our wrong-project
   catch already proved why this matters). Enterprise tools sell this;
   nobody gives it to a solo user.
2. **Verifiable portability.** Signed, checksummed bundles with
   provenance and trust clamping on import - the OpenSelf/MacPaw
   direction, applied to *work state* not just memory.
3. **Vendor-neutral multi-agent plane.** Coordinate Devin today,
   Claude/Codex/Gemini tomorrow via MCP and file contracts; no agent
   lock-in is itself a differentiator.
4. **Fail-closed privacy.** Fixed-label status, no freeform echo,
   secrets outside bundles by construction - marketable to
   security-conscious users AND enterprises.
5. **One dashboard for the whole estate.** Projects, tasks, blockers,
   decisions needed, watcher health - the control tower experience at
   personal scale and cost.
6. **Local-first, no telemetry, works air-gapped** - the hedge-fund /
   sensitive-IP angle: you can audit and run it entirely on your own
   metal.
7. **Context launchers (added 2026-12-21).** Threads are *launched into*
   project context via manifests/packs, continued via delta resume packs,
   and foreign context is quarantined as SUSPECT rather than integrated.
   No competitor treats thread birth/legitimacy as a control surface.
   Spec: `docs/context-launchers.md`.

## Segment map

| Segment | Need | Fit | Entry strategy |
|---|---|---|---|
| Solo power user / multi-agent hobbyist | Context loss across tools/machines; project sprawl | Strong - this is Nate | Free/OSS core, local dashboard |
| Indie/small dev teams | Handoffs between people+agents, review gates | Strong | Paid per-seat or per-project |
| Security-sensitive SMB (legal, medical, defense-adjacent) | Perimeters, audit, data integrity, no cloud | Differentiated - almost nobody serves this locally | Paid + support |
| Enterprise agent governance | Fleet control, compliance | Weak today - entrenched vendors (Rubrik, Zenity, MS) | Enter later via MCP gateway/audit export interop, or as edge/local complement |
| Asset-control buyers (funds, IP holders) | Sovereign, auditable, air-gappable control of agent work | Uniquely served if G5/G6 land | High-touch, premium |

## Honest risks

- **Crowded and accelerating.** Big vendors ship monthly; memory and
  kanban tools will bolt on coordination. A features-only moat erodes.
- **Standards gravity.** AGENTS.md, A2A, portable-memory may commoditize
  the bundle format. Mitigation: interop, don't fight them; moat is
  the security model + workflow evidence + UX.
- **Trust burden.** Selling "secure" means surviving scrutiny; the
  audit trail, signing, and fail-closed design must be real and
  demonstrated, not claimed.
- **Distribution.** Local-first desktop-class tools are hard to market;
  OSS core + paid pro/team tier is the proven path here.
- **Scope.** The charter now spans coordinator + security + portability
  + UI + packaging. Each gate must stay verifiably done before the
  next, or quality collapses - exactly the failure the product exists
  to prevent in agents.

## Verdict

Legitimate product with a real need: **yes**, conditional. The need
(context loss, perimeters, portability, agent oversight) is validated by
dozens of funded competitors and open standards efforts. But nobody owns
the intersection Muniment targets; the winning move is the combination
plus a security posture solo users can't get elsewhere. The risk is not
"no market" - it is execution speed and keeping the combined surface
coherent.

## Related research (added 2026-12-22)

- `research/distribution-landscape.md` — how comparable CLIs actually
  ship (npm/SEA/binaries/installers/updaters; Vercel, Supabase, Stripe,
  Turso, 1Password dissected) and the signing/reputation gate on
  binaries.
- `research/licensing-pricing-landscape.md` — license-key/LaaS and
  supply-chain provenance vendors (Keygen, Devolens, LicenseSpring,
  Cryptlex, Sigstore/SLSA, JFrog/Sonatype) with pricing tables; Lemon
  Squeezy shutdown flag; eval/membership/deliverable pricing-band
  recommendation.
- `research/compliance-checklist.md` — jurisdiction-by-jurisdiction
  obligations (accessibility, GDPR/CCPA, EAR export control,
  auto-renewal/consumer law) for a US solo operator selling a crypto-
  bearing downloadable + subscription service globally.
- `research/community-signals.md` — demand-side sweep (Reddit, GitHub,
  HN, Indie Hackers, DEV.to, Cfx, WP ecosystem, MCP marketplaces,
  compliance circles): confirmed pain signals, community map, eight
  adjacent niches with fit ratings, six unfilled gaps, watch-list adds.
- `research/audit-toolchain.md` — free/open-source tooling inventory
  (SAST, secrets, deps, PBT, mutation, a11y, E2E, prose/license
  compliance) mapped to each audit dimension for the CLI and the site,
  with a ranked minimum stack and the manual layer no tool covers.
- `research/ip-theft-guards.md` — gated-file protection landscape
  (DocSend/Digify/HelpRange/DLP), forensic watermarking techniques for
  code+text, collusion resistance, and what watermark evidence buys in
  court (screener prosecutions, Compulife, DMCA §1202).
- `research/planner-llm-backend.md` — honest backend minimums for the
  native planner agent: OpenAI-compatible localhost endpoints as the
  zero-dep interface, model-size floor, structured-output pitfalls, and
  the deterministic-first design.
- `research/pricing-reanchor.md` — does forensic attribution move the
  price to "assurance" territory? Four price regimes mapped (dev seats,
  licensed protection toolkits, watermarking vendors, forensics/GRC/
  insider-risk), what drives the 10-50x assurance premium, revised
  bands for the base+seats+projects model.
- `research/external-audit-options.md` — accredited auditor and
  certification landscape (Cure53/ToB-class boutiques, SOC 2/ISO 27001
  bodies, pentest cost bands) plus the free paths that unlock only
  with a public repo (OSTIF, Alpha-Omega, HackerOne CE, university
  capstones) — sequenced from $0 self-audit to enterprise attestations.
- `research/busl-grant.md` — source-available license design for the
  public repo: actual BUSL Additional Use Grant texts (MariaDB,
  HashiCorp, Sentry, CockroachDB), FCL/ELv2/FSL alternatives, the
  recipient-carve-out and split-license (TimescaleDB) patterns for the
  verify/receive funnel, CLA guidance, change-date/license picks,
  enforcement precedent (OpenTofu C&D) — plus ready-to-paste grant
  wording.
- `research/name-audit.md` — trademark + namespace audit: Muniment
  is a live Warner Bros USPTO mark in class 9 (unownable ceiling);
  Steel Trap survives legal but the metaphor argues against the
  free-reader posture; screened candidate table (muniment, chopmark,
  tallystick, assaymark, privymark, chartulary, gavelock) with live
  npm/GitHub/domain availability.
- `research/market-positioning.md` — market map (freelance disputes,
  source-code escrow adjacency, agent-governance growth), ranked
  differentiators, ICP table, channel-ranked marketing plan, and the
  launch sequence tied to the license/name decisions.
- `research/go-to-market.md` — buyers-by-trigger table, paid-channel
  economics (Reddit $0.60–1.80 CPC / $180–450 CPA vs newsletters
  $200–3,700/issue vs Google $25–40 CPC), the one-page site structure
  for the honest posture, and spend→revenue scenarios ($0 organic vs
  $300–800 vs $2–3.5k/mo).
- `research/show-hn-draft.md` — launch copy: title options ≤80 chars,
  first-comment draft, and the pre-answered hostile-question map
  (DRM/BUSL/mark-strip/collusion/solo-vendor attacks), launch-timing
  checklist.

## Sources (key)

- newruntime.com, dawnloop.ai, orisiegal.com - Mem0/Zep/Letta comparisons
- github.com/MrLesk/backlog.md, steveyegge/beads, github/spec-kit,
  darce/workbay COMPARISON.md - task substrate survey
- github.com/ihorponom/agentpack, RiddhiKatarki/ctx,
  ahmojo/codex-claude-transfer, Open-Self/Open-Self,
  MacPaw/portable-memory - closest competitors, reviewed directly
- Forrester blog (agent control plane evaluation), Microsoft Foundry,
  MuleSoft Agent Fabric, Rubrik Agent Cloud, Zenity, Broadcom
  AgentMinder, Cequence, Opal, ManageEngine - enterprise plane survey
- a2a-protocol.org spec + havlena.com field report + OSSA interoperability
  survey - protocol gaps
