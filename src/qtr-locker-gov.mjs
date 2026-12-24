// qtr-locker-gov.mjs - Locker governance, interface v1. The locker
// registry lives INSIDE the signed tree (tree.locker) so ownership and
// request history export with the project and are covered by saveTree's
// writelock. qtr-locker.mjs stays pure: declarations + machine probes.
//
// Ownership scopes: a tool is owned by its declarant (locker-add) or by
// the organization (locker-add-org). Org tools are four-eyes by default - they land
// 'pending-approval' until master/owner activates them. Taking a tool
// out is a standing authorization (locker-use) plus a live checkout
// record; secret MATERIALIZATION (decrypt, 2FA) remains the later gate.
// Requests are auditable objects routed to the requesting project's
// admins: pending | fulfilled | refused.

import { randomBytes } from 'node:crypto';
import { CAPABILITIES } from './qtr-locker.mjs';
import { SLUG_PATTERN } from './qtr-identity.mjs';
import {
  verifySession, canDo, isTop, isAdminFor, saveTree, treeAudit, consumeActionCode,
} from './qtr-tree.mjs';

function fail(message) {
  throw new Error(`qtr-locker-gov: ${message}`);
}

export function lockerOf(tree) {
  if (!tree.locker) tree.locker = { tools: {}, requests: {} };
  if (!tree.locker.tools) tree.locker.tools = {};
  if (!tree.locker.requests) tree.locker.requests = {};
  return tree.locker;
}

function validateNewTool({ tool_id, capability, note = '' }) {
  if (typeof tool_id !== 'string' || !SLUG_PATTERN.test(tool_id))
    fail(`invalid tool_id '${tool_id}'`);
  if (!CAPABILITIES.includes(capability))
    fail(`unknown capability '${capability}'`);
  if (typeof note !== 'string' || note.length > 500) fail('bad note');
  return { tool_id, capability, note };
}

// ---- declaration ------------------------------------------------------------

// Add a tool for yourself (org: false, needs locker-add) or the org
// (org: true, needs locker-add-org -> pending-approval until master/owner
// activates). Self tools are active immediately and only the owner can
// check them out; org tools require locker-use on a matching project.
export function declareLockerTool(tree, root, actorToken, { tool_id, capability, note = '', org = false }) {
  const { user: actor } = verifySession(tree, actorToken);
  const fields = validateNewTool({ tool_id, capability, note });
  const locker = lockerOf(tree);
  const existing = locker.tools[tool_id];
  if (existing && existing.status !== 'refused')
    fail(`tool '${tool_id}' already declared`);
  if (org && !canDo(actor, 'locker-add-org', '*') && !isTop(actor))
    fail('locker-add-org capability required to declare org tools');
  if (!org && !canDo(actor, 'locker-add', '*') && !isTop(actor))
    fail('locker-add capability required to declare tools');
  locker.tools[tool_id] = {
    ...fields,
    owner: org ? 'org' : actor.user_id,
    status: org ? 'pending-approval' : 'active',
    declared_by: actor.user_id,
    declared_at: new Date().toISOString(),
    approved_by: null,
    checkouts: {},
  };
  saveTree(tree, root);
  treeAudit(root, {
    actor: actor.user_id,
    action: org ? 'tool-declared-org' : 'tool-declared',
    target: tool_id,
  });
  return locker.tools[tool_id];
}

// No downgrade based on headcount: owners must explicitly opt in, and a
// second privileged account (even locked) rules out individual approval.
export function individualOwner(tree, actor) {
  return actor.kind === 'human' && actor.clearance === 'owner' && actor.user_id === tree.admin_id
    && !Object.values(tree.users).some((u) => u.user_id !== tree.admin_id && isTop(u) && u.status !== 'removed');
}

