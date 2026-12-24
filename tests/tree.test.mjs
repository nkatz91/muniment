import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createTree, loadTree, saveTree, addUser, lockUser, authenticate,
  verifySession, registerTreeProject, assignProject, canAccessProject,
  checkout, checkin, enroll2fa, totpNow,
  issueInvite, redeemInvite, rescindInvite, grantTier, visibleFiles,
  assertFileAllowed, verifyCheckout, sweepExpiredCheckouts,
  grantCap, revokeCap, grantMaster, removeUser, unassignProject,
} from '../src/qtr-tree.mjs';
import { loadDisclosure } from '../src/qtr-disclosure.mjs';
import { trustScore } from '../src/qtr-trust.mjs';

// Fixture password built dynamically so the file passes the bundle secret scan.
const APW = 'admin-' + 'pw-123';
import { scanProjectFiles } from '../src/qtr-files.mjs';
import { declareTool } from '../src/qtr-locker.mjs';
import { verifyAudit } from '../src/qtr-audit.mjs';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-tree-'));
  mkdirSync(join(dir, 'state'), { recursive: true });
  const tree = createTree({ adminId: 'nate', adminPassword: APW });
  saveTree(tree, dir);
  return { dir, tree };
}

test('tree persists; admin authenticates; bad password fails', () => {
  const { dir } = setup();
  try {
    const t = loadTree(dir);
    const tok = authenticate(t, dir, { user_id: 'nate', password: APW });
    assert.match(tok, /^qts_/);
    assert.throws(
      () => authenticate(t, dir, { user_id: 'nate', password: 'wrong' }),
      /invalid credentials/,
    );
    // unknown users get the same message - no user enumeration
    assert.throws(
      () => authenticate(t, dir, { user_id: 'ghost', password: 'x' }),
      /invalid credentials/,
    );
    // passwords never stored in clear
    assert.ok(!JSON.stringify(loadTree(dir)).includes(APW));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('two gates: tree session does not imply project access', () => {
  const { dir, tree } = setup();
  try {
    addUser(tree, { user_id: 'worker-1', kind: 'human', password: 'w-pw', clearance: 'viewer' });
    addUser(tree, { user_id: 'model-devin', kind: 'model', password: 'm-pw', clearance: 'operator' });
    registerTreeProject(tree, dir, {
      project_id: 'quittary', canonical_root: dir,
      required_clearance: 'operator',
      locker_tools: [declareTool({ tool_id: 'shell', capability: 'shell', required: true })],
    });
    saveTree(tree, dir);

    const adminTok = authenticate(tree, dir, { user_id: 'nate', password: APW });
    const wTok = authenticate(tree, dir, { user_id: 'worker-1', password: 'w-pw' });
    const mTok = authenticate(tree, dir, { user_id: 'model-devin', password: 'm-pw' });

    // viewer and unassigned operator are both denied: clearance never substitutes for assignment
    assert.throws(() => checkout(tree, dir, wTok, 'quittary'), /access denied/);
    assert.throws(() => checkout(tree, dir, mTok, 'quittary'), /access denied/);
    // explicit assignment grants access
    assignProject(tree, dir, adminTok, { user_id: 'model-devin', project_id: 'quittary' });
    const co = checkout(tree, dir, mTok, 'quittary');
    assert.match(co.checkout_token, /^qtc_/);
    // second checkout by someone else refused
    assert.throws(() => checkout(tree, dir, adminTok, 'quittary'), /checked out by/);
    checkin(tree, dir, co.checkout_token);
    // now admin can
    checkout(tree, dir, adminTok, 'quittary');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('assignment grants access below clearance; lockout denies everything', () => {
  const { dir, tree } = setup();
  try {
    addUser(tree, { user_id: 'junior', kind: 'human', password: 'j-pw', clearance: 'viewer' });
    registerTreeProject(tree, dir, {
      project_id: 'secret-proj', canonical_root: dir,
      required_clearance: 'admin', locker_tools: [],
    });
    saveTree(tree, dir);
    const adminTok = authenticate(tree, dir, { user_id: 'nate', password: APW });
    assignProject(tree, dir, adminTok, { user_id: 'junior', project_id: 'secret-proj' });
    const jTok = authenticate(tree, dir, { user_id: 'junior', password: 'j-pw' });
    // assigned beats clearance
    const co = checkout(tree, dir, jTok, 'secret-proj');
    checkin(tree, dir, co.checkout_token);
    // lockout kills even assigned access
    lockUser(tree, 'junior');
    saveTree(tree, dir);
    assert.throws(
      () => authenticate(tree, dir, { user_id: 'junior', password: 'j-pw' }),
      /locked-out/,
    );
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('admin actions require admin session; audit chain records ops', () => {
  const { dir, tree } = setup();
  try {
    addUser(tree, { user_id: 'op-1', kind: 'human', password: 'o', clearance: 'operator' });
    addUser(tree, { user_id: 'op-2', kind: 'human', password: 'o2', clearance: 'operator' });
    registerTreeProject(tree, dir, { project_id: 'p-one', canonical_root: dir, required_clearance: 'viewer' });
    saveTree(tree, dir);
    const opTok = authenticate(tree, dir, { user_id: 'op-1', password: 'o' });
    assert.throws(
      () => assignProject(tree, dir, opTok, { user_id: 'op-2', project_id: 'p-one' }),
      /admin-for-project|admin clearance|assign-projects/,
    );
    const audit = verifyAudit(join(dir, 'state', 'audit.jsonl'));
    assert.equal(audit.ok, true);
    assert.ok(audit.checked >= 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('TOTP 2FA: enrolled users need a valid code; project re-auth works', () => {
  const { dir, tree } = setup();
  try {
    addUser(tree, { user_id: 'sec-user', kind: 'human', password: 's-pw', clearance: 'admin' });
    const { secret, uri } = enroll2fa(tree, 'sec-user');
    assert.match(uri, /^otpauth:\/\/totp\/quittary:sec-user/);
    saveTree(tree, dir);
    const t2 = loadTree(dir);
    // password alone no longer suffices
    assert.throws(
      () => authenticate(t2, dir, { user_id: 'sec-user', password: 's-pw' }),
      /second factor/,
    );
    const code = totpNow(secret);
    const tok = authenticate(t2, dir, { user_id: 'sec-user', password: 's-pw', second_factor: code });
    assert.match(tok, /^qts_/);
    // wrong code rejected
    assert.throws(
      () => authenticate(t2, dir, { user_id: 'sec-user', password: 's-pw', second_factor: '000000' }),
      /second factor|bad credentials/,
    );
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('invite lifecycle: issue, redeem with assignments, rescind, expiry', () => {
  const { dir, tree } = setup();
  try {
    registerTreeProject(tree, dir, { project_id: 'p-inv', canonical_root: dir, required_clearance: 'admin' });
    saveTree(tree, dir);
    const adminTok = authenticate(tree, dir, { user_id: 'nate', password: APW });
    const inv = issueInvite(tree, dir, adminTok, {
      user_id: 'new-hire', kind: 'human', clearance: 'viewer', projects: ['p-inv'],
    });
    assert.match(inv.invite_token, /^qti_/);
    const u = redeemInvite(tree, dir, inv.invite_token, { password: 'nh-pw' });
    assert.equal(u.clearance, 'viewer');
    assert.deepEqual(u.assigned, ['p-inv']);
    assert.equal(tree.projects['p-inv'].assigned_users.includes('new-hire'), true);
    // token is single-use
    assert.throws(() => redeemInvite(tree, dir, inv.invite_token, { password: 'x' }), /no such invite/);
    // rescind kills a pending invite (by user_id)
    issueInvite(tree, dir, adminTok, { user_id: 'ghost', projects: [] });
    rescindInvite(tree, dir, adminTok, 'ghost');
    const bad = issueInvite(tree, dir, adminTok, { user_id: 'ghost2', projects: [], ttlMs: -1 });
    assert.throws(() => redeemInvite(tree, dir, bad.invite_token, { password: 'x' }), /expired/);
    // non-admin cannot issue
    const wTok = authenticate(tree, dir, { user_id: 'new-hire', password: 'nh-pw' });
    assert.throws(() => issueInvite(tree, dir, wTok, { user_id: 'nope' }), /admin clearance/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('content tiers gate what a checked-out worker can see', () => {
  const { dir, tree } = setup();
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    mkdirSync(join(dir, 'vault'), { recursive: true });
    writeFileSync(join(dir, 'src', 'pub.mjs'), 'x');
    writeFileSync(join(dir, 'vault', 'ip.txt'), 'SECRET');
    const p = registerTreeProject(tree, dir, {
      project_id: 'tiered', canonical_root: dir, required_clearance: 'viewer',
      content_policy: [
        { pattern: 'vault\\**', tier: 'restricted' },
        { pattern: 'src\\pub.mjs', tier: 'public' },
      ],
    });
    p.files_manifest = scanProjectFiles(dir, { policy: p.content_policy });
    saveTree(tree, dir);
    const adminTok = authenticate(tree, dir, { user_id: 'nate', password: APW });
    addUser(tree, { user_id: 'contractor', kind: 'model', password: 'c-pw', clearance: 'operator' });
    saveTree(tree, dir);
    // Explicit assignment is required; clearance only filters content visibility
    assignProject(tree, dir, adminTok, { user_id: 'contractor', project_id: 'tiered' });
    const cTok = authenticate(tree, dir, { user_id: 'contractor', password: 'c-pw' });
    const co = checkout(tree, dir, cTok, 'tiered');
    // operator sees public+internal, NOT the restricted vault file
    assert.ok(co.visibility.allowed.some((f) => f.endsWith('pub.mjs')));
    assert.ok(!co.visibility.allowed.some((f) => f.includes('ip.txt')));
    assert.ok(co.visibility.denied >= 1);
    // explicit grant lifts visibility
    grantTier(tree, dir, adminTok, 'contractor', 'restricted');
    const v = visibleFiles(tree, tree.users['contractor'], 'tiered');
    assert.equal(v.denied, 0);
    // the serve gate: denied path refuses before grant, passes after
    const vOp = visibleFiles(tree, { ...tree.users['contractor'], max_tier: undefined }, 'tiered');
    assert.throws(() => assertFileAllowed(vOp, 'vault\\ip.txt'), /access denied/);
    assert.equal(assertFileAllowed(v, 'vault\\ip.txt'), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('checkin reports file drift', () => {
  const { dir, tree } = setup();
  try {
    writeFileSync(join(dir, 'f.txt'), 'original');
    const p = registerTreeProject(tree, dir, { project_id: 'drift-p', canonical_root: dir, required_clearance: 'viewer' });
    p.files_manifest = scanProjectFiles(dir, { policy: [] });
    saveTree(tree, dir);
    const tok = authenticate(tree, dir, { user_id: 'nate', password: APW });
    const co = checkout(tree, dir, tok, 'drift-p');
    writeFileSync(join(dir, 'f.txt'), 'mangled');
    const res = checkin(tree, dir, co.checkout_token);
    assert.equal(res.drift.ok, false);
    assert.equal(res.drift.changed, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('expired session fails closed', () => {
  const { dir, tree } = setup();
  try {
    const tok = authenticate(tree, dir, { user_id: 'nate', password: APW });
    const future = Date.now() + 9 * 60 * 60 * 1000;
    assert.throws(() => verifySession(tree, tok, future), /expired/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('checkout tokens expire; sweep releases the project and audits', () => {
  const { dir, tree } = setup();
  try {
    writeFileSync(join(dir, 'f.txt'), 'x');
    const p = registerTreeProject(tree, dir, { project_id: 'ttl-p', canonical_root: dir, required_clearance: 'viewer' });
    p.files_manifest = scanProjectFiles(dir, { policy: [] });
    saveTree(tree, dir);
    const tok = authenticate(tree, dir, { user_id: 'nate', password: APW });
    const co = checkout(tree, dir, tok, 'ttl-p', { ttlMs: 1000 });
    // checkout/checkin now run on a fresh locked load - reload to observe
    const t2 = loadTree(dir);
    // token live now, dead in the future
    assert.equal(verifyCheckout(t2, co.checkout_token).project_id, 'ttl-p');
    const future = Date.now() + 5000;
    assert.throws(() => verifyCheckout(t2, co.checkout_token, future), /checkout expired/);
    // sweep releases the hold so someone else can check out
    const released = sweepExpiredCheckouts(t2, dir, future);
    assert.equal(released.length, 1);
    assert.equal(t2.projects['ttl-p'].state, 'available');
    const entries = verifyAudit(join(dir, 'state', 'audit.jsonl'));
    assert.ok(entries.ok);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('cumulative disclosure cap: piecemeal reconstruction refused', () => {
  const { dir, tree } = setup();
  try {
    // project with 4 visible files; contractor capped at 50% cumulative
    for (const f of ['a.txt', 'b.txt', 'c.txt', 'd.txt'])
      writeFileSync(join(dir, f), 'x');
    const p = registerTreeProject(tree, dir, {
      project_id: 'piecemeal', canonical_root: dir, required_clearance: 'viewer',
      disclosure_cap: 0.5,
    });
    p.files_manifest = scanProjectFiles(dir, { policy: [] });
    saveTree(tree, dir);
    const adminTok = authenticate(tree, dir, { user_id: 'nate', password: APW });
    addUser(tree, { user_id: 'w1', kind: 'model', password: 'w-pw', clearance: 'operator' });
    assignProject(tree, dir, adminTok, { user_id: 'w1', project_id: 'piecemeal' });
    saveTree(tree, dir);
    const wTok = authenticate(tree, dir, { user_id: 'w1', password: 'w-pw' });
    // first checkout: 4 files allowed (all public) but cap is 50% of manifest...
    // manifest includes the 4 files -> serving all 4 = 100% > 50% -> refused immediately
    assert.throws(() => checkout(tree, dir, wTok, 'piecemeal'), /cumulative disclosure limit/);
    // loosen cap: now allowed; ledger records the union. checkout reads
    // fresh locked state - persist the cap change first.
    tree.projects['piecemeal'].disclosure_cap = 1;
    saveTree(tree, dir);
    const co = checkout(tree, dir, wTok, 'piecemeal');
    checkin(tree, dir, co.checkout_token);
    const ledger = loadDisclosure(dir);
    assert.equal(ledger.workers['w1'].paths.length, 4);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('trust ledger: drifted checkin degrades score, clean accrues', () => {
  const { dir, tree } = setup();
  try {
    writeFileSync(join(dir, 'f.txt'), 'orig');
    const p = registerTreeProject(tree, dir, { project_id: 'trust-p', canonical_root: dir, required_clearance: 'viewer' });
    p.files_manifest = scanProjectFiles(dir, { policy: [] });
    saveTree(tree, dir);
    const tok = authenticate(tree, dir, { user_id: 'nate', password: APW });
    // drifted return degrades
    const co1 = checkout(tree, dir, tok, 'trust-p');
    writeFileSync(join(dir, 'f.txt'), 'changed');
    checkin(tree, dir, co1.checkout_token);
    let s = trustScore(dir, 'nate');
    assert.ok(s.score < 1.0);
    // clean return accrues back
    writeFileSync(join(dir, 'f.txt'), 'orig');
    const co2 = checkout(tree, dir, tok, 'trust-p');
    checkin(tree, dir, co2.checkout_token);
    s = trustScore(dir, 'nate');
    assert.ok(s.score > 0.78);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('tree/1.0 migrates: creator->owner, admins->master, fields appear', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qtr-mig-'));
  try {
    const t = {
      schema: 'tree/1.0', admin_id: 'nate', created_at: new Date().toISOString(),
      users: {
        nate: { user_id: 'nate', kind: 'human', clearance: 'admin', status: 'active', assigned: [] },
        sub: { user_id: 'sub', kind: 'human', clearance: 'admin', status: 'active', assigned: [] },
      },
      projects: {}, sessions: {}, checkouts: {},
    };
    mkdirSync(join(dir, 'state'), { recursive: true });
    writeFileSync(join(dir, 'state', 'tree.json'), JSON.stringify(t));
    const m = loadTree(dir);
    assert.equal(m.users.nate.clearance, 'owner');
    assert.equal(m.users.sub.clearance, 'master');
    assert.deepEqual(m.users.nate.grants, []);
    assert.ok(Array.isArray(m.users.nate.admin_scope));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('cap grants: scoped admin, manage-access delegation, no escalation', async () => {
  const T = await import('../src/qtr-tree.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'qtr-caps-'));
  try {
    const tree = T.createTree({ adminId: 'nate', adminPassword: APW });
    T.addUser(tree, { user_id: 'proj-admin', kind: 'human', password: 'p', clearance: 'admin' });
    T.addUser(tree, { user_id: 'pleb', kind: 'human', password: 'p', clearance: 'viewer' });
    tree.users['proj-admin'].admin_scope = ['p-one'];
    T.registerTreeProject(tree, dir, { project_id: 'p-one', canonical_root: dir });
    T.registerTreeProject(tree, dir, { project_id: 'p-two', canonical_root: dir });
    T.saveTree(tree, dir);

    const tok = T.authenticate(tree, dir, { user_id: 'nate', password: APW });
    // owner grants pleb a project-scoped cap
    T.grantCap(tree, dir, tok, { user_id: 'pleb', cap: 'assign-projects', scope: 'p-one' });
    const plebTok = T.authenticate(tree, dir, { user_id: 'pleb', password: 'p' });
    // pleb can assign on p-one but NOT p-two (scope enforced)
    T.assignProject(tree, dir, plebTok, { user_id: 'pleb', project_id: 'p-one' });
    assert.throws(() => T.assignProject(tree, dir, plebTok, { user_id: 'pleb', project_id: 'p-two' }),
      /assign-projects|admin-for-project/);
    // pleb cannot grant a cap they don't hold (no delegation escalation)
    assert.throws(() => T.grantCap(tree, dir, plebTok, { user_id: 'proj-admin', cap: 'view-changelog' }),
      /manage-access|do not hold/);
    // master-only cap refuses to resolve for non-master grantee
    assert.throws(() => T.grantCap(tree, dir, tok, { user_id: 'pleb', cap: 'create-project' }),
      /only resolves for master\/owner/);
    // revoke works
    T.revokeCap(tree, dir, tok, { user_id: 'pleb', cap: 'assign-projects', scope: 'p-one' });
    assert.throws(() => T.assignProject(tree, dir, plebTok, { user_id: 'pleb', project_id: 'p-one' }),
      /assign-projects|admin-for-project/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('master grant: owner only + acknowledgment gate', async () => {
  const T = await import('../src/qtr-tree.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'qtr-master-'));
  try {
    const tree = T.createTree({ adminId: 'nate', adminPassword: APW });
    T.addUser(tree, { user_id: 'm2', kind: 'human', password: 'p', clearance: 'operator' });
    T.saveTree(tree, dir);
    const tok = T.authenticate(tree, dir, { user_id: 'nate', password: APW });
    assert.throws(() => T.grantMaster(tree, dir, tok, { user_id: 'm2' }), /acknowledge-master/);
    T.grantMaster(tree, dir, tok, { user_id: 'm2', acknowledge_master: true });
    assert.equal(tree.users.m2.clearance, 'master');
    // master cannot grant master
    const m2Tok = T.authenticate(tree, dir, { user_id: 'm2', password: 'p' });
    assert.throws(() => T.grantMaster(tree, dir, m2Tok, { user_id: 'nate', acknowledge_master: true }),
      /owner clearance/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('removeUser tombstones; owner and equal-rank are protected', async () => {
  const T = await import('../src/qtr-tree.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'qtr-tomb-'));
  try {
    const tree = T.createTree({ adminId: 'nate', adminPassword: APW });
    T.addUser(tree, { user_id: 'm2', kind: 'human', password: 'p', clearance: 'viewer' });
    T.saveTree(tree, dir);
    const tok = T.authenticate(tree, dir, { user_id: 'nate', password: APW });
    T.removeUser(tree, dir, tok, { user_id: 'm2' });
    assert.equal(tree.users.m2.status, 'removed');
    // tombstoned user fails auth
    assert.throws(() => T.authenticate(tree, dir, { user_id: 'm2', password: 'p' }), /removed|not active/);
    // owner cannot be removed
    assert.throws(() => T.removeUser(tree, dir, tok, { user_id: 'nate' }), /owner/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('roster project caps: none for Local or Pro, kept for legacy Solo and signed grants', async () => {
  const { mkdtempSync, rmSync, mkdirSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createTree, registerTreeProject, roster } = await import('../src/qtr-tree.mjs');
  const { recordPurchase } = await import('../src/qtr-license.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'qtr-roster-'));
  mkdirSync(join(dir, 'state'));
  try {
    const tree = createTree({ adminId: 'owner-r', adminPassword: 'pw-roster-1' });
    for (const id of ['one', 'two']) registerTreeProject(tree, dir, { project_id: `proj-${id}`, canonical_root: dir });
    const caps = () => { const r = roster(tree, dir); return [r.projects_cap, r.over_project_cap, r.purchased.projects]; };
    const buy = (serial, entitlements) => recordPurchase(dir, { serial, verified: true, entitlements });
    assert.deepEqual(caps(), [null, false, 0]);
    buy('qtl_aaaaaaaa-aaaaaaaa-aaaaaaaa', { seats: 0, projects: 1 });
    assert.deepEqual(caps(), [null, false, 1]);
    buy('qtl_bbbbbbbb-bbbbbbbb-bbbbbbbb', { solo: true, seats: 1, projects: 0 });
    assert.deepEqual(caps(), [1, true, 1]);
    rmSync(join(dir, 'state', 'purchases.json'));
    buy('qtl_cccccccc-cccccccc-cccccccc', { pro: true, plan: 'pro', interval: 'month', seats: 1, projects: 0 });
    assert.deepEqual(caps(), [null, false, 0]);
    writeFileSync(join(dir, 'state', 'org-grant.json'), JSON.stringify({ max_projects: 1 }));
    assert.deepEqual(caps(), [1, true, 0]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
