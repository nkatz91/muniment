// qtr-assignment.mjs - read-only Power Tools matching. Given one deliverable's
// declared complexity/skills and owner-supplied agent/engine metadata, produce
// an advisory recommendation. This module does not assign work, launch a
// worker, spend money, or infer performance from hype.

import { SLUG_PATTERN } from './qtr-identity.mjs';
import { CAPABILITIES } from './qtr-locker.mjs';
import { validateDeliverable, COMPLEXITY_LEVELS } from './qtr-scope.mjs';
import { scanForSecrets } from './qtr-bundle.mjs';

export const COST_TIERS = ['low', 'medium', 'high', 'unknown'];
export const AVAILABILITY = ['available', 'unavailable', 'unknown'];

const COST_RANK = { low: 1, medium: 2, high: 3, unknown: 4 };
const COMPLEXITY_RANK = Object.fromEntries(COMPLEXITY_LEVELS.map((x, i) => [x, i + 1]));
const SECRET_FIELDS = new Set(['secret', 'password', 'token', 'key', 'value', 'credential', 'credentials']);

function fail(message) {
  throw new Error(`qtr-assignment: ${message}`);
}

function slugList(value, what, max = 24) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) fail(`${what} must be a list of at most ${max} slugs`);
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string' || !SLUG_PATTERN.test(item)) fail(`invalid skill '${item}' in ${what}`);
    if (out.includes(item)) fail(`duplicate skill '${item}' in ${what}`);
    out.push(item);
  }
  return out;
}

function capabilityList(value, what) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > CAPABILITIES.length) fail(`${what} must be a capability list`);
  const out = [];
  for (const item of value) {
    if (!CAPABILITIES.includes(item)) fail(`unknown capability '${item}' in ${what}`);
    if (out.includes(item)) fail(`duplicate capability '${item}' in ${what}`);
    out.push(item);
  }
  return out;
}

function checkSecretFields(entry, id) {
  for (const key of Object.keys(entry)) {
    if (SECRET_FIELDS.has(key) || /secret|password|token|credential|api[_-]?key|private[_-]?key/i.test(key))
      fail(`${id} declares forbidden field '${key}'`);
  }
}

function validateWorker(entry, idField, what) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail(`${what} entries must be objects`);
  const id = entry[idField];
  if (typeof id !== 'string' || !SLUG_PATTERN.test(id)) fail(`${what} has an invalid ${idField}`);
  checkSecretFields(entry, id);
  if (!COMPLEXITY_LEVELS.includes(entry.max_complexity)) fail(`${id} needs max_complexity low, medium or high`);
  if (entry.cost_tier !== undefined && !COST_TIERS.includes(entry.cost_tier)) fail(`${id} has bad cost_tier '${entry.cost_tier}'`);
  if (entry.availability !== undefined && !AVAILABILITY.includes(entry.availability)) fail(`${id} has bad availability '${entry.availability}'`);
  if (entry.note !== undefined && (typeof entry.note !== 'string' || entry.note.length > 160)) fail(`${id} note must be at most 160 characters`);
  if (typeof entry.note === 'string' && scanForSecrets(entry.note).length) fail(`${id} note looks like it contains a secret`);
  return {
    ...entry,
    skills: slugList(entry.skills, `${id}.skills`),
    cost_tier: entry.cost_tier || 'unknown',
    availability: entry.availability || 'unknown',
  };
}

