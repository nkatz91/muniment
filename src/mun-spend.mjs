// giant-spend.mjs - project budgets + spend ledger, interface v1.
// Spend is tracked in three quantities, per the owner's spend model:
//   currency  money units (p.budget.currency names the unit - 'USD',
//             'credits', whatever the org bills in)
//   tool      tool-use units (checkouts from the locker count against it)
//   time      milliseconds of work time (worker-reported + derived)
// Caps live ON THE PROJECT (tree.projects[p].budget): a total cap plus
// optional per-deliverable caps and a time cap. The ledger is per-project
// at <canonical_root>/state/spend.json - it travels with the traveler.
// v1 tracks + flags over-budget; hard-blocking spend-out is a policy
// question left open (over-budget projects flag 'over_cap' in reports).

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { SLUG_PATTERN } from './giant-identity.mjs';
import { readAudit } from './giant-audit.mjs';
import {
  verifySession, isAdminFor, isTop, canDo, saveTree, treeAudit,
} from './giant-tree.mjs';

function fail(message) {
  throw new Error(`giant-spend: ${message}`);
}

export const SPEND_KINDS = ['currency', 'tool', 'time'];

function spendPath(root) { return join(root, 'state', 'spend.json'); }

function loadSpend(dir) {
  if (!existsSync(spendPath(dir))) return { schema: 'spend/1.0', entries: [] };
  return JSON.parse(readFileSync(spendPath(dir), 'utf8'));
}

function saveSpend(dir, data) {
  mkdirSync(join(dir, 'state'), { recursive: true });
  writeFileSync(spendPath(dir), JSON.stringify(data, null, 2) + '\n');
}

// ---- budget ---------------------------------------------------------------------

// project.budget = {currency: 'USD', total, per_deliverable: {id: amt},
//                   time_cap_ms, tool_cap_units}
export function setBudget(tree, root, actorToken, {
  project_id, currency = 'USD', total = null, per_deliverable = {},
  time_cap_ms = null, tool_cap_units = null,
}) {
  const { user: actor } = verifySession(tree, actorToken);
  const p = tree.projects[project_id];
  if (!p) fail(`unknown project '${project_id}'`);
  if (!isTop(actor) && !isAdminFor(actor, project_id)
    && !canDo(actor, 'manage-access', project_id))
    fail('project admin or manage-access required to set budgets');
  for (const [k, v] of [[ 'total', total ], ...Object.entries(per_deliverable).map(([id, v]) => [`per_deliverable.${id}`, v]), ['time_cap_ms', time_cap_ms], ['tool_cap_units', tool_cap_units]]) {
    if (v !== null && (!Number.isFinite(v) || v < 0)) fail(`bad ${k} '${v}'`);
  }
  for (const id of Object.keys(per_deliverable)) {
    if (!SLUG_PATTERN.test(id)) fail(`bad deliverable id '${id}'`);
  }
  p.budget = {
    currency: String(currency), total, per_deliverable,
    time_cap_ms, tool_cap_units,
    set_by: actor.user_id, set_at: new Date().toISOString(),
  };
  saveTree(tree, root);
  treeAudit(root, { actor: actor.user_id, action: 'budget-set', target: project_id });
  return p.budget;
}

// ---- ledger ---------------------------------------------------------------------

// Record spend. Members report on projects they're assigned to; kinds:
//   {kind:'currency', amount}             money spent (api calls, seats)
//   {kind:'tool', tool_id, units}         tool-use units
//   {kind:'time', ms}                     work time
// deliverable tags the entry for per-deliverable totals.
export function recordSpend(tree, root, actorToken, {
  project_id, deliverable = null, kind, amount = null,
  tool_id = null, units = null, ms = null, note = '',
}) {
  const { user: actor } = verifySession(tree, actorToken);
  const p = tree.projects[project_id];
  if (!p) fail(`unknown project '${project_id}'`);
  if (!actor.assigned.includes(project_id) && !isAdminFor(actor, project_id) && !isTop(actor))
    fail('only project members can record spend');
  if (!SPEND_KINDS.includes(kind)) fail(`bad spend kind '${kind}'`);
  if (kind === 'tool' && (!tool_id || !Number.isFinite(units) || units <= 0))
    fail('tool spend needs tool_id + positive units');
  if (kind === 'time' && (!Number.isFinite(ms) || ms <= 0))
    fail('time spend needs positive ms');
  if (kind === 'currency' && (!Number.isFinite(amount) || amount <= 0))
    fail('currency spend needs positive amount');
  if (deliverable && !SLUG_PATTERN.test(deliverable)) fail(`bad deliverable '${deliverable}'`);
  const dir = p.canonical_root;
  const data = loadSpend(dir);
  const entry = {
    at: new Date().toISOString(), by: actor.user_id,
    deliverable, kind,
    amount: kind === 'currency' ? amount : null,
    tool_id: kind === 'tool' ? tool_id : null,
    units: kind === 'tool' ? units : null,
    ms: kind === 'time' ? ms : null,
    note: String(note || ''),
  };
  data.entries.push(entry);
  saveSpend(dir, data);
  treeAudit(root, {
    actor: actor.user_id, action: 'spend-recorded',
    target: `${project_id}:${kind}${deliverable ? ':' + deliverable : ''}`,
  });
  return entry;
}

// ---- report ---------------------------------------------------------------------

function aggregate(entries) {
  const t = { currency: 0, tool_units: 0, time_ms: 0, tools: {} };
  for (const e of entries) {
    if (e.kind === 'currency') t.currency += e.amount;
    if (e.kind === 'tool') {
      t.tool_units += e.units;
      t.tools[e.tool_id] = (t.tools[e.tool_id] || 0) + e.units;
    }
    if (e.kind === 'time') t.time_ms += e.ms;
  }
  return t;
}

export function spendReport(tree, root, actorToken, { project_id }) {
  const { user: actor } = verifySession(tree, actorToken);
  const p = tree.projects[project_id];
  if (!p) fail(`unknown project '${project_id}'`);
  const member = actor.assigned.includes(project_id);
  if (!member && !isAdminFor(actor, project_id) && !isTop(actor)
    && !canDo(actor, 'performance-view', project_id))
    fail(`not a member of '${project_id}'`);
  const data = loadSpend(p.canonical_root);
  const totals = aggregate(data.entries);
  const per_deliverable = {};
  for (const e of data.entries) {
    if (!e.deliverable) continue;
    if (!per_deliverable[e.deliverable])
      per_deliverable[e.deliverable] = { currency: 0, tool_units: 0, time_ms: 0, tools: {} };
    const d = per_deliverable[e.deliverable];
    if (e.kind === 'currency') d.currency += e.amount;
    if (e.kind === 'tool') { d.tool_units += e.units; d.tools[e.tool_id] = (d.tools[e.tool_id] || 0) + e.units; }
    if (e.kind === 'time') d.time_ms += e.ms;
  }
  const budget = p.budget || null;
  const over = { project: false, deliverables: [] };
  if (budget) {
    if ((budget.total !== null && totals.currency > budget.total)
      || (budget.time_cap_ms !== null && totals.time_ms > budget.time_cap_ms)
      || (budget.tool_cap_units !== null && totals.tool_units > budget.tool_cap_units)) {
      over.project = true;
    }
    for (const [id, cap] of Object.entries(budget.per_deliverable || {})) {
      const d = per_deliverable[id];
      if (d && d.currency > cap) over.deliverables.push(id);
    }
  }
  return {
    project_id, budget, totals, per_deliverable,
    over_budget: over.project, over_cap_deliverables: over.deliverables,
    entries: data.entries.length,
  };
}
