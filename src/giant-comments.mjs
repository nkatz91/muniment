// giant-comments.mjs - hand-in comments + moderation queue, interface v1.
// Humans (and agents) attach context when they hand in work: a comment,
// questions, tool requests. Comments route to THAT PROJECT's admins until
// a human verdict marks them:
//   pending-review  commenter + project admins + top only (default)
//   display         visible to project members
//   edited          rendered text replaced; ORIGINAL preserved and the
//                   record is marked edited-by-admin (append-only truth)
//   sensitive       commenter + project admins + top only, flagged as
//                   containing sensitive material
// Records live per-project at <canonical_root>/state/comments.json so a
// traveler carries its own comment history; moderation decisions are
// audited through the org's signed audit chain.

import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import {
  verifySession, isAdminFor, isTop, canDo, treeAudit,
} from './giant-tree.mjs';

function fail(message) {
  throw new Error(`giant-comments: ${message}`);
}

export const COMMENT_VERDICTS = ['display', 'edit', 'sensitive'];

function projectRoot(tree, project_id) {
  const proj = tree.projects[project_id];
  if (!proj) fail(`unknown project '${project_id}'`);
  return proj.canonical_root;
}

function loadComments(dir) {
  const p = join(dir, 'state', 'comments.json');
  if (!existsSync(p)) return { schema: 'comments/1.0', comments: {} };
  return JSON.parse(readFileSync(p, 'utf8'));
}

function saveComments(dir, data) {
  const p = join(dir, 'state', 'comments.json');
  mkdirSync(join(dir, 'state'), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, p);
}

function isMember(tree, user, project_id) {
  return (user.assigned || []).includes(project_id)
    || isAdminFor(user, project_id) || isTop(user);
}

function canModerate(user, project_id) {
  return isAdminFor(user, project_id)
    || canDo(user, 'locker-approve', project_id) || isTop(user);
}

// ---- create -------------------------------------------------------------------

// Attach a hand-in comment to a task (or free-standing with task_id:null).
// questions[] and tool_requests[] ride along; the caller composes real
// locker.requestTool entries for tool_requests it wants fulfilled.
export function addComment(tree, orgRoot, actorToken, {
  project_id, task_id = null, text = '', questions = [], tool_requests = [],
}) {
  const { user: actor } = verifySession(tree, actorToken);
  const proj = tree.projects[project_id];
  if (!proj) fail(`unknown project '${project_id}'`);
  if (!isMember(tree, actor, project_id))
    fail(`only members of '${project_id}' can comment`);
  if (!text && !questions.length && !tool_requests.length)
    fail('comment needs text, questions, or tool_requests');
  const dir = projectRoot(tree, project_id);
  const data = loadComments(dir);
  const comment_id = `c_${randomBytes(8).toString('hex')}`;
  data.comments[comment_id] = {
    comment_id, project_id, task_id,
    author: actor.user_id,
    text: String(text || ''),
    questions: (questions || []).map(String),
    tool_requests: (tool_requests || []).map((r) => ({
      tool_id: r.tool_id || null, capability: r.capability || null,
      note: String(r.note || ''),
    })),
    status: 'pending-review',
    created_at: new Date().toISOString(),
    moderated_by: null, moderated_at: null,
    edited_text: null, edited_by: null,
  };
  saveComments(dir, data);
  treeAudit(orgRoot, {
    actor: actor.user_id, action: 'comment-posted',
    target: `${project_id}:${comment_id}`,
  });
  return data.comments[comment_id];
}

// ---- moderation -----------------------------------------------------------------

// verdict: 'display' | 'edit' | 'sensitive'. 'edit' requires edited_text;
// the original is always preserved and the record shows it was edited.
export function moderateComment(tree, orgRoot, actorToken, {
  project_id, comment_id, verdict, edited_text = null,
}) {
  const { user: actor } = verifySession(tree, actorToken);
  if (!canModerate(actor, project_id))
    fail('project admin required to moderate comments');
  if (!COMMENT_VERDICTS.includes(verdict)) fail(`bad verdict '${verdict}'`);
  if (verdict === 'edit' && !edited_text)
    fail("verdict 'edit' needs edited_text");
  const dir = projectRoot(tree, project_id);
  const data = loadComments(dir);
  const c = data.comments[comment_id];
  if (!c) fail(`no comment '${comment_id}'`);
  c.status = verdict === 'edit' ? 'edited' : verdict === 'display' ? 'display' : 'sensitive';
  c.moderated_by = actor.user_id;
  c.moderated_at = new Date().toISOString();
  if (c.status === 'edited') {
    c.edited_text = String(edited_text);
    c.edited_by = actor.user_id;
  }
  saveComments(dir, data);
  treeAudit(orgRoot, {
    actor: actor.user_id, action: `comment-${c.status}`,
    target: `${project_id}:${comment_id}`,
  });
  return c;
}

// ---- views ----------------------------------------------------------------------

// Members see 'display'/'edited'; the commenter always sees their own;
// admins + top see everything including pending-review and sensitive.
export function listComments(tree, orgRoot, actorToken, { project_id, task_id = null } = {}) {
  const { user: actor } = verifySession(tree, actorToken);
  const proj = tree.projects[project_id];
  if (!proj) fail(`unknown project '${project_id}'`);
  if (!isMember(tree, actor, project_id))
    fail(`not a member of '${project_id}'`);
  const data = loadComments(projectRoot(tree, project_id));
  const out = [];
  for (const c of Object.values(data.comments)) {
    if (task_id && c.task_id !== task_id) continue;
    const admin = canModerate(actor, project_id);
    const mine = c.author === actor.user_id;
    if (!admin && !mine && c.status !== 'display' && c.status !== 'edited') continue;
    const item = {
      comment_id: c.comment_id, task_id: c.task_id, author: c.author,
      status: c.status, created_at: c.created_at,
      questions: c.questions, tool_requests: c.tool_requests,
      moderated_by: (admin || mine) ? c.moderated_by : undefined,
    };
    if (c.status === 'edited') {
      item.text = c.edited_text;
      item.edited_by_admin = c.edited_by;
      if (admin || mine) item.original_text = c.text;
    } else {
      item.text = c.text;
    }
    out.push(item);
  }
  return out;
}

// The moderation queue: pending-review comments on projects the actor
// administers (or all, for top).
export function moderationQueue(tree, orgRoot, actorToken) {
  const { user: actor } = verifySession(tree, actorToken);
  const queue = [];
  for (const [project_id, proj] of Object.entries(tree.projects)) {
    if (!canModerate(actor, project_id)) continue;
    const data = loadComments(proj.canonical_root);
    for (const c of Object.values(data.comments)) {
      // shared canonical_roots (e.g. init-state monorepos) hold comments
      // for several projects in one file - filter by project, not file.
      if (c.project_id === project_id && c.status === 'pending-review') queue.push(c);
    }
  }
  return queue;
}
