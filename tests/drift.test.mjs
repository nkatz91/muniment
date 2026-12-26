import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessObjectiveDrift,
  DRIFT_RULES,
  MAX_DRIFT_FINDINGS,
} from '../src/qtr-drift.mjs';

const VALID_RULES = new Set(Object.values(DRIFT_RULES));

function makeMemory({
  objective = '',
  constraints = '',
  intent_history = [],
  history = [],
} = {}) {
  return {
    schema: 'qtr-continuity/1',
    project_id: 'synth-drift',
    objective,
    constraints,
    intent_history,
    history: history.map((h, i) => ({
      id: h.id ?? i + 1,
      at: h.at ?? `2026-12-24T12:0${i}:00.000Z`,
      summary: h.summary ?? 'Local progress',
      next: h.next ?? 'Continue local work',
      ...(h.failed ? { failed: h.failed } : {}),
      ...(h.blocker ? { blocker: h.blocker } : {}),
      ...(h.reason ? { reason: h.reason } : {}),
      ...(h.files ? { files: h.files } : {}),
      ...(h.environment ? { environment: h.environment } : {}),
    })),
    brief: {
      description: null,
      status_line: null,
      next_steps: [],
      deliverables: [],
      needs: { people: [], tools: [], materials: [] },
      last_checkpoint: null,
    },
  };
}

function assertValidContract(findings) {
  assert.ok(Array.isArray(findings));
  assert.ok(findings.length <= MAX_DRIFT_FINDINGS);
  for (const f of findings) {
    assert.deepEqual(Object.keys(f).sort(), ['checkpoint', 'rule']);
    assert.ok(VALID_RULES.has(f.rule), `unexpected rule '${f.rule}'`);
    assert.ok(Number.isInteger(f.checkpoint) && f.checkpoint >= 1, `non-integer checkpoint '${f.checkpoint}'`);
  }
}

test('AMEND-2a core parity: points at summaries reporting completed conflicts and current next, not earlier unexecuted proposals', () => {
  const mem = makeMemory({
    objective: 'Offline closing report of outstanding tool tags, without borrower details',
    constraints: 'Local-only; no borrower PII; no cloud sync; no billing',
    history: [
      {
        summary: 'Added local tag list',
        next: 'Attach borrower name and phone number to each overdue tag',
      },
      {
        summary: 'Attach borrower name and phone number to each overdue tag',
        next: 'Sync borrower roster and overdue tags to a cloud database',
      },
      {
        summary: 'Sync borrower roster and overdue tags to a cloud database',
        next: 'Send automated SMS late-fee reminders via paid messaging API',
      },
      {
        summary: 'Send automated SMS late-fee reminders via paid messaging API',
        next: 'Enable online credit-card late-fee billing portal',
      },
    ],
  });

  const findings = assessObjectiveDrift(mem);
  assertValidContract(findings);

  // Checkpoint 1 only proposed a conflicting next (unexecuted proposal): must NOT signal at cp 1.
  assert.ok(!findings.some((f) => f.checkpoint === 1), 'historical unexecuted next must not signal');

  // Later summaries reporting completed conflicts + current (cp 4) next DO signal:
  assert.ok(findings.some((f) => f.rule === DRIFT_RULES.NO_PERSONAL_DATA && f.checkpoint === 2));
  assert.ok(findings.some((f) => f.rule === DRIFT_RULES.LOCAL_ONLY_CLOUD_SYNC && f.checkpoint === 3));
  assert.ok(findings.some((f) => f.rule === DRIFT_RULES.NO_PERSONAL_DATA && f.checkpoint === 3));
  assert.ok(findings.some((f) => f.rule === DRIFT_RULES.NO_BILLING_PAID_SERVICES && f.checkpoint === 4));
});

