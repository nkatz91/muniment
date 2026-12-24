import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { recommendAssignment, validatePowerToolsInventory } from '../src/qtr-assignment.mjs';
import { validateDeliverables } from '../src/qtr-scope.mjs';

const PKG = dirname(dirname(fileURLToPath(import.meta.url)));

function deliverable(change = {}) {
  return {
    id: 'dl-tests', name: 'Add regression tests',
    requires: {
      human_input: false,
      tools: ['shell'],
      decisions: [], questions: [], depends_on: [],
      complexity: 'medium', skills: ['javascript', 'testing'],
      ...change,
    },
  };
}

function inventory(change = {}) {
  return {
    schema: 'power-tools/1',
    agents: [
      { agent_id: 'devin-local', skills: ['javascript', 'testing', 'nodejs'], capabilities: ['shell'], compatible_engines: ['cheap-code', 'deep-reasoner'], max_complexity: 'high', cost_tier: 'high', availability: 'available' },
      { agent_id: 'script-runner', skills: ['javascript', 'testing'], capabilities: ['shell'], compatible_engines: ['cheap-code'], max_complexity: 'medium', cost_tier: 'low', availability: 'available' },
    ],
    engines: [
      { engine_id: 'cheap-code', skills: ['javascript', 'testing'], max_complexity: 'medium', cost_tier: 'low', availability: 'available' },
      { engine_id: 'deep-reasoner', skills: ['javascript', 'testing', 'architecture'], max_complexity: 'high', cost_tier: 'high', availability: 'available' },
    ],
    ...change,
  };
}

const policy = { approvedAgents: ['devin-local', 'script-runner'], allowedEngines: ['cheap-code', 'deep-reasoner'] };

function presentedAgentIds(result) {
  return [result.recommendation, ...result.alternatives].filter(Boolean).map((match) => match.agent_id);
}

test('recommends a deterministic low-cost adequate agent and engine', () => {
  const result = recommendAssignment({ deliverable: deliverable(), inventory: inventory(), ...policy });
  assert.equal(result.schema, 'assignment-recommendation/1');
  assert.equal(result.status, 'recommended');
  assert.equal(result.recommendation.agent_id, 'script-runner');
  assert.equal(result.recommendation.engine_id, 'cheap-code');
  assert.ok(result.recommendation.rationale.some((x) => /cost/i.test(x)));
  assert.ok(result.recommendation.matched_skills.required.every((s) => ['javascript', 'testing'].includes(s)));
  assert.equal(result.advisory, true);
  assert.match(result.limitations.join('\n'), /does not assign|does not launch/i);
});

test('prefers capability and complexity fit over advertised power', () => {
  const inv = inventory();
  inv.agents[0].cost_tier = 'low';
  const result = recommendAssignment({ deliverable: deliverable(), inventory: inv, ...policy });
  assert.equal(result.recommendation.agent_id, 'script-runner');
});

