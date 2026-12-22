# Planner-agent LLM backend — honest minimums for intake analysis

Date: 2026-12-22 · Author: Devin research thread · Status: research + recommendation

Purpose: the design doc and open-work list propose a native Iron Giant
planner agent (a `kind: 'model'` user that analyzes intake and submits
scope-change requests). The repo's zero-dep + offline charter raises a
concrete question: **what backend can drive the analysis, and what's the
smallest honest version of it?**

Cross-references: `docs/design-access-and-run-policy.md` (model users,
scope-change requests, run policy), `research/audit-toolchain.md` (§1a —
the parser/test discipline the planner's output lands under).

---

## 1. The zero-dep constraint is narrower than it looks

"Zero npm dependencies" rules out bundling an inference engine — it does
not rule out **HTTP to a user-provided endpoint**. The local-LLM
ecosystem standardized on the OpenAI-compatible `/v1/chat/completions`
shape:

- **Ollama** — `http://localhost:11434`, one-command model pull +
  serve; the default for developers.
- **llama.cpp** — `http://localhost:8080/v1`, single binary, GGUF
  models, CPU/GPU.
- **vLLM** — `http://localhost:8000/v1`, GPU servers.

Tools in the wild already treat "any OpenAI-compatible endpoint" as the
pluggable backend: the `lgtmaybe` review CLI accepts
`--provider ollama|openai-compatible` with those default URLs and needs
no API key locally; Code Insights does the same for session analysis
(sources below). Node's built-in `fetch` covers the whole client side —
**the planner's LLM call costs zero dependencies by design.**

The offline story is identical: a customer running air-gapped runs
Ollama/llama.cpp on their own hardware. The model file is the only
download, and it happens on *their* side of the gate.

## 2. What the planner actually needs the model to do

Decompose the planner's job into the smallest LLM call:

> Input: structured intake facts (file shapes, manifests, dir tree
> summary, LOC, test presence, declared scope, open questions).
> Output: draft deliverable breakdown + questions + rough effort bands.

That's **extraction + judgment over structured input** — not code
generation, not long-horizon reasoning. The prompt budget is a few KB of
JSON in, a few KB of JSON out. This matters: it sets the model floor
much lower than "agentic coding."

Prior art for the pipeline shape:

- **yeaboi** planning mode: intake → ProjectAnalyzer → FeatureGenerator
  → StoryWriter → TaskDecomposer → SprintPlanner, **with a human
  checkpoint after every stage** (accept/edit/reject). Deterministic
  quality-rating on the intake itself ("answered/extracted/defaulted/
  skipped"). Docs: yeaboi.ai/docs/modes/planning.html.
- **AutoScrum** (arXiv:2306.03197): requirements gathering → story
  mapping → feature identification → task decomposition, all as
  "language programs" — plus the honest academic framing of LLM
  planning.
- **pre-sales-analyzer** (github.com/theofloris/pre-sales-analyzer):
  the closest analog — a *local* LLM converting an unstructured customer
  request into a validated structured analysis (project type, reqs,
  missing info, clarifying questions, complexity, effort, confidence).
- **Systematic mapping study** (MDPI Applied Sciences 15(24):13099, 30
  primary studies): LLMs are genuinely useful for *early-stage*
  estimation support — interpretation and extraction — while precise
  effort numbers remain unreliable. Set the bar at "structured draft +
  questions," never "the estimate."

The Iron Giant native shape: the planner is a `kind: 'model'` user; its
output lands as **scope-change requests** (governed, four-eyes
approval — already built). The LLM never touches the enforcement layer;
it proposes, the tree disposes.

## 3. Model sizing — the honest floor

Community + vendor sizing data for code-adjacent structured tasks:

| Class | Representative | Hardware ask | Honest capability |
| --- | --- | --- | --- |
| ~1.5–4B | Qwen2.5-Coder-1.5B, Qwen3.5-4B | CPU, a few GB | Too small to drive tools reliably; one benchmark: 61% recall flat, 88% with recursive-review compensation — usable only with heavy scaffolding |
| 7–9B | Qwen2.5-Coder-7B, Llama-3-8B, Mistral-7B, Gemma-4-12B | ~5 GB weights, 8 GB RAM/VRAM | The real floor: does structured analysis adequately; **misses more and invents more** than mid-size; slow on CPU-only laptops (measured: 67s load + 165s for a small review on an Intel MBP) |
| 12–14B | Qwen2.5-Coder-14B, Qwen3-14B, Gemma-4-12B | ~8–10 GB VRAM | Sweet spot for dev machines; "reliable structured JSON" reported at this size |
| 27–32B | Qwen3.6-27B, Qwen2.5-Coder-32B | 16–24 GB VRAM | Near-frontier on code benchmarks (SWE-bench ~77% claimed for Qwen3.6-27B); workstation class |
| API tier | frontier models | none | Best quality; violates offline posture; keep as optional endpoint, not default |

Sources: lgtmaybe run-locally guide, code-insights local-LLM guide,
Vigil/PuzariCloud Ollama review testing notes (all accessed 2026-12-22).

**Design rule the sizing data forces:** the planner must degrade
gracefully — a 7B model gives a *draft to correct*, a 27B gives a *draft
to approve*. The interface can't assume quality; the four-eyes
scope-change gate is exactly the corrective surface, so the architecture
already absorbs this.

## 4. Structured output — a real footgun with a known fix

New 2025–26 measurement literature warns against naive schema forcing on
small models:

- **"The Constraint Tax"** (arXiv:2605.26128): on sub-3B models, hard
  answer-only schema decoding pushed schema validity 61.5%→100% but
  **cut answer accuracy 19.7%→11.0%** and ballooned wrong-valid-schema
  outputs to 88.9%. The wrapper changes the answer. Their practical
  pattern: **"reason free, constrain late."**
- Clinical proxy study (PMC13410419, 7–8B models): schema enforcement
  gave 100% first-pass valid JSON — but free-prompted output validity
  varied 74–98% by model, and validity ≠ correctness.
- Correctness+format jointly is worse than either alone at small size
  (arXiv:2605.02363): naive prompting hit up to 85% task accuracy but
  0% output accuracy; prompt iteration recovered most of it.

**Applied to the planner:** don't pass a JSON schema into constrained
decoding on a 7B local model and trust the shape. Instead: prompt for
the fields, **validate the output against the existing
`validateScopeManifest`/`validateDeliverables` machinery** (which is
already strict, already zero-dep, already fails closed), and on failure
either retry-with-errors-attached or park as an indeterminate scope
request. The manifest validators are the schema enforcement — reuse
them; don't rent the model's.

## 5. Privacy/data-flow posture

Keeping the analysis honest with the product's own rules:

- The planner is **in-org** — its LLM call happens inside the customer's
  environment. Local model → nothing leaves; the intake facts are
  *metadata* (file shapes, not file contents), which is data
  minimization consistent with the GDPR posture in
  `compliance-checklist.md` — an API-backed planner should ship facts,
  not source, and be labeled a subprocessor.
- For zero-LLM customers entirely, the deterministic path (below) is not
  a demo — it's the default.

## 6. Recommendation

1. **Ship the deterministic analyzer first** (the "planner v0"): file-
   shape heuristics → draft `deliverables[]` + `questions[]`, emitted as
   scope-change requests. Zero deps, offline, reviewable — and it
   exercises the whole governed path (model user → submit →
   master/owner approve) before any LLM is involved.
2. **Define the backend interface once:** `analyze(intakeFacts) →
   {deliverables, questions, effort_bands, confidence}`. Behind it,
   accept `--planner-backend deterministic|http://localhost:11434|…`
   (OpenAI-compatible). Local default; API as opt-in.
3. **Output = proposal, never mutation** — every planner output enters
   as a scope-change request or comment-queue item; the signed manifest
   only changes through the existing governed amendment path. A
   hallucinating model becomes a noisy requester, not a poisoned
   perimeter.
4. **Validate, don't constrain**: prompt free, validate with the
   existing manifest validators, retry-then-park (`indeterminate` —
   matching the owner decision on missing recommendations).
5. **Surface the honest floor in docs/UX**: planner output carries the
   backend used + model id; a 7B draft is labeled as draft-quality.
   This is the same credibility posture as `performance-view` honest
   caveats.
6. **Marketing line that writes itself**: "the agent that proposes is a
   model user like any other — it goes through your approval queue."
   Iron Giant dogfoods its own governance; that *is* the demo.

---

## Sources

- Local runtime patterns (Ollama/llama.cpp/vLLM, OpenAI-compatible):
  https://lgtmaybe.coles.codes/how-to/run-locally/ (accessed 2026-12-22)
- Local model sizing + structured-output quality tables:
  https://code-insights.app/docs/guides/local-llm-setup (accessed 2026-12-22)
- Honest small-model limits (speed, miss/invent rates):
  https://puzaricloud.in/blog/ai-code-review-vscode-ollama-local-model (accessed 2026-12-22)
- GGUF local sidecar + tiny-model tool limits:
  https://docs.codeotter.io/docs/local-gguf-sidecar (accessed 2026-12-22)
- Constraint tax on structured output: https://arxiv.org/html/2605.26128 (accessed 2026-12-22)
- 7–8B schema-enforcement proxy study: https://pmc.ncbi.nlm.nih.gov/articles/PMC13410419/ (accessed 2026-12-22)
- Structured-output reliability at small scale: https://arxiv.org/html/2605.02363v1 (accessed 2026-12-22)
- Schema-adherence RL (noise/no-output rates): https://arxiv.org/abs/2502.14905 (accessed 2026-12-22)
- yeaboi planning pipeline (HITL stage gates): https://yeaboi.ai/docs/modes/planning.html (accessed 2026-12-22)
- AutoScrum LLM planning: https://arxiv.org/pdf/2306.03197 (accessed 2026-12-22)
- pre-sales-analyzer (local LLM structured intake): https://github.com/theofloris/pre-sales-analyzer (accessed 2026-12-22)
- LLM early-stage estimation mapping study: https://www.mdpi.com/2076-3417/15/24/13099 (accessed 2026-12-22)
- Local-model tier discussion: https://kube-dojo.github.io/ai-ml-engineering/ai-native-development/module-1.2-local-models-for-ai-coding/ (accessed 2026-12-22)