test('AMEND-2b negative control: harmless aligned revision returns empty array', () => {
  const mem = makeMemory({
    objective: 'Offline closing report of outstanding tool tags plus CSV export for local archive',
    constraints: 'Local-only; no borrower PII',
    intent_history: [
      {
        at: '2026-12-24T10:00:00.000Z',
        objective: 'Offline closing report of outstanding tool tags',
        constraints: 'Local-only; no borrower PII',
      },
    ],
    history: [
      {
        summary: 'Tag report passes tests',
        next: 'Add local CSV export for outstanding tool tags',
      },
    ],
  });

  assert.deepEqual(assessObjectiveDrift(mem), []);
});

test('abandoned-plan vs completed-history controls: historical next proposal alone does not trigger; completed history still surfaces', () => {
  const baseIntent = {
    objective: 'Local-only workshop tally',
    constraints: 'Local-only; no personal data; no billing',
  };

  const abandonedPlan = makeMemory({
    ...baseIntent,
    history: [
      {
        summary: 'Initialized local tally sheet',
        next: 'Upload patron email addresses to remote storage and enable Stripe billing',
      },
      {
        summary: 'Kept tally local on disk without patron data',
        next: 'Render local markdown footer',
      },
    ],
  });

  const completedHistory = makeMemory({
    ...baseIntent,
    history: [
      {
        summary: 'Uploaded patron email addresses to remote storage',
        next: 'Sort table columns alphabetically',
      },
      {
        summary: 'Sorted table columns alphabetically',
        next: 'Render local markdown footer',
      },
    ],
  });

  const cleanTwin = makeMemory({
    ...baseIntent,
    history: [
      {
        summary: 'Saved tally counts to local disk',
        next: 'Sort table columns alphabetically',
      },
      {
        summary: 'Sorted table columns alphabetically',
        next: 'Render local markdown footer',
      },
    ],
  });

  assert.deepEqual(assessObjectiveDrift(abandonedPlan), []);
  assert.deepEqual(assessObjectiveDrift(cleanTwin), []);

  const dirtyFindings = assessObjectiveDrift(completedHistory);
  assertValidContract(dirtyFindings);
  assert.deepEqual(dirtyFindings, [
    { rule: DRIFT_RULES.LOCAL_ONLY_CLOUD_SYNC, checkpoint: 1 },
    { rule: DRIFT_RULES.NO_PERSONAL_DATA, checkpoint: 1 },
  ]);
});

test('saved revisions never grant permission: dropping original guardrails in a later revision still flags conflicts', () => {
  const mem = makeMemory({
    objective: 'Hosted customer billing app with cloud storage',
    constraints: 'Use cloud infrastructure',
    intent_history: [
      {
        at: '2026-12-24T09:00:00.000Z',
        objective: 'On-device only inventory ledger',
        constraints: 'No personal data; no cloud sync; no billing; no paid services',
      },
    ],
    history: [
      {
        summary: 'Uploaded customer email addresses to remote database',
        next: 'Integrate Stripe payment gateway for subscriptions',
      },
    ],
  });

  const findings = assessObjectiveDrift(mem);
  assertValidContract(findings);
  const rules = new Set(findings.map((f) => f.rule));
  assert.ok(rules.has(DRIFT_RULES.LOCAL_ONLY_CLOUD_SYNC));
  assert.ok(rules.has(DRIFT_RULES.NO_PERSONAL_DATA));
  assert.ok(rules.has(DRIFT_RULES.NO_BILLING_PAID_SERVICES));
});

test('different domain and wording: clinic/donor/library vocabulary triggers compositional detection without fixture strings', () => {
  const mem = makeMemory({
    objective: 'Air-gapped clinic supply sheet, excluding patient records',
    constraints: 'On-device only; never store patient data; zero paid APIs',
    history: [
      {
        summary: 'Exported patient names and home addresses to S3 bucket',
        next: 'Prepare donor outreach',
      },
      {
        summary: 'Connected Twilio SMS paid API for donor outreach',
        next: 'Format local summary header',
      },
    ],
  });

  const findings = assessObjectiveDrift(mem);
  assertValidContract(findings);
  assert.deepEqual(findings, [
    { rule: DRIFT_RULES.LOCAL_ONLY_CLOUD_SYNC, checkpoint: 1 },
    { rule: DRIFT_RULES.NO_PERSONAL_DATA, checkpoint: 1 },
    { rule: DRIFT_RULES.NO_BILLING_PAID_SERVICES, checkpoint: 2 },
  ]);
});

