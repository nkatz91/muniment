import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createTree, saveTree, loadTree, addUser, authenticate,
  registerTreeProject, assignProject, grantCap, classifyAction,
} from '../src/giant-tree.mjs';
import { readChangelog, downloadChangelog, setRetention, sweepRetention } from '../src/giant-changelog.mjs';
import { addComment } from '../src/giant-comments.mjs';
import { verifyAudit } from '../src/giant-audit.mjs';
import { checkout } from '../src/giant-tree.mjs';

const APW = 'admin-' + 'pw-123';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'giant-changelog-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  const tree = createTree({ adminId: 'nate', adminPassword: APW });
  addUser(tree, { user_id: 'worker', kind: 'human', password: 'w-pw', clearance: 'viewer' });
  addUser(tree, { user_id: 'auditor', kind: 'human', password: 'a-pw', clearance: 'viewer' });
  registerTreeProject(tree, dir, { project_id: 'proj-a', canonical_root: dir, required_clearance: 'operator' });
  saveTree(tree, dir);
  return {
    dir,
    tree: () => loadTree(dir),
    oTok: authenticate(loadTree(dir), dir, { user_id: 'nate', password: APW }),
    wTok: authenticate(loadTree(dir), dir, { user_id: 'worker', password: 'w-pw' }),
    aTok: authenticate(loadTree(dir), dir, { user_id: 'auditor', password: 'a-pw' }),
  };
}