export function decideLockerTool(tree, root, actorToken, { tool_id, approve = false, reason = '', confirm_self = false, action_code }) {
  const { user: actor } = verifySession(tree, actorToken);
  if (!isTop(actor) || actor.kind !== 'human') fail('human master/owner clearance required to approve org tools');
  const t = lockerOf(tree).tools[tool_id];
  if (!t) fail(`no tool '${tool_id}'`);
  if (t.status !== 'pending-approval') fail(`tool '${tool_id}' is not pending approval`);
  const self = t.declared_by === actor.user_id;
  if (self) {
    if (tree.locker.approval_mode !== 'individual' || !individualOwner(tree, actor) || confirm_self !== true)
      fail('declarant cannot approve their own org tool - four-eyes required');
    consumeActionCode(actor, action_code);
    t.approval_mode = 'individual';
  }
  t.status = approve ? 'active' : 'refused';
  t.approved_by = actor.user_id;
  t.decided_at = new Date().toISOString();
  if (reason) t.decision_reason = reason;
  saveTree(tree, root);
  treeAudit(root, {
    actor: actor.user_id,
    action: approve ? (self ? 'tool-approved-individual' : 'tool-approved') : 'tool-refused',
    target: tool_id,
  });
  return t;
}

// ---- checkout (take out) ------------------------------------------------------

// Take a tool out for a project. Org tools: locker-use cap (or project
// admin/top) + the tool must be active + the project must either declare
// it or the holder can attach it ad hoc. Self tools: the owner only.
export function checkoutTool(tree, root, actorToken, { tool_id, project_id }) {
  const { user: actor } = verifySession(tree, actorToken);
  const t = lockerOf(tree).tools[tool_id];
  if (!t) fail(`no tool '${tool_id}'`);
  if (t.status !== 'active') fail(`tool '${tool_id}' is ${t.status}`);
  const self = t.owner === actor.user_id;
  if (!self) {
    if (t.owner !== 'org') fail(`tool '${tool_id}' is private to '${t.owner}'`);
    if (!canDo(actor, 'locker-use', project_id)
      && !isAdminFor(actor, project_id) && !isTop(actor))
      fail('locker-use capability or project admin required to check out org tools');
    if (!actor.assigned.includes(project_id))
      fail(`not assigned to project '${project_id}'`);
  }
  if (t.checkouts[actor.user_id]) fail(`you already hold '${tool_id}'`);
  t.checkouts[actor.user_id] = {
    project_id: self ? (project_id || null) : project_id,
    at: new Date().toISOString(),
  };
  saveTree(tree, root);
  treeAudit(root, {
    actor: actor.user_id, action: 'tool-checkout', target: tool_id,
  });
  return t.checkouts[actor.user_id];
}

export function returnTool(tree, root, actorToken, { tool_id }) {
  const { user: actor } = verifySession(tree, actorToken);
  const t = lockerOf(tree).tools[tool_id];
  if (!t) fail(`no tool '${tool_id}'`);
  if (!t.checkouts[actor.user_id]) fail(`you do not hold '${tool_id}'`);
  delete t.checkouts[actor.user_id];
  saveTree(tree, root);
  treeAudit(root, {
    actor: actor.user_id, action: 'tool-return', target: tool_id,
  });
  return { returned: tool_id };
}

// ---- requests -------------------------------------------------------------------
// Requests route to the requesting project's admins (and locker-approve
// holders on that project; master/owner always). 'tool-requested' asks
// for an EXISTING locker tool; 'new-tool-requested' proposes a tool that
// doesn't exist - a locker-add/add-org holder mints it, then fulfills.
export function requestTool(tree, root, actorToken, { tool_id = null, capability = null, project_id, comment = '', note = '' }) {
  const { user: actor } = verifySession(tree, actorToken);
  if (!project_id || !tree.projects[project_id]) fail(`unknown project '${project_id}'`);
  if (!actor.assigned.includes(project_id) && !isAdminFor(actor, project_id) && !isTop(actor))
    fail('only project members can request tools for a project');
  const locker = lockerOf(tree);
  const exists = tool_id && locker.tools[tool_id] && locker.tools[tool_id].status !== 'refused';
  if (tool_id && !SLUG_PATTERN.test(tool_id)) fail(`invalid tool_id '${tool_id}'`);
  if (!tool_id) {
    if (!capability || !CAPABILITIES.includes(capability))
      fail('new tool requests need a valid capability');
    if (!note) fail('new tool requests need a note describing the tool');
  }
  const request_id = `req_${randomBytes(8).toString('hex')}`;
  locker.requests[request_id] = {
    request_id,
    kind: exists ? 'tool-requested' : 'new-tool-requested',
    tool_id: tool_id || null,
    capability: capability || (exists ? locker.tools[tool_id].capability : null),
    note, project_id,
    requester: actor.user_id,
    comment: String(comment || ''),
    status: 'pending',
    created_at: new Date().toISOString(),
    decided_by: null, decided_at: null, decision_reason: null,
  };
  saveTree(tree, root);
  treeAudit(root, {
    actor: actor.user_id,
    action: exists ? 'tool-requested' : 'new-tool-requested',
    target: tool_id || request_id,
  });
  return locker.requests[request_id];
}