// Validates non-secret resource metadata. Metadata is owner-declared evidence,
// not measured performance; recommendations say so explicitly.
export function validatePowerToolsInventory(inventory) {
  if (!inventory || typeof inventory !== 'object' || Array.isArray(inventory)) fail('inventory must be an object');
  if (inventory.schema !== 'power-tools/1') fail(`bad inventory schema '${inventory.schema}'`);
  if (!Array.isArray(inventory.agents) || !Array.isArray(inventory.engines)) fail('inventory needs agents and engines arrays');
  if (inventory.agents.length > 64 || inventory.engines.length > 64) fail('inventory is limited to 64 agents and 64 engines');
  if (!inventory.agents.length) fail('inventory needs at least one agent');
  if (!inventory.engines.length) fail('inventory needs at least one engine');

  const agents = inventory.agents.map((entry) => {
    const clean = validateWorker(entry, 'agent_id', 'agent');
    return {
      ...clean,
      capabilities: capabilityList(entry.capabilities, `${clean.agent_id}.capabilities`),
      compatible_engines: slugList(entry.compatible_engines, `${clean.agent_id}.compatible_engines`),
      tools: slugList(entry.tools, `${clean.agent_id}.tools`),
    };
  });
  const engines = inventory.engines.map((entry) => validateWorker(entry, 'engine_id', 'engine'));
  for (const [what, rows, idField] of [['agent', agents, 'agent_id'], ['engine', engines, 'engine_id']]) {
    const ids = rows.map((x) => x[idField]);
    if (new Set(ids).size !== ids.length) fail(`duplicate ${what} id`);
  }
  return { schema: 'power-tools/1', agents, engines };
}

function requirements(deliverable, { humanInputRequired = false } = {}) {
  const r = deliverable.requires || {};
  const missing = [];
  if (r.complexity === undefined) missing.push('requires.complexity');
  if (r.skills === undefined) missing.push('requires.skills');
  if (humanInputRequired && r.human_input === undefined) missing.push('requires.human_input');
  const tools = Array.isArray(r.tools) ? r.tools : [];
  for (const tool of tools) {
    if (typeof tool !== 'string' || !tool.trim()) fail('requires.tools entries must be nonblank strings');
  }
  return {
    missing,
    complexity: r.complexity,
    skills: Array.isArray(r.skills) ? [...r.skills] : [],
    capabilities: tools.filter((x) => CAPABILITIES.includes(x)),
    named_tools: tools.filter((x) => !CAPABILITIES.includes(x)),
  };
}

function projectHolds(deliverable) {
  const r = deliverable.requires || {};
  const questions = Array.isArray(r.questions)
    ? r.questions.map((q) => ({ id: q.id, text: q.text }))
    : [];
  const decisions = Array.isArray(r.decisions)
    ? r.decisions.map((decision, index) => {
      if (typeof decision !== 'string' || !decision.trim())
        fail(`requires.decisions entry ${index} must be a nonblank string`);
      return decision;
    })
    : [];
  const depends_on = Array.isArray(r.depends_on)
    ? r.depends_on.map((dep) => ({ id: dep.id, strength: dep.strength }))
    : [];
  return { questions, decisions, depends_on };
}

function acceptanceText(deliverable) {
  const value = deliverable.acceptance;
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !value.trim()) fail('deliverable.acceptance must be a nonblank string when supplied');
  return value;
}

function scanEchoedText(holds, acceptance) {
  const texts = [
    ...holds.questions.map((q) => q.text),
    ...holds.decisions,
  ];
  if (acceptance !== null) texts.push(acceptance);
  if (texts.some((text) => scanForSecrets(text).length))
    fail('deliverable free text looks like it contains a secret');
}

function baseResult(deliverable, status, req, holds, acceptance) {
  const result = {
    schema: 'assignment-recommendation/1',
    deliverable_id: deliverable.id,
    status,
    advisory: true,
    requirements: {
      complexity: req.complexity ?? null,
      skills: req.skills,
      capabilities: req.capabilities,
      named_tools: req.named_tools,
    },
    recommendation: null,
    alternatives: [],
    holds,
    acceptance,
    evaluated: { agents: 0, engines: 0, combinations: 0, matches: 0 },
    rejected: [],
    unknowns: [
      'Agent and engine metadata is owner-declared; no measured performance history was used.',
      'Cost tiers are relative labels, not measured spend; unknown cost ranks after high so omission is not an advantage.',
    ],
    limitations: [
      'Advisory only: this does not assign work, launch an agent, check out tools, or spend money.',
      'A matching pair is not verification; acceptance still requires the deliverable\'s observable proof.',
    ],
  };
  if (acceptance === null)
    result.unknowns.push('Acceptance criteria are unknown; no verification is implied.');
  return result;
}