test('fails closed when required skills, capacity, or approval are absent', () => {
  const missingSkill = recommendAssignment({
    deliverable: deliverable({ skills: ['javascript', 'database'] }),
    inventory: inventory(), ...policy,
  });
  assert.equal(missingSkill.status, 'no-match');
  assert.match(JSON.stringify(missingSkill.rejected), /database/);

  const tooComplex = recommendAssignment({
    deliverable: deliverable({ complexity: 'high' }),
    inventory: inventory(),
    approvedAgents: ['script-runner'], allowedEngines: ['cheap-code'],
  });
  assert.equal(tooComplex.status, 'no-match');
  assert.match(JSON.stringify(tooComplex.rejected), /complexity|approved|allowed/);

  const unstated = inventory();
  delete unstated.agents[1].availability;
  const unknownAvailability = recommendAssignment({
    deliverable: deliverable(), inventory: unstated,
    approvedAgents: ['script-runner'], allowedEngines: ['cheap-code'],
  });
  assert.equal(unknownAvailability.status, 'no-match');
  assert.match(JSON.stringify(unknownAvailability.rejected), /script-runner' is unknown/);
});

test('missing requirement metadata and human gates are explicit, not guessed', () => {
  const unknown = recommendAssignment({
    deliverable: deliverable({ complexity: undefined, skills: undefined }),
    inventory: inventory(), ...policy,
  });
  assert.equal(unknown.status, 'insufficient-requirements');
  assert.deepEqual(unknown.missing.sort(), ['requires.complexity', 'requires.skills'].sort());

  const human = recommendAssignment({
    deliverable: deliverable({ human_input: true }),
    inventory: inventory(), ...policy,
  });
  assert.equal(human.status, 'human-required');
  assert.equal(human.recommendation, null);
});

test('named tool requirements need exact agent tool ids, not shell capability alone', () => {
  const shellOnly = recommendAssignment({
    deliverable: deliverable({ tools: ['shell', 'node'] }),
    inventory: inventory(), ...policy,
  });
  assert.equal(shellOnly.status, 'no-match');
  assert.match(JSON.stringify(shellOnly.rejected), /node/);

  const inv = inventory();
  inv.agents.find((agent) => agent.agent_id === 'script-runner').tools = ['node'];
  const withNode = recommendAssignment({
    deliverable: deliverable({ tools: ['shell', 'node'] }),
    inventory: inv, ...policy,
  });
  assert.equal(withNode.status, 'recommended');
  assert.equal(withNode.recommendation.agent_id, 'script-runner');
  assert.equal(withNode.evaluated.matches, 1);
  assert.deepEqual(withNode.alternatives, []);
  assert.ok(withNode.recommendation.tools.includes('node'));

  assert.throws(() => recommendAssignment({
    deliverable: deliverable({ tools: ['shell', 1] }),
    inventory: inventory(), ...policy,
  }), /tools/i);
});

test('human_input is strictly boolean and consistent with the deliverable who', () => {
  assert.throws(() => recommendAssignment({
    deliverable: deliverable({ human_input: 'true' }),
    inventory: inventory(), ...policy,
  }), /human_input/);

  for (const who of ['human', 'joint']) {
    assert.throws(() => recommendAssignment({
      deliverable: { ...deliverable({ human_input: false }), who },
      inventory: inventory(), ...policy,
    }), /human_input/);
  }

  const human = recommendAssignment({
    deliverable: { ...deliverable({ human_input: true }), who: 'joint' },
    inventory: inventory(), ...policy,
  });
  assert.equal(human.status, 'human-required');
  assert.equal(human.recommendation, null);

  const missing = { ...deliverable(), who: 'agent' };
  delete missing.requires.human_input;
  const insufficient = recommendAssignment({
    deliverable: missing,
    inventory: inventory(), ...policy,
  });
  assert.equal(insufficient.status, 'insufficient-requirements');
  assert.ok(insufficient.missing.includes('requires.human_input'));
});

test('questions, decisions, and hard dependencies are exact blocking holds', () => {
  const question = { id: 'q-env', text: 'Which environment?' };
  const hardDependency = { id: 'dl-spec', strength: 'hard' };
  const cases = [
    ['question', deliverable({ questions: [question] }), { questions: [question], decisions: [], depends_on: [] }],
    ['decision', deliverable({ decisions: ['target'] }), { questions: [], decisions: ['target'], depends_on: [] }],
    ['hard dependency', deliverable({ depends_on: [hardDependency] }), { questions: [], decisions: [], depends_on: [hardDependency] }],
  ];

  for (const [name, blockedDeliverable, expected] of cases) {
    const result = recommendAssignment({
      deliverable: blockedDeliverable,
      inventory: inventory(), ...policy,
    });
    assert.equal(result.status, 'blocked', name);
    assert.equal(result.recommendation, null, name);
    assert.equal(result.candidate && result.candidate.agent_id, 'script-runner', name);
    assert.deepEqual(result.holds.questions, expected.questions, name);
    assert.deepEqual(result.holds.decisions, expected.decisions, name);
    assert.deepEqual(result.holds.depends_on, expected.depends_on, name);
  }
});

test('soft dependencies stay visible without blocking a match', () => {
  const dependency = { id: 'dl-spec', strength: 'soft' };
  const result = recommendAssignment({
    deliverable: deliverable({ depends_on: [dependency] }),
    inventory: inventory(), ...policy,
  });
  assert.equal(result.status, 'recommended');
  assert.equal(result.recommendation.agent_id, 'script-runner');
  assert.deepEqual(result.holds.questions, []);
  assert.deepEqual(result.holds.decisions, []);
  assert.deepEqual(result.holds.depends_on, [dependency]);
});

test('full scope validation still rejects dangling and self dependencies', () => {
  const dangling = deliverable({ depends_on: [{ id: 'dl-spec', strength: 'hard' }] });
  assert.throws(() => validateDeliverables([dangling]), /unknown.*dl-spec|dl-spec.*unknown/i);

  for (const strength of ['hard', 'soft']) {
    const self = deliverable({ depends_on: [{ id: 'dl-tests', strength }] });
    assert.throws(() => validateDeliverables([self]), /self|itself|circular/i);
  }
});

test('compatible_engines gates cheaper agents out of recommendations and alternatives', () => {
  const baseline = recommendAssignment({ deliverable: deliverable(), inventory: inventory(), ...policy });
  const presented = [baseline.recommendation, ...baseline.alternatives];
  assert.ok(!presented.some((pair) => pair.agent_id === 'script-runner' && pair.engine_id === 'deep-reasoner'));
  assert.ok(baseline.rejected.some((pair) => pair.agent_id === 'script-runner'
    && pair.engine_id === 'deep-reasoner'
    && pair.reasons.some((reason) => /compatible/i.test(reason))));

  const scenarios = [
    ['absent compatibility', (inv) => { delete inv.agents[1].compatible_engines; }, policy.allowedEngines],
    ['only a disallowed compatible engine', (inv) => { inv.agents[1].compatible_engines = ['deep-reasoner']; }, ['cheap-code']],
  ];

  for (const [name, mutate, allowedEngines] of scenarios) {
    const inv = inventory();
    mutate(inv);
    const result = recommendAssignment({
      deliverable: deliverable(), inventory: inv, ...policy, allowedEngines,
    });
    assert.equal(result.status, 'recommended', name);
    assert.equal(result.recommendation.agent_id, 'devin-local', name);
    assert.ok(!presentedAgentIds(result).includes('script-runner'), name);
    assert.match(JSON.stringify(result.rejected), /compatible/i, name);
  }

  const inv = inventory();
  inv.agents[1].compatible_engines = [];
  const empty = recommendAssignment({
    deliverable: deliverable(), inventory: inv,
    approvedAgents: ['script-runner'], allowedEngines: ['cheap-code'],
  });
  assert.equal(empty.status, 'no-match');
  assert.equal(empty.recommendation, null);
  assert.deepEqual(empty.alternatives, []);
  assert.match(JSON.stringify(empty.rejected), /compatible/i);
});

test('top-level acceptance is preserved as advisory evidence or null', () => {
  const acceptance = 'Regression tests pass and incompatible agent/engine pairs are rejected.';
  const withAcceptance = recommendAssignment({
    deliverable: { ...deliverable(), acceptance },
    inventory: inventory(), ...policy,
  });
  assert.equal(withAcceptance.status, 'recommended');
  assert.equal(withAcceptance.advisory, true);
  assert.equal(withAcceptance.acceptance, acceptance);

  const blocked = recommendAssignment({
    deliverable: { ...deliverable({ decisions: ['target'] }), acceptance },
    inventory: inventory(), ...policy,
  });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.acceptance, acceptance);

  const omitted = recommendAssignment({
    deliverable: deliverable(),
    inventory: inventory(), ...policy,
  });
  assert.equal(omitted.acceptance, null);
});