// A project admin (or locker-approve holder on the project, or top)
// fulfills/refuses a request. Fulfillment of 'tool-requested' grants the
// requester locker-use context on that project by recording the decision;
// fulfillment of 'new-tool-requested' requires the tool to already exist
// and be active (it must have been minted by a locker-add holder).
export function decideToolRequest(tree, root, actorToken, { request_id, fulfill = false, reason = '', with_tool = null }) {
  const { user: actor } = verifySession(tree, actorToken);
  const locker = lockerOf(tree);
  const req = locker.requests[request_id];
  if (!req) fail(`no request '${request_id}'`);
  if (req.status !== 'pending') fail(`request '${request_id}' already ${req.status}`);
  if (!isAdminFor(actor, req.project_id)
    && !canDo(actor, 'locker-approve', req.project_id)
    && !isTop(actor))
    fail('project admin or locker-approve required to decide tool requests');
  if (req.requester === actor.user_id)
    fail('requester cannot decide their own request');
  if (fulfill) {
    // new-tool requests carry no tool_id until a locker-add holder mints
    // one; the decider names the minted tool that satisfies the request.
    if (req.kind === 'new-tool-requested' && !req.tool_id) {
      if (!with_tool) fail('new-tool fulfillment needs --with-tool <minted-tool-id>');
      req.tool_id = with_tool;
    }
    const t = req.tool_id && locker.tools[req.tool_id];
    if (!t || t.status !== 'active')
      fail(`cannot fulfill - tool '${req.tool_id}' is not active in the locker`);
    req.status = 'fulfilled';
  } else req.status = 'refused';
  req.decided_by = actor.user_id;
  req.decided_at = new Date().toISOString();
  req.decision_reason = String(reason || '');
  saveTree(tree, root);
  treeAudit(root, {
    actor: actor.user_id,
    action: fulfill ? 'tool-request-fulfilled' : 'tool-request-refused',
    target: request_id,
  });
  return req;
}

// ---- views ----------------------------------------------------------------------
// Project admins see requests for their projects; members see their own.
export function listLocker(tree, root, actorToken, { project_id = null } = {}) {
  const { user: actor } = verifySession(tree, actorToken);
  const locker = lockerOf(tree);
  const tools = Object.values(locker.tools)
    .filter((t) => t.status !== 'refused')
    .map((t) => ({
      tool_id: t.tool_id, capability: t.capability, owner: t.owner,
      status: t.status, held_by: Object.keys(t.checkouts),
      held_by_me: Boolean(t.checkouts[actor.user_id]),
      note: (t.owner === actor.user_id || t.owner === 'org' || isTop(actor)) ? t.note : undefined,
    }));
  const requests = Object.values(locker.requests).filter((r) => {
    if (isTop(actor)) return true;
    if (isAdminFor(actor, r.project_id) || canDo(actor, 'locker-approve', r.project_id)) return true;
    return r.requester === actor.user_id;
  });
  const pending = requests.filter((r) => r.status === 'pending'
    && (!project_id || r.project_id === project_id));
  return {
    tools,
    requests: project_id ? requests.filter((r) => r.project_id === project_id) : requests,
    pending_my_review: pending.filter((r) =>
      isAdminFor(actor, r.project_id) || canDo(actor, 'locker-approve', r.project_id) || isTop(actor)),
  };
}

// ---- schema ---------------------------------------------------------------------
// loadTree migration adds tree.locker = {tools:{}, requests:{}} for
// tree/1.0->2.0 (see qtr-tree.mjs migrateTreeV2). This guard also
// protects older in-flight trees loaded by long-running servers.
export function ensureLockerSchema(tree) { lockerOf(tree); return tree; }