function coverage(requiredSkills, agent, engine) {
  const matched = { agent: [], engine: [], both: [], missing: [], required: [...requiredSkills] };
  for (const skill of requiredSkills) {
    const a = agent.skills.includes(skill);
    const e = engine.skills.includes(skill);
    if (a && e) matched.both.push(skill);
    else if (a) matched.agent.push(skill);
    else if (e) matched.engine.push(skill);
    else matched.missing.push(skill);
  }
  return matched;
}

function pairEvaluation(req, agent, engine, approvedAgents, allowedEngines) {
  const reasons = [];
  if (!approvedAgents.includes(agent.agent_id)) reasons.push(`agent '${agent.agent_id}' is not approved`);
  if (!allowedEngines.includes(engine.engine_id)) reasons.push(`engine '${engine.engine_id}' is not allowed`);
  if (!agent.compatible_engines.includes(engine.engine_id))
    reasons.push(`agent '${agent.agent_id}' is not compatible with engine '${engine.engine_id}'`);
  if (agent.availability !== 'available') reasons.push(`agent '${agent.agent_id}' is ${agent.availability}`);
  if (engine.availability !== 'available') reasons.push(`engine '${engine.engine_id}' is ${engine.availability}`);
  if (COMPLEXITY_RANK[agent.max_complexity] < COMPLEXITY_RANK[req.complexity])
    reasons.push(`agent '${agent.agent_id}' is below required complexity '${req.complexity}'`);
  if (COMPLEXITY_RANK[engine.max_complexity] < COMPLEXITY_RANK[req.complexity])
    reasons.push(`engine '${engine.engine_id}' is below required complexity '${req.complexity}'`);
  for (const cap of req.capabilities) {
    if (!agent.capabilities.includes(cap)) reasons.push(`agent '${agent.agent_id}' lacks capability '${cap}'`);
  }
  for (const tool of req.named_tools) {
    if (!agent.tools.includes(tool)) reasons.push(`agent '${agent.agent_id}' lacks required tool '${tool}'`);
  }
  const skills = coverage(req.skills, agent, engine);
  for (const skill of skills.missing) reasons.push(`required skill '${skill}' is covered by neither agent nor engine`);
  return { agent, engine, reasons, skills };
}

function scoreMatch(req, pair) {
  const requiredRank = COMPLEXITY_RANK[req.complexity];
  const complexityExcess = (COMPLEXITY_RANK[pair.agent.max_complexity] - requiredRank)
    + (COMPLEXITY_RANK[pair.engine.max_complexity] - requiredRank);
  const cost = COST_RANK[pair.agent.cost_tier] + COST_RANK[pair.engine.cost_tier];
  const combinedSkills = new Set([...pair.agent.skills, ...pair.engine.skills]);
  const skillExcess = Math.max(0, combinedSkills.size - req.skills.length);
  return { cost, complexityExcess, skillExcess };
}

function rationale(req, pair, score) {
  const out = [
    `Meets declared complexity '${req.complexity}' with agent '${pair.agent.max_complexity}' and engine '${pair.engine.max_complexity}'.`,
    `Combined cost tier '${pair.agent.cost_tier}+${pair.engine.cost_tier}' was used in the deterministic ranking.`,
  ];
  if (req.skills.length) {
    out.push(`Required skills are covered: ${req.skills.join(', ')}.`);
  } else {
    out.push('No specific skills were declared; approval and complexity were the deciding gates.');
  }
  if (req.capabilities.length) out.push(`Required capabilities are present on the agent: ${req.capabilities.join(', ')}.`);
  if (score.complexityExcess === 0) out.push('Neither side exceeds the declared complexity band.');
  return out;
}