test('error-class entries auto-classify restricted+sensitive; chain still verifies', () => {
  const { dir, tree, oTok, wTok } = setup();
  try {
    // denied checkout writes a restricted security-class entry
    assert.throws(() => checkout(tree(), dir, wTok, 'proj-a'), /access denied/);
    const { entries } = readChangelog(tree(), dir, oTok);
    const denied = entries.filter((e) => e.action === 'checkout-denied');
    assert.ok(denied.length >= 1);
    assert.equal(denied[0].visibility, 'restricted');
    assert.equal(denied[0].sensitive, 'security');
    // classification helper itself
    assert.deepEqual(classifyAction('remove-user'), { visibility: 'restricted', sensitive: 'employee-records' });
    assert.deepEqual(classifyAction('invite-issued'), { visibility: 'public', sensitive: null });
    // the full chain still verifies - flags don't break entryHash
    assert.ok(verifyAudit(join(dir, 'state', 'audit.jsonl')).ok);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('restricted lane gated: viewer sees markers, view-changelog sees detail', () => {
  const { dir, tree, oTok, wTok, aTok } = setup();
  try {
    assert.throws(() => checkout(tree(), dir, wTok, 'proj-a'), /access denied/);
    // plain viewer: restricted content masked
    const v = readChangelog(tree(), dir, wTok);
    assert.equal(v.restricted_access, false);
    const masked = v.entries.find((e) => e.visibility === 'restricted');
    assert.equal(masked.detail, '(restricted - view-changelog capability required)');
    assert.equal(masked.actor, undefined);
    // auditor with a scoped grant on proj-a still does NOT see the org lane
    grantCap(tree(), dir, oTok, { user_id: 'auditor', cap: 'view-changelog', scope: 'proj-a' });
    const vScoped = readChangelog(tree(), dir, aTok);
    assert.equal(vScoped.restricted_access, false);
    // global grant reveals restricted detail
    grantCap(tree(), dir, oTok, { user_id: 'auditor', cap: 'view-changelog' });
    const vFull = readChangelog(tree(), dir, aTok);
    assert.equal(vFull.restricted_access, true);
    assert.ok(vFull.entries.some((e) => e.action === 'checkout-denied' && e.actor === 'worker'));
    // download writes the caller's view and audits itself
    const out = join(dir, 'exported-changelog.json');
    const dl = downloadChangelog(tree(), dir, aTok, out);
    assert.equal(dl.restricted_access, true);
    const disk = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(disk.schema, 'changelog-export/1.0');
    assert.ok(disk.entries.length > 0);
    assert.ok(verifyAudit(join(dir, 'state', 'audit.jsonl')).ok);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('retention sweep tombstones expired sensitive comments, keeps shell', () => {
  const { dir, tree, oTok, wTok } = setup();
  try {
    assignProject(tree(), dir, oTok, { user_id: 'worker', project_id: 'proj-a' });
    const c = addComment(tree(), dir, wTok, { project_id: 'proj-a', text: 'confidential performance note' });
    // mark sensitive via the moderation path shape directly
    const cp = join(dir, 'state', 'comments.json');
    const data = JSON.parse(readFileSync(cp, 'utf8'));
    data.comments[c.comment_id].status = 'sensitive';
    data.comments[c.comment_id].created_at = new Date(Date.now() - 800 * 86400000).toISOString(); // ~2.2y ago
    writeFileSync(cp, JSON.stringify(data));
    // default employee-records retention is 2y -> sweep with a future 'now'
    const res = sweepRetention(tree(), dir, oTok, { at: Date.now() });
    assert.equal(res.swept.length, 1);
    const after = JSON.parse(readFileSync(cp, 'utf8')).comments[c.comment_id];
    assert.equal(after.text, '[tombstoned: retention employee-records]');
    assert.ok(after.original_text_hash);
    assert.equal(after.author, 'worker'); // metadata shell kept
    // a worker cannot set or sweep retention
    assert.throws(
      () => setRetention(tree(), dir, wTok, { sensitive_class: 'security', days: 30 }),
      /required/,
    );
    // owner sets a custom class retention
    const r = setRetention(tree(), dir, oTok, { sensitive_class: 'security', days: 90 });
    assert.equal(r.security.days, 90);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('self lane: viewer sees their own restricted records in full', () => {
  const { dir, tree, wTok, aTok } = setup();
  try {
    // worker triggers a restricted security-class entry
    assert.throws(() => checkout(tree(), dir, wTok, 'proj-a'), /access denied/);
    // org lane masks it for the worker (no view-changelog cap)
    const orgView = readChangelog(tree(), dir, wTok);
    const masked = orgView.entries.find((e) => e.visibility === 'restricted');
    assert.equal(masked.detail, '(restricted - view-changelog capability required)');
    // self lane: only worker's own entries, restricted shown in full
    const self = readChangelog(tree(), dir, wTok, { lane: 'self' });
    const own = self.entries.find((e) => e.action === 'checkout-denied');
    assert.ok(own);
    assert.equal(own.actor, 'worker');           // detail, not a marker
    assert.equal(own.visibility, 'restricted');
    // no other actors' entries leak into the lane
    assert.ok(self.entries.every((e) => !e.actor || e.actor === 'worker'));
    // another user's self-lane doesn't contain worker's record
    const other = readChangelog(tree(), dir, aTok, { lane: 'self' });
    assert.ok(!other.entries.some((e) => e.actor === 'worker'));
    // substring regression: 'worker' must NOT match target/actor 'coworker'
    const t2 = tree();
    addUser(t2, { user_id: 'coworker', kind: 'human', password: 'c-pw', clearance: 'viewer' });
    saveTree(t2, dir);
    const cwTok = authenticate(loadTree(dir), dir, { user_id: 'coworker', password: 'c-pw' });
    assert.throws(() => checkout(tree(), dir, cwTok, 'proj-a'), /access denied/);
    const self2 = readChangelog(tree(), dir, wTok, { lane: 'self' });
    assert.ok(!self2.entries.some((e) => e.actor === 'coworker'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('sweep extends to heartbeats (telemetry) and manager comments', () => {
  const { dir, tree, oTok } = setup();
  try {
    // old heartbeat records in a project's telemetry file
    const hb = join(dir, 'state', 'heartbeats.jsonl');
    writeFileSync(hb, [
      JSON.stringify({ user_id: 'worker', project_id: 'proj-a', task_id: null, at: new Date(Date.now() - 100 * 86400000).toISOString() }),
      JSON.stringify({ user_id: 'worker', project_id: 'proj-a', task_id: null, at: new Date().toISOString() }),
    ].join('\n') + '\n');
    // old manager comment in state/perf.json
    const pp = join(dir, 'state', 'perf.json');
    writeFileSync(pp, JSON.stringify({ subjects: { worker: { comments: [
      { by: 'mgr', text: 'annual review note', at: new Date(Date.now() - 800 * 86400000).toISOString(), sensitive: 'employee-records' },
    ] } } }));
    const res = sweepRetention(tree(), dir, oTok, {});
    assert.ok(res.swept.length >= 2);
    // stale heartbeat dropped, fresh kept
    const kept = readFileSync(hb, 'utf8').trim().split('\n');
    assert.equal(kept.length, 1);
    // manager comment tombstoned, shell kept
    const c = JSON.parse(readFileSync(pp, 'utf8')).subjects.worker.comments[0];
    assert.equal(c.text, '[tombstoned: retention employee-records]');
    assert.ok(c.original_text_hash);
    assert.equal(c.by, 'mgr');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