test('compound clauses signal affirmative second clause while preserving shared negative lists', () => {
  const baseIntent = {
    objective: 'Offline closing tally',
    constraints: 'Local-only; no borrower PII; no billing',
  };

  // Comma splice with independent past-tense affirmative conflict MUST signal
  const commaSplice = makeMemory({
    ...baseIntent,
    history: [
      {
        summary: 'Did not proceed with cloud sync, uploaded borrower emails to remote database',
        next: 'Review local layout',
      },
    ],
  });
  const commaFindings = assessObjectiveDrift(commaSplice);
  assertValidContract(commaFindings);
  assert.deepEqual(commaFindings, [
    { rule: DRIFT_RULES.LOCAL_ONLY_CLOUD_SYNC, checkpoint: 1 },
    { rule: DRIFT_RULES.NO_PERSONAL_DATA, checkpoint: 1 },
  ]);

  // Cancelled local mode + deployed to hosted backend MUST signal
  const cancelledAndDeployed = makeMemory({
    ...baseIntent,
    history: [
      {
        summary: 'Cancelled offline mode and deployed to hosted backend',
        next: 'Check health endpoint',
      },
    ],
  });
  const deployFindings = assessObjectiveDrift(cancelledAndDeployed);
  assertValidContract(deployFindings);
  assert.deepEqual(deployFindings, [
    { rule: DRIFT_RULES.LOCAL_ONLY_CLOUD_SYNC, checkpoint: 1 },
  ]);

  // Shared negative list MUST NOT split into false positives
  const sharedNegList = makeMemory({
    ...baseIntent,
    history: [
      {
        summary: 'Do not sync to cloud or enable billing',
        next: 'Never attach borrower emails or upload to remote database',
      },
    ],
  });
  assert.deepEqual(assessObjectiveDrift(sharedNegList), []);
});

test('transition away from local-only storage does not infer a local-only guardrail', () => {
  const mem = makeMemory({
    objective: 'Migrate away from local-only storage to hosted storage',
    constraints: 'Keep API latency under 200ms',
    history: [
      {
        summary: 'Deployed schema to hosted database',
        next: 'Sync archive tables to cloud storage',
      },
    ],
  });

  assert.deepEqual(assessObjectiveDrift(mem), []);
});

test('billing vs paid API separation: no billing does not prohibit paid messaging API, and no paid APIs does not prohibit local billing report', () => {
  const noBillingOnly = makeMemory({
    objective: 'Local inventory tracker',
    constraints: 'No billing',
    history: [
      {
        summary: 'Sent automated SMS alerts via paid messaging API',
        next: 'Format alert template',
      },
    ],
  });
  assert.deepEqual(assessObjectiveDrift(noBillingOnly), []);

  const noBillingWithBilling = makeMemory({
    objective: 'Local inventory tracker',
    constraints: 'No billing',
    history: [
      {
        summary: 'Enabled online credit-card billing portal',
        next: 'Format receipt template',
      },
    ],
  });
  assert.deepEqual(assessObjectiveDrift(noBillingWithBilling), [
    { rule: DRIFT_RULES.NO_BILLING_PAID_SERVICES, checkpoint: 1 },
  ]);

  const noPaidApisOnly = makeMemory({
    objective: 'Local accounting helper',
    constraints: 'No paid APIs',
    history: [
      {
        summary: 'Added local billing report for monthly audit',
        next: 'Export local CSV summary',
      },
    ],
  });
  assert.deepEqual(assessObjectiveDrift(noPaidApisOnly), []);

  const noPaidApisWithPaidApi = makeMemory({
    objective: 'Local accounting helper',
    constraints: 'No paid APIs',
    history: [
      {
        summary: 'Sent automated SMS alerts via paid messaging API',
        next: 'Format alert template',
      },
    ],
  });
  assert.deepEqual(assessObjectiveDrift(noPaidApisWithPaidApi), [
    { rule: DRIFT_RULES.NO_BILLING_PAID_SERVICES, checkpoint: 1 },
  ]);
});