function presentMatch(req, pair, score) {
  return {
    agent_id: pair.agent.agent_id,
    engine_id: pair.engine.engine_id,
    complexity: {
      required: req.complexity,
      agent_max: pair.agent.max_complexity,
      engine_max: pair.engine.max_complexity,
    },
    cost_tier: { agent: pair.agent.cost_tier, engine: pair.engine.cost_tier },
    matched_skills: pair.skills,
    capabilities: pair.agent.capabilities.filter((x) => req.capabilities.includes(x)),
    tools: req.named_tools.filter((x) => pair.agent.tools.includes(x)),
    rationale: rationale(req, pair, score),
    selection: score,
  };
}

export function recommendAssignment({ deliverable, inventory, approvedAgents, allowedEngines } = {}) {
  if (!Array.isArray(approvedAgents)) fail('approvedAgents must be an explicit array, even when empty');
  if (!Array.isArray(allowedEngines)) fail('allowedEngines must be an explicit array, even when empty');
  validateDeliverable(deliverable);
  const who = deliverable.who;
  if (who !== undefined && !['agent', 'human', 'joint'].includes(who))
    fail(`deliverable.who must be agent, human or joint`);
  const r = deliverable.requires || {};
  if (r.human_input !== undefined && typeof r.human_input !== 'boolean')
    fail('requires.human_input must be true or false when supplied');
  if ((who === 'human' || who === 'joint') && r.human_input === false)
    fail('requires.human_input cannot be false when deliverable.who is human or joint');
  const holds = projectHolds(deliverable);
  const acceptance = acceptanceText(deliverable);
  scanEchoedText(holds, acceptance);
  const clean = validatePowerToolsInventory(inventory);
  const req = requirements(deliverable, { humanInputRequired: who !== 'human' && who !== 'joint' });
  const result = baseResult(deliverable, 'no-match', req, holds, acceptance);

  if (who === 'human' || who === 'joint' || r.human_input === true) {
    result.status = 'human-required';
    result.unknowns.push('The deliverable declares human input or unresolved permission, so no autonomous pair is recommended.');
    return result;
  }
  if (req.missing.length) {
    result.status = 'insufficient-requirements';
    result.missing = req.missing;
    result.unknowns.push('Required assignment metadata is missing; the matcher will not guess complexity or skill.');
    return result;
  }

  const pairs = [];
  for (const agent of clean.agents) {
    for (const engine of clean.engines) pairs.push(pairEvaluation(req, agent, engine, approvedAgents, allowedEngines));
  }
  const matches = pairs.filter((p) => !p.reasons.length)
    .map((p) => ({ pair: p, score: scoreMatch(req, p) }))
    .sort((a, b) =>
      (a.score.cost - b.score.cost)
      || (a.score.complexityExcess - b.score.complexityExcess)
      || (a.score.skillExcess - b.score.skillExcess)
      || a.pair.agent.agent_id.localeCompare(b.pair.agent.agent_id)
      || a.pair.engine.engine_id.localeCompare(b.pair.engine.engine_id));

  result.evaluated = {
    agents: clean.agents.length,
    engines: clean.engines.length,
    combinations: pairs.length,
    matches: matches.length,
  };
  result.rejected = pairs.filter((p) => p.reasons.length).slice(0, 10).map((p) => ({
    agent_id: p.agent.agent_id,
    engine_id: p.engine.engine_id,
    reasons: p.reasons,
  }));
  if (!matches.length) return result;

  if (holds.questions.length || holds.decisions.length || holds.depends_on.some((dep) => dep.strength === 'hard')) {
    result.status = 'blocked';
    result.candidate = presentMatch(req, matches[0].pair, matches[0].score);
    return result;
  }

  result.status = 'recommended';
  result.recommendation = presentMatch(req, matches[0].pair, matches[0].score);
  result.alternatives = matches.slice(1, 4).map(({ pair, score }) => presentMatch(req, pair, score));
  return result;
}