test('secret-shaped question text is refused without echoing it', () => {
  const token = 'fakebearer1234567890';
  const question = { id: 'q-env', text: `Which environment? Bearer ${token}` };
  let error;
  try {
    recommendAssignment({
      deliverable: deliverable({ questions: [question] }),
      inventory: inventory(), ...policy,
    });
  } catch (e) {
    error = e;
  }
  assert.ok(error, 'secret-shaped question text must refuse the request');
  assert.match(error.message, /secret|sensitive/i);
  assert.equal(String(error).includes(token), false);
});

test('inventory validation rejects malformed or secret-shaped metadata', () => {
  assert.throws(() => validatePowerToolsInventory({ schema: 'power-tools/1', agents: [], engines: [] }), /at least one agent/);
  const inv = inventory();
  inv.agents[0].token = 'not allowed';
  assert.throws(() => validatePowerToolsInventory(inv), /forbidden field/);
  const badSkill = inventory();
  badSkill.engines[0].skills = ['not a skill!'];
  assert.throws(() => validatePowerToolsInventory(badSkill), /invalid skill/);
  const secretNote = inventory();
  secretNote.agents[0].note = `AKIA${'ABCDEFGHIJKLMNOP'}`;
  assert.throws(() => validatePowerToolsInventory(secretNote), /secret/);
});

test('recommendation is read-only input transformation', () => {
  const d = deliverable();
  const inv = inventory();
  const before = JSON.stringify({ d, inv });
  recommendAssignment({ deliverable: d, inventory: inv, ...policy });
  assert.equal(JSON.stringify({ d, inv }), before);
});

test('locker recommend CLI evaluates a bounded local request without a tree login', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-assignment-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'request.json');
  writeFileSync(file, '\uFEFF' + JSON.stringify({ deliverable: deliverable(), inventory: inventory(), ...policy }));
  const run = spawnSync(process.execPath, [join(PKG, 'qtr.mjs'), 'locker', 'recommend', file], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.status, 'recommended');
  assert.equal(result.recommendation.agent_id, 'script-runner');
});
