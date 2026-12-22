// giant-changelog.mjs - changelog ACL: filtered views over the signed
// audit chain, cap-gated downloads, and configurable retention classes.
//
// Visibility filters PRESENTATION ONLY - the hash chain on disk is
// complete and ig-verify always sees it. Entries carry:
//   visibility: 'public' | 'restricted'   (auto-classified at append)
//   sensitive:  null | 'employee-records' | 'security' | 'administration'
//
// Retention applies to RECORDS (comments, flagged logs) not the audit
// chain itself - the chain is the integrity object; records it points at
// expire. Sweeping tombstones record content while keeping the metadata
// shell (ids, dates, class) so history remains auditable.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { readAudit } from './giant-audit.mjs';
import {
  verifySession, isAdminFor, isTop, canDo, saveTree, treeAudit,
} from './giant-tree.mjs';

function fail(message) {
  throw new Error(`giant-changelog: ${message}`);
}

export const SENSITIVE_CLASSES = ['employee-records', 'security', 'administration'];
export const DEFAULT_RETENTION_DAYS = { 'employee-records': 365 * 2, security: 365, administration: 365 * 3 };

function auditPath(root) { return join(root, 'state', 'audit.jsonl'); }

// Who may see restricted entries: a global view-changelog grant (project-
// scoped grants do NOT reveal the org-wide restricted lane), anyone with
// admin reach (admin_scope), or top.
function seesRestricted(user) {
  return isTop(user)
    || (Array.isArray(user.admin_scope) && user.admin_scope.length > 0)
    || canDo(user, 'view-changelog', '*');
}

// Filtered view. Restricted entries render as a marker line to
// non-entitled callers - the entry's existence is visible, its detail
// is not. (Existence isn't the secret; content is.)
export function readChangelog(tree, root, actorToken, { limit = 200 } = {}) {
  const { user: actor } = verifySession(tree, actorToken);
  const { entries } = readAudit(auditPath(root));
  const full = seesRestricted(actor);
  const view = entries.slice(-limit).map((e) => {
    const restricted = e.visibility === 'restricted';
    if (restricted && !full) {
      return {
        seq: e.seq, ts: e.ts, visibility: 'restricted',
        detail: '(restricted - view-changelog capability required)',
      };
    }
    return {
      seq: e.seq, ts: e.ts, actor: e.actor, action: e.action,
      target: e.target, visibility: e.visibility || 'public',
      sensitive: e.sensitive || null,
      signed: Boolean(e.sig),
    };
  });
  return {
    restricted_access: full,
    entries: view,
    total: entries.length,
    classes: SENSITIVE_CLASSES,
  };
}

// Cap-gated download: writes the caller's FILTERED view to a file and
// audits the download itself. view-changelog holders get the full chain;
// others get their public view (also useful - it's the shareable log).
export function downloadChangelog(tree, root, actorToken, outPath) {
  const { user: actor } = verifySession(tree, actorToken);
  const view = readChangelog(tree, root, actorToken, { limit: 100000 });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify({
    schema: 'changelog-export/1.0',
    exported_at: new Date().toISOString(),
    exported_by: actor.user_id,
    restricted_access: view.restricted_access,
    entries: view.entries,
  }, null, 2));
  treeAudit(root, {
    actor: actor.user_id, action: 'changelog-download',
    target: `${outPath} (${view.entries.length} entries, restricted=${view.restricted_access})`,
  });
  return { written: outPath, entries: view.entries.length, restricted_access: view.restricted_access };
}

// ---- retention ------------------------------------------------------------------

// Per-class retention, admin-settable (manage-access or admin). Stored on
// the tree so it travels in exports as policy, not hard-coded law.
export function setRetention(tree, root, actorToken, { sensitive_class, days }) {
  const { user: actor } = verifySession(tree, actorToken);
  if (!isTop(actor) && !canDo(actor, 'manage-access', '*') && !(actor.admin_scope || []).length)
    fail('manage-access or admin required to set retention');
  if (!SENSITIVE_CLASSES.includes(sensitive_class)) fail(`bad class '${sensitive_class}'`);
  if (!Number.isInteger(days) || days < 1) fail('days must be a positive integer');
  if (!tree.retention) tree.retention = {};
  tree.retention[sensitive_class] = { days, set_by: actor.user_id, set_at: new Date().toISOString() };
  saveTree(tree, root);
  treeAudit(root, { actor: actor.user_id, action: 'retention-set', target: `${sensitive_class}:${days}d` });
  return tree.retention;
}

function retentionDays(tree, cls) {
  return (tree.retention && tree.retention[cls] && tree.retention[cls].days)
    || DEFAULT_RETENTION_DAYS[cls] || null;
}

// Sweep project comment records: 'sensitive' comments past their class
// retention get content-tombstoned - text/questions replaced, metadata
// kept, expired_at stamped. Display/edited comments carry no retention
// class and are kept (they're the shareable record).
export function sweepRetention(tree, root, actorToken, { at = Date.now() } = {}) {
  const { user: actor } = verifySession(tree, actorToken);
  if (!isTop(actor) && !canDo(actor, 'manage-access', '*'))
    fail('master/owner or manage-access required to sweep retention');
  const swept = [];
  for (const [project_id, proj] of Object.entries(tree.projects)) {
    const p = join(proj.canonical_root, 'state', 'comments.json');
    if (!existsSync(p)) continue;
    const data = JSON.parse(readFileSync(p, 'utf8'));
    let dirty = false;
    for (const c of Object.values(data.comments)) {
      if (c.status !== 'sensitive' || c.expired_at) continue;
      const days = retentionDays(tree, 'employee-records');
      if (days === null) continue;
      if (at - Date.parse(c.created_at) > days * 86400000) {
        c.original_text_hash = require_hash(c.text);
        c.text = '[tombstoned: retention employee-records]';
        c.questions = [];
        c.edited_text = null;
        c.expired_at = new Date(at).toISOString();
        dirty = true;
        swept.push(c.comment_id);
      }
    }
    if (dirty) writeFileSync(p, JSON.stringify(data, null, 2));
  }
  if (swept.length) {
    treeAudit(root, { actor: actor.user_id, action: 'retention-sweep', target: `${swept.length} records` });
  }
  return { swept };
}

function require_hash(s) { return createHash('sha256').update(String(s)).digest('hex'); }
