import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createTree, saveTree, loadTree, addUser, authenticate,
  registerTreeProject, assignProject,
} from '../src/giant-tree.mjs';
import {
  addComment, moderateComment, listComments, moderationQueue,
} from '../src/giant-comments.mjs';
import { verifyAudit } from '../src/giant-audit.mjs';

const APW = 'admin-' + 'pw-123';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'giant-comments-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  const tree = createTree({ adminId: 'nate', adminPassword: APW });
  addUser(tree, { user_id: 'worker', kind: 'human', password: 'w-pw', clearance: 'operator' });
  addUser(tree, { user_id: 'peer', kind: 'human', password: 'p-pw', clearance: 'operator' });
  addUser(tree, { user_id: 'boss', kind: 'human', password: 'b-pw', clearance: 'admin' });
  tree.users.boss.admin_scope = ['proj-a'];
  registerTreeProject(tree, dir, { project_id: 'proj-a', canonical_root: dir });
  assignProject(tree, dir,
    authenticate(tree, dir, { user_id: 'nate', password: APW }),
    { user_id: 'worker', project_id: 'proj-a' });
  assignProject(tree, dir,
    authenticate(tree, dir, { user_id: 'nate', password: APW }),
    { user_id: 'peer', project_id: 'proj-a' });
  saveTree(tree, dir);
  return {
    dir,
    tree: () => loadTree(dir),
    oTok: authenticate(loadTree(dir), dir, { user_id: 'nate', password: APW }),
    wTok: authenticate(loadTree(dir), dir, { user_id: 'worker', password: 'w-pw' }),
    pTok: authenticate(loadTree(dir), dir, { user_id: 'peer', password: 'p-pw' }),
    bTok: authenticate(loadTree(dir), dir, { user_id: 'boss', password: 'b-pw' }),
  };
}

test('comment lifecycle: pending -> display, with member/admin visibility', () => {
  const { dir, tree, oTok, wTok, pTok, bTok } = setup();
  try {
    const c = addComment(tree(), dir, wTok, {
      project_id: 'proj-a', task_id: 'task-1',
      text: 'handed off the migration script', questions: ['does prod get a dry run?'],
    });
    assert.equal(c.status, 'pending-review');
    // peer (member, not admin) cannot see a pending comment
    assert.equal(listComments(tree(), dir, pTok, { project_id: 'proj-a' }).length, 0);
    // author sees their own
    assert.equal(listComments(tree(), dir, wTok, { project_id: 'proj-a' }).length, 1);
    // project admin sees it in the queue
    const q = moderationQueue(tree(), dir, bTok);
    assert.equal(q.length, 1);
    assert.equal(q[0].comment_id, c.comment_id);
    // non-admin cannot moderate
    assert.throws(
      () => moderateComment(tree(), dir, pTok, { project_id: 'proj-a', comment_id: c.comment_id, verdict: 'display' }),
      /project admin required/,
    );
    // admin marks display -> members see it
    moderateComment(tree(), dir, bTok, { project_id: 'proj-a', comment_id: c.comment_id, verdict: 'display' });
    const peerView = listComments(tree(), dir, pTok, { project_id: 'proj-a' });
    assert.equal(peerView.length, 1);
    assert.equal(peerView[0].status, 'display');
    assert.deepEqual(peerView[0].questions, ['does prod get a dry run?']);
    assert.ok(verifyAudit(join(dir, 'state', 'audit.jsonl')).ok);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('edit verdict preserves original, marks edited-by-admin', () => {
  const { dir, tree, wTok, pTok, bTok } = setup();
  try {
    const c = addComment(tree(), dir, wTok, {
      project_id: 'proj-a', text: 'the vendor call went badly - legal is involved',
    });
    assert.throws(
      () => moderateComment(tree(), dir, bTok, { project_id: 'proj-a', comment_id: c.comment_id, verdict: 'edit' }),
      /needs edited_text/,
    );
    const m = moderateComment(tree(), dir, bTok, {
      project_id: 'proj-a', comment_id: c.comment_id,
      verdict: 'edit', edited_text: 'the vendor call is under review',
    });
    assert.equal(m.status, 'edited');
    // member sees edited text + marker, NOT the original
    const peerView = listComments(tree(), dir, pTok, { project_id: 'proj-a' })[0];
    assert.equal(peerView.text, 'the vendor call is under review');
    assert.equal(peerView.edited_by_admin, 'boss');
    assert.equal(peerView.original_text, undefined);
    // author (and admin) still sees the preserved original
    const authorView = listComments(tree(), dir, wTok, { project_id: 'proj-a' })[0];
    assert.equal(authorView.original_text, 'the vendor call went badly - legal is involved');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('sensitive verdict hides from members, stays admin+author visible', () => {
  const { dir, tree, wTok, pTok, bTok } = setup();
  try {
    const c = addComment(tree(), dir, wTok, {
      project_id: 'proj-a', text: 'I think prod creds were leaked in the log',
    });
    moderateComment(tree(), dir, bTok, { project_id: 'proj-a', comment_id: c.comment_id, verdict: 'sensitive' });
    assert.equal(listComments(tree(), dir, pTok, { project_id: 'proj-a' }).length, 0);
    assert.equal(listComments(tree(), dir, wTok, { project_id: 'proj-a' }).length, 1);
    assert.equal(listComments(tree(), dir, bTok, { project_id: 'proj-a' }).length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('non-members cannot comment or list; empty comments refused', () => {
  const { dir, tree, oTok, wTok, bTok } = setup();
  try {
    // stranger user not on the project
    const t = tree();
    addUser(t, { user_id: 'outsider', kind: 'human', password: 'o-pw', clearance: 'viewer' });
    saveTree(t, dir);
    const xTok = authenticate(loadTree(dir), dir, { user_id: 'outsider', password: 'o-pw' });
    assert.throws(
      () => addComment(tree(), dir, xTok, { project_id: 'proj-a', text: 'hi' }),
      /only members/,
    );
    assert.throws(
      () => listComments(tree(), dir, xTok, { project_id: 'proj-a' }),
      /not a member/,
    );
    // empty comment refused
    assert.throws(
      () => addComment(tree(), dir, wTok, { project_id: 'proj-a' }),
      /needs text, questions, or tool_requests/,
    );
    // boss's queue is scoped: proj-a only; a second project's comment
    // doesn't appear (boss is not its admin)
    registerTreeProject(tree(), dir, { project_id: 'proj-b', canonical_root: dir });
    assignProject(tree(), dir, oTok, { user_id: 'worker', project_id: 'proj-b' });
    addComment(tree(), dir, wTok, { project_id: 'proj-b', text: 'proj-b note' });
    assert.equal(moderationQueue(tree(), dir, bTok).length, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
