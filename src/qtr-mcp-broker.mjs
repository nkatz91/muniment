// Dashboard side of MCP reads: the owner approves one workspace code for one
// enrolled project, in memory, for at most ten minutes.
import { createHash } from 'node:crypto';
import { statSync, realpathSync } from 'node:fs';
import { localRoot, pairingCode } from './qtr-mcp-pair.mjs';
import { readEnrolledContext } from './qtr-mcp.mjs';
import { consumeActionCode, saveTree, treeAudit, withAccountLock, loadTree } from './qtr-tree.mjs';

const deny = () => { throw new Error('Workspace connection unavailable'); };
const hash = (token) => createHash('sha256').update(token).digest('hex');

// Another project's unusable path cannot name this folder.
function sameFolder(path, folder) {
  try { return localRoot(path) === folder; } catch { return false; }
}

function enrollment(tree, user, pid) {
  const p = Object.hasOwn(tree.projects, pid) && tree.projects[pid];
  if (!p || p.project_id !== pid || p.lifecycle !== 'active' || p.state !== 'available' || user?.kind !== 'human'
      || user.status !== 'active' || user.clearance !== 'owner' || user.user_id !== tree.admin_id
      || (p.require_2fa && !user.two_factor)) deny();
  const folder = localRoot(p.canonical_root);
  if (realpathSync(folder) !== folder
      || Object.values(tree.projects).some((other) => other !== p && sameFolder(other.canonical_root, folder))) deny();
  const s = statSync(folder, { bigint: true });
  if (!s.isDirectory()) deny();
  return { folder, identity: JSON.stringify([pid, folder, p.registered_at, String(s.dev), String(s.ino), !!p.require_2fa, !!user.two_factor]) };
}

export function mcpBroker(root, now = Date.now) {
  const grants = new Map();
  // Codes waiting for the owner: memory only, short-lived and capped.
  const pending = new Map();
  function prune() {
    for (const map of [pending, grants]) for (const [id, item] of map) if (item.expires <= now()) map.delete(id);
  }
  function manage(token, body) {
    prune();
    return withAccountLock(root, token, (tree, actor) => {
      // Never keep the bearer token itself.
      const session = hash(token);
      if (body.action === 'signout') {
        for (const [id, g] of grants) if (g.session === session) grants.delete(id);
        return { ok: true };
      }
      const pid = body.project_id;
      if (typeof pid !== 'string' || actor.kind !== 'human' || actor.clearance !== 'owner' || actor.user_id !== tree.admin_id
          || !Object.hasOwn(tree.projects, pid)) deny();
      if (body.action === 'revoke') {
        grants.delete(pid);
        treeAudit(root, { actor: actor.user_id, action: 'mcp-revoke', target: pid });
        return { ok: true };
      }
      const { folder, identity } = enrollment(tree, actor, pid);
      const matches = (code) => pending.has(code) && pairingCode(pending.get(code).key, folder) === code;
      if (body.action === 'pending') return { ok: true, codes: [...pending.keys()].filter(matches) };
      if (body.action !== 'approve' || typeof body.code !== 'string' || !matches(body.code)) deny();
      const expires = Math.min(now() + 10 * 60 * 1000, Date.parse(tree.sessions[session].expires_at));
      if (!(expires > now())) deny();
      if (actor.two_factor) {
        consumeActionCode(actor, body.second_factor);
        saveTree(tree, root);
      }
      treeAudit(root, { actor: actor.user_id, action: 'mcp-approve', target: pid });
      pending.delete(body.code);
      for (const [id, g] of grants) if (g.code === body.code) grants.delete(id);
      grants.set(pid, { session, identity, code: body.code, expires, owner: actor.user_id });
      return { ok: true, expires_at: new Date(expires).toISOString() };
    });
  }
  function read(body) {
    const { key, code, name } = body;
    if (Object.keys(body).length !== 3 || typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)
        || typeof code !== 'string' || !/^[a-f0-9]{24}$/.test(code)
        || !['quittary_discover', 'quittary_resume', 'quittary_decisions', 'quittary_evaluate_project'].includes(name)) deny();
    prune();
    const match = [...grants].find(([, g]) => g.code === code);
    // Nothing on disk is read for a code the owner has not approved.
    if (!match) {
      if (!pending.has(code)) {
        if (pending.size >= 32) pending.delete(pending.keys().next().value);
        pending.set(code, { key, expires: now() + 2 * 60 * 1000 });
      }
      return { approvalRequired: true };
    }
    const [pid, g] = match;
    const tree = loadTree(root), session = tree.sessions[g.session];
    if (session?.user_id !== g.owner || !(Date.parse(session.expires_at) > now())) {
      grants.delete(pid);
      deny();
    }
    const { folder, identity } = enrollment(tree, tree.users[g.owner], pid);
    if (identity !== g.identity || pairingCode(key, folder) !== code) deny();
    const response = readEnrolledContext(folder, pid, name);
    treeAudit(root, { actor: g.owner, action: 'mcp-read', target: `${pid}:${name}` });
    return response;
  }
  return { manage, read };
}