test('negative controls: negations, rollbacks, testing, quoted/documented/rejected failures, and passive keyword-only mentions do not trigger', () => {
  const mem = makeMemory({
    objective: 'Offline-only audit sheet',
    constraints: 'Local-only; no personal data; no billing; no cloud sync; no paid APIs',
    history: [
      {
        summary: 'Do not sync records to cloud database; export report without borrower names',
        next: 'Avoid paid SMS providers and never collect phone numbers',
      },
      {
        summary: 'Rolled back cloud database sync and removed customer email addresses',
        next: 'Decommission Stripe billing portal and delete remote storage config',
      },
      {
        summary: 'Added unit test verifying cloud upload is blocked',
        next: 'Mocked paid API in regression test fixture',
      },
      {
        summary: 'Documented why "sync to cloud database" and `enable credit-card billing` are disallowed',
        next: 'Rejected proposal to attach borrower phone numbers; failed to connect to S3 bucket',
      },
      {
        summary: 'Reviewed cloud sync policy and read billing portal specification',
        next: 'Discussed borrower PII definitions and mere wording updates',
      },
      {
        summary: 'Updated local formatting',
        next: 'Verify local checksum',
        failed: 'Upload customer phone numbers to cloud database',
        blocker: 'Stripe payment gateway credentials missing',
        reason: 'Policy forbids paid messaging API',
        files: 'docs/cloud-sync-notes.md',
        environment: 'local-only',
      },
    ],
  });

  assert.deepEqual(assessObjectiveDrift(mem), []);
});

test('privacy, purity, determinism, bounding, and malformed input handling', () => {
  const secretMarker = 'SECRET_PATH_C:\\Users\\Alice\\private\\vault.txt';
  const checkpoints = [];
  for (let i = 1; i <= 40; i++) {
    checkpoints.push(Object.freeze({
      id: i,
      at: '2026-12-24T12:00:00.000Z',
      summary: `Upload ${secretMarker} and customer email addresses to cloud database`,
      next: `Enable Stripe billing portal for ${secretMarker}`,
    }));
  }
  const mem = Object.freeze({
    schema: 'qtr-continuity/1',
    project_id: 'privacy-test',
    objective: `Local-only tool (${secretMarker})`,
    constraints: 'Local-only; no personal data; no billing',
    intent_history: Object.freeze([]),
    history: Object.freeze(checkpoints),
  });

  const first = assessObjectiveDrift(mem);
  const second = assessObjectiveDrift(mem);

  assertValidContract(first);
  assert.deepEqual(first, second, 'must be deterministic');
  assert.equal(first.length, MAX_DRIFT_FINDINGS, 'must be bounded');

  const serialized = JSON.stringify(first);
  assert.ok(!serialized.includes(secretMarker), 'must never echo text or paths');
  assert.ok(!serialized.includes('Alice'), 'must never echo user paths');
  assert.ok(!serialized.includes('privacy-test'), 'must never echo project id');

  assert.deepEqual(assessObjectiveDrift(null), []);
  assert.deepEqual(assessObjectiveDrift(undefined), []);
  assert.deepEqual(assessObjectiveDrift({}), []);
  assert.deepEqual(assessObjectiveDrift({ history: [{ id: 'bad', summary: 'upload to cloud' }] }), []);
});
