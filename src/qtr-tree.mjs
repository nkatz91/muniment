// qtr-tree.mjs - the admin tree: users (humans AND models), two-gate
// authentication, project ACLs, and checkouts. All state is file-backed;
// credentials are salted hashes at rest; session tokens are stored hashed.
// Spec: docs/admin-tree.md

import {
  readFileSync, writeFileSync, renameSync, mkdirSync, existsSync,
  openSync, writeSync, closeSync, rmSync,
} from 'node:fs'; // roster() reads state/org-grant.json via existsSync/readFileSync
import { join, dirname } from 'node:path';
import {
  pbkdf2Sync, randomBytes, createHash, timingSafeEqual, createHmac,
} from 'node:crypto';
import { SLUG_PATTERN } from './qtr-identity.mjs';
import { appendAudit } from './qtr-audit.mjs';
import { loadProjectSigningKey } from './qtr-scope.mjs';
import { validateToolList } from './qtr-locker.mjs';
import { TIERS, verifyFiles } from './qtr-files.mjs';
import { enforceDisclosureCap } from './qtr-disclosure.mjs';
import { purchasedCapacity, subscriptionStatus } from './qtr-license.mjs';
import { recordVerdict } from './qtr-trust.mjs';
import { readContinuity, syncBrief } from './qtr-continuity.mjs';

export const TREE_SCHEMA = 'tree/2.0';

// The tree change is already durable: a brief that cannot refresh is a
// warning on the result, never a failure of the action.
function projectContinuity(p) {
  try {
    if (!existsSync(p.canonical_root)) throw new Error('project root is unavailable');
    syncBrief(p.canonical_root, p);
    return {};
  } catch (e) { return { continuity_warning: `continuity brief not refreshed: ${e.message}` }; }
}

// Enrolling a restored copy keeps the brief that travelled with it.
function restoredBrief(root, projectId) {
  if (!existsSync(join(root, 'state', 'continuity.json'))) return null;
  try { return readContinuity(root, projectId).brief; } catch { return null; }
}
// Five-level ladder: admin is PROJECT-SCOPED (user.admin_scope lists the
// project_ids they administer); master is global admin; owner is tree
// root - the admin_id minted at createTree, sole granter of master.
export const CLEARANCES = ['viewer', 'operator', 'admin', 'master', 'owner'];

// Closed capability registry - unknown caps are refused at write.
export const CAPS = [
  'invite-users', 'revoke-invites', 'remove-users', 'manage-access',
  'run-policy', 'assign-projects', 'view-changelog', 'performance-view',
  'issue-licenses',
  'locker-add', 'locker-add-org', 'locker-use', 'locker-approve',
  'create-project', 'delete-project',
];
// These caps only resolve for master/owner clearance - granting them to
// anyone below master is refused (org project lifecycle is not delegable).
const MASTER_ONLY_CAPS = new Set(['create-project', 'delete-project']);
export const USER_KINDS = ['human', 'model'];
// Project lifecycle: 'active' is the working set. 'proposed' = future
// projects (declared, not staffed); 'finished' = delivered; 'canceled' =
// stopped; 'archived' = sealed record (master/owner only to move).
export const PROJECT_LIFECYCLES = ['proposed', 'active', 'finished', 'canceled', 'archived'];
export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const PBKDF2 = { iterations: 120000, keylen: 32, digest: 'sha256' };

function fail(message) {
  throw new Error(`qtr-tree: ${message}`);
}

function treePath(root) { return join(root, 'state', 'tree.json'); }
function auditPath(root) { return join(root, 'state', 'audit.jsonl'); }

// Audit entries are signed with the project key when one exists on this
// copy - imported copies (no keys) append unsigned entries, which
// verifiers report separately rather than silently trusting.
// Changelog ACL: entries carry visibility + a sensitive class as
// non-chain fields (signature-covered). Error-class and employee-record
// actions default to restricted so a person's mistakes/records are never
// company-visible by default. Classification is automatic at append time.
const RESTRICTED_ACTIONS = new Set([
  'checkout-denied', 'remove-user', 'lock-user', 'unlock-user',
  'suspect-quarantine', 'disclosure-cap', 'grant-master', 'verdict-failed',
  'comment-sensitive', 'tool-refused', 'tool-request-refused',
  'tool-material-seal', 'tool-materialize', 'tool-material-revoke',
  'heartbeats-enabled', 'heartbeats-disabled',
]);
const SENSITIVE_CLASS = {
  'remove-user': 'employee-records', 'lock-user': 'employee-records',
  'unlock-user': 'employee-records',
  'checkout-denied': 'security', 'suspect-quarantine': 'security',
  'disclosure-cap': 'security', 'grant-master': 'administration',
};
export function classifyAction(action) {
  return {
    visibility: RESTRICTED_ACTIONS.has(action) ? 'restricted' : 'public',
    sensitive: SENSITIVE_CLASS[action] || null,
  };
}
function signedAudit(root, entry) {
  return appendAudit(auditPath(root), {
    ...entry, signingKey: loadProjectSigningKey(root),
    extra: classifyAction(entry.action),
  });
}

// Cross-process mutual exclusion spanning load->mutate->save. saveTree's
// writelock only covers the final write, so two processes could both read
// 'available' and both mint checkouts. Checkout/checkin run their whole
// read-check-write span under this lock instead.
const heldLocks = new Set();
// Creates the lockfile. If one exists, steals it when the holder PID is
// dead (ESRCH) - a crashed writer must not brick the tree forever.
function acquireLockFile(lock) {
  try {
    const fd = openSync(lock, 'wx');
    try { writeSync(fd, `${process.pid}\n`); } finally { closeSync(fd); }
    return;
  } catch {}
  let alive = false;
  try {
    const pid = Number(readFileSync(lock, 'utf8').trim());
    if (pid) { process.kill(pid, 0); alive = true; }
  } catch (e) {
    if (e.code === 'EPERM') alive = true;
    else if (e.code !== 'ESRCH' && e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e;
  }
  if (alive) fail(`locked: ${lock}`);
  rmSync(lock, { force: true });
  const fd = openSync(lock, 'wx');
  try { writeSync(fd, `${process.pid}\n`); } finally { closeSync(fd); }
}
function acquireTreeLock(root) {
  const lock = `${treePath(root)}.writelock`;
  acquireLockFile(lock);
  heldLocks.add(lock);
}
function releaseTreeLock(root) {
  const lock = `${treePath(root)}.writelock`;
  heldLocks.delete(lock);
  rmSync(lock, { force: true });
}

// Finish synchronous read/check/write operations under one lock, including
// login: two dashboard processes can serve the same local workspace.
function withFreshTree(root, operation) {
  acquireTreeLock(root);
  try { return operation(loadTree(root)); }
  finally { releaseTreeLock(root); }
}

export function withAccountLock(root, token, operation) {
  return withFreshTree(root, (tree) => operation(tree, verifySession(tree, token).user));
}

export function dashboardLogin(root, credentials) {
  return withFreshTree(root, (tree) => authenticate(tree, root, credentials));
}

export function createTree({ adminId, adminPassword }) {
  validateSlugId(adminId, 'admin_id');
  const tree = {
    schema: TREE_SCHEMA,
    admin_id: adminId,
    created_at: new Date().toISOString(),
    users: {},
    projects: {},
    sessions: {},
    checkouts: {},
    invites: {},
  };
  addUser(tree, { user_id: adminId, kind: 'human', password: adminPassword, clearance: 'owner' });
  return tree;
}

// tree/1.0 -> 2.0 migration: the creator (admin_id) becomes 'owner',
// other 'admin' users become 'master' (preserves their existing powers),
// and every user gains grants + admin_scope fields.
function migrateTree(t) {
  if (t.schema === TREE_SCHEMA) return t;
  for (const [id, u] of Object.entries(t.users || {})) {
    if (u.clearance === 'admin') u.clearance = (id === t.admin_id) ? 'owner' : 'master';
    if (!Array.isArray(u.grants)) u.grants = [];
    if (!Array.isArray(u.admin_scope)) u.admin_scope = [];
  }
  if (!t.locker) t.locker = { tools: {}, requests: {} };
  for (const p of Object.values(t.projects || {})) {
    if (!p.lifecycle) p.lifecycle = 'active';
    if (p.budget === undefined) p.budget = null;
  }
  t.schema = TREE_SCHEMA;
  return t;
}

// ---- project lifecycle ----------------------------------------------------------
// Future/finished/canceled/archived collections. Lifecycle is separate
// from `state` (available/checked-out) - a project can be archived while
// technically still checked out; the sweep clears that separately.
export function setLifecycle(tree, root, actorToken, { project_id, lifecycle }) {
  const { user: actor } = verifySession(tree, actorToken);
  if (!PROJECT_LIFECYCLES.includes(lifecycle)) fail(`bad lifecycle '${lifecycle}'`);
  const p = tree.projects[project_id];
  if (!p) fail(`unknown project '${project_id}'`);
  // Archiving seals the record - master/owner only. Everything else is a
  // project-admin act (or top).
  if (lifecycle === 'archived' && !isTop(actor))
    fail('only master/owner can archive a project');
  if (lifecycle !== 'archived' && !isAdminFor(actor, project_id) && !isTop(actor)
    && !canDo(actor, 'manage-access', project_id))
    fail('project admin or manage-access required');
  p.lifecycle = lifecycle;
  p.lifecycle_set_by = actor.user_id;
  p.lifecycle_at = new Date().toISOString();
  saveTree(tree, root);
  signedAudit(root, { actor: actor.user_id, action: 'project-lifecycle', target: `${project_id}:${lifecycle}` });
  return p;
}

// Grouped view: {proposed:[], active:[], finished:[], canceled:[], archived:[]}
export function listProjectsByLifecycle(tree, root, actorToken) {
  const { user: actor } = verifySession(tree, actorToken);
  const out = Object.fromEntries(PROJECT_LIFECYCLES.map((l) => [l, []]));
  for (const p of Object.values(tree.projects)) {
    if (!canAccessProject(tree, actor, p.project_id)) continue;
    // Archived projects are visible to top + their admins only.
    if (p.lifecycle === 'archived' && !isTop(actor) && !isAdminFor(actor, p.project_id)) continue;
    out[p.lifecycle || 'active'].push({
      project_id: p.project_id, required_clearance: p.required_clearance,
      assigned: p.assigned_users.length, state: p.state,
      status_line: p.status_line,
    });
  }
  return out;
}

// Export for governed-resource modules (locker-gov) that share the same
// signed audit chain rather than writing unsigned side-logs.
export function treeAudit(root, entry) { signedAudit(root, entry); }

export function loadTree(root) {
  const p = treePath(root);
  if (!existsSync(p)) fail(`no tree at ${p} - run init`);
  let t;
  try { t = JSON.parse(readFileSync(p, 'utf8')); }
  catch (e) { fail(`cannot load tree: ${e.message}`); }
  if (!t) fail(`bad tree schema at ${p}`);
  migrateTree(t);
  if (t.schema !== TREE_SCHEMA) fail(`bad tree schema at ${p}`);
  if (!t.invites) t.invites = {}; // schema-1.0 trees predate invites
  return t;
}

export function saveTree(tree, root) {
  const p = treePath(root);
  const lock = `${p}.writelock`;
  // The lock file lives inside state/ - create the dir BEFORE acquiring,
  // else first-save on a fresh tree throws ENOENT reported as 'locked'.
  mkdirSync(dirname(p), { recursive: true });
  // Re-entrant: if this process already holds the span lock (checkout /
  // checkin), just write - release stays with the span owner.
  const own = !heldLocks.has(lock);
  if (own) acquireLockFile(lock);
  try {
    const tmp = `${p}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(tree, null, 2) + '\n', 'utf8');
    renameSync(tmp, p);
  } finally { if (own) rmSync(lock, { force: true }); }
  return p;
}

function validateSlugId(v, field) {
  if (typeof v !== 'string' || !SLUG_PATTERN.test(v))
    fail(`invalid ${field} '${v}'`);
}

function hashPassword(password, saltHex) {
  const salt = saltHex || randomBytes(16).toString('hex');
  const hash = pbkdf2Sync(password, salt, PBKDF2.iterations, PBKDF2.keylen, PBKDF2.digest).toString('hex');
  return { salt, hash, iterations: PBKDF2.iterations, digest: PBKDF2.digest };
}

function verifyPassword(password, stored) {
  const { hash } = hashPassword(password, stored.salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(stored.hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

function tokenHash(token) { return createHash('sha256').update(token).digest('hex'); }

// ---- TOTP (RFC 6238) --------------------------------------------------------
// Real two-factor today via authenticator apps; Cloud Council or another
// provider can later sit behind the same verify slot by kind='external'.

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32decode(s) {
  let bits = 0, val = 0; const out = [];
  for (const c of String(s).toUpperCase().replace(/=+$/, '')) {
    const i = B32.indexOf(c);
    if (i < 0) fail('bad base32 secret');
    val = (val << 5) | i; bits += 5;
    if (bits >= 8) { out.push((val >> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(out);
}

function hotp(secret, counter, digits = 6) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', secret).update(buf).digest();
  const off = h[19] & 0xf;
  const code = ((h[off] & 0x7f) << 24 | h[off + 1] << 16 | h[off + 2] << 8 | h[off + 3]) % 10 ** digits;
  return String(code).padStart(digits, '0');
}

export function totpNow(secretB32, atMs = Date.now(), window = 0) {
  const secret = b32decode(secretB32);
  return hotp(secret, Math.floor(atMs / 30000) + window);
}

// Returns the matched time-step counter on success, null on failure.
// lastCounter (the previously accepted step) rejects replays: a code can
// authenticate exactly once, even inside its validity window.
export function verifyTotp(secretB32, code, atMs = Date.now(), lastCounter = null) {
  const c = String(code || '').trim();
  const base = Math.floor(atMs / 30000);
  const secret = b32decode(secretB32);
  for (const w of [-1, 0, 1]) {
    const ctr = base + w;
    if (lastCounter !== null && ctr <= lastCounter) continue;
    const expect = hotp(secret, ctr);
    const a = Buffer.from(expect), b = Buffer.from(c.padStart(expect.length, '0'));
    if (a.length === b.length && timingSafeEqual(a, b)) return ctr;
  }
  return null;
}

// Enroll a user in TOTP 2FA. Returns the secret + otpauth URI for their
// authenticator app + one-time recovery codes. The secret is stored
// alongside password material (TOTP secrets must be reversible to
// verify - unlike passwords they cannot be hashed); recovery codes are
// stored hashed. Neither enters bundles or events.
export function enroll2fa(tree, userId) {
  const u = tree.users[userId];
  if (!u) fail(`unknown user '${userId}'`);
  let enc = '', bits = 0, val = 0;
  for (const byte of randomBytes(20)) {
    val = (val << 8) | byte; bits += 8;
    while (bits >= 5) { enc += B32[(val >> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) enc += B32[(val << (5 - bits)) & 31];
  u.two_factor = { kind: 'totp', secret_b32: enc, enrolled_at: new Date().toISOString() };
  const recovery = [];
  u.recovery_codes = [];
  for (let i = 0; i < 8; i++) {
    const code = `qtr-${randomBytes(2).toString('hex')}-${randomBytes(2).toString('hex')}`;
    u.recovery_codes.push({ hash: createHash('sha256').update(code).digest('hex'), used: false });
    recovery.push(code);
  }
  return { secret: enc, uri: `otpauth://totp/quittary:${userId}?secret=${enc}&issuer=quittary`, recovery };
}

export function verifyAccountPassword(user, password) {
  return user.kind === 'human' && !!user.password && typeof password === 'string'
    && verifyPassword(password, user.password);
}

// A login recovery code must not authorize a sensitive action.
export function consumeActionCode(user, code) {
  if (user.kind !== 'human' || user.two_factor?.kind !== 'totp' || typeof code !== 'string' || !/^\d{6}$/.test(code))
    fail('Enter a fresh six-digit authenticator code.');
  const factor = user.two_factor;
  const step = verifyTotp(factor.secret_b32, code, Date.now(), factor.last_counter ?? null);
  if (step === null) fail('Invalid or used code. Wait for the next authenticator code.');
  factor.last_counter = step;
}

// Consume a second factor: TOTP (replay-guarded) or a one-time recovery
// code (qtr-xxxx-xxxx). Returns the accepted counter or 'recovery', null
// on failure. Marks recovery codes used - each authenticates exactly once.
function consumeSecondFactor(u, second_factor) {
  if (!u.two_factor || u.two_factor.kind !== 'totp') return null;
  const ctr = verifyTotp(u.two_factor.secret_b32, second_factor,
    Date.now(), u.two_factor.last_counter ?? null);
  if (ctr !== null) { u.two_factor.last_counter = ctr; return ctr; }
  const c = String(second_factor || '').trim().toLowerCase();
  if (c.startsWith('qtr-') && Array.isArray(u.recovery_codes)) {
    const h = createHash('sha256').update(c).digest('hex');
    const rc = u.recovery_codes.find(r => !r.used && r.hash === h);
    if (rc) { rc.used = true; return 'recovery'; }
  }
  return null;
}

// Break-glass: strip 2FA + recovery codes from a user. Local file access
// is already the authority, so this needs no session - it's for lockouts.
export function clear2fa(tree, userId) {
  const u = tree.users[userId];
  if (!u) fail(`unknown user '${userId}'`);
  delete u.two_factor;
  if (userId === tree.admin_id && tree.locker?.approval_mode === 'individual') tree.locker.approval_mode = 'independent';
  delete u.recovery_codes;
  return { user_id: userId, two_factor: 'cleared' };
}

// ---- users -----------------------------------------------------------------

export function addUser(tree, { user_id, kind = 'human', password, public_key = null, clearance = 'viewer' }) {
  validateSlugId(user_id, 'user_id');
  if (!USER_KINDS.includes(kind)) fail(`bad kind '${kind}'`);
  if (!CLEARANCES.includes(clearance)) fail(`bad clearance '${clearance}'`);
  if (tree.users[user_id]) fail(`user '${user_id}' exists`);
  if (kind === 'human' && typeof password !== 'string') fail('human users need a password');
  const u = {
    user_id, kind, clearance,
    assigned: [],
    grants: [],          // [{cap, scope, granted_by, granted_at}]
    admin_scope: [],     // project_ids this user administers (clearance 'admin')
    status: 'active',
    created_at: new Date().toISOString(),
  };
  if (password) u.password = hashPassword(password);
  if (public_key) u.public_key = public_key;
  tree.users[user_id] = u;
  if (isTop(u) && user_id !== tree.admin_id && tree.locker?.approval_mode === 'individual') tree.locker.approval_mode = 'independent';
  return u;
}

export function setUserPassword(tree, { user_id, password }) {
  const u = tree.users[user_id];
  if (!u) fail(`unknown user '${user_id}'`);
  if (u.kind !== 'human') fail(`user '${user_id}' is not human`);
  if (typeof password !== 'string' || password.length < 8)
    fail('password must be at least 8 characters');
  u.password = hashPassword(password);
  return { user_id, updated: true };
}

// Local recovery proves access to the interactive workspace console, not just
// the HTTP port. A code stays in this server's memory only, for one owner.
export function ownerRecovery(root, now = Date.now) {
  let pending = null;
  function issue() {
    pending = null;
    const tree = loadTree(root);
    const owner = tree.users[tree.admin_id];
    if (owner?.clearance !== 'owner' || owner.status !== 'active' || !owner.password) fail('no active owner');
    const code = randomBytes(16).toString('hex');
    pending = { digest: tokenHash(code), id: tree.admin_id, salt: owner.password.salt,
      expires: now() + 5 * 60_000, attempts: 5 };
    return code;
  }
  function redeem(code, password) {
    const grant = pending;
    if (!grant || now() >= grant.expires) { pending = null; return false; }
    if (--grant.attempts === 0) pending = null;
    if (typeof code !== 'string' || !timingSafeEqual(Buffer.from(grant.digest), Buffer.from(tokenHash(code)))) return false;
    pending = null;
    if (typeof password !== 'string' || password.length < 8 || password.length > 256) return false;
    acquireTreeLock(root);
    try {
      const tree = loadTree(root);
      const u = tree.users[tree.admin_id];
      if (tree.admin_id !== grant.id || u?.clearance !== 'owner' || u.status !== 'active' || u.password?.salt !== grant.salt) return false;
      setUserPassword(tree, { user_id: grant.id, password });
      for (const [key, session] of Object.entries(tree.sessions)) {
        if (session.user_id === grant.id) delete tree.sessions[key];
      }
      saveTree(tree, root);
      signedAudit(root, { actor: grant.id, action: 'owner-password-reset' });
      return grant.id;
    } finally { releaseTreeLock(root); }
  }
  return { issue, redeem };
}

// ---- capability grants -----------------------------------------------------
// Clearance says who you are; caps say what you may do. master/owner hold
// every cap at '*' implicitly. A scoped admin's implied powers reach only
// admin_scope projects.

export function isTop(user) {
  return user.clearance === 'master' || user.clearance === 'owner';
}

// Does this user administer `projectId`? master/owner administer all.
export function isAdminFor(user, projectId) {
  if (isTop(user)) return true;
  if (user.clearance !== 'admin') return false;
  return (user.admin_scope || []).includes(projectId);
}

// Can `user` exercise `cap` at `scope` ('*' or a project_id)?
export function canDo(user, cap, scope = '*') {
  if (!CAPS.includes(cap)) fail(`unknown capability '${cap}'`);
  if (MASTER_ONLY_CAPS.has(cap))
    return isTop(user); // non-delegable below master - grants don't help
  if (isTop(user)) return true;
  for (const g of user.grants || []) {
    if (g.cap !== cap) continue;
    if (g.scope === '*' || g.scope === scope) return true;
  }
  return false;
}

// Grant a cap to a user. The granter must hold `manage-access` at the
// scope AND hold the cap being granted (no delegation escalation).
export function grantCap(tree, root, actorToken, { user_id, cap, scope = '*' }) {
  const { user: actor } = verifySession(tree, actorToken);
  if (!CAPS.includes(cap)) fail(`unknown capability '${cap}'`);
  if (scope !== '*' && !tree.projects[scope]) fail(`unknown project '${scope}'`);
  if (MASTER_ONLY_CAPS.has(cap) && !isTop(actor))
    fail(`'${cap}' is not delegable below master`);
  if (!canDo(actor, 'manage-access', scope) && !canDo(actor, 'manage-access', '*'))
    fail('manage-access required to grant capabilities');
  if (!canDo(actor, cap, scope) && !canDo(actor, cap, '*'))
    fail(`cannot grant '${cap}' - you do not hold it at scope '${scope}'`);
  const u = tree.users[user_id];
  if (!u) fail(`unknown user '${user_id}'`);
  if (MASTER_ONLY_CAPS.has(cap) && !isTop(u))
    fail(`'${cap}' only resolves for master/owner clearance`);
  if (!(u.grants || []).some((g) => g.cap === cap && g.scope === scope)) {
    u.grants.push({ cap, scope, granted_by: actor.user_id, granted_at: new Date().toISOString() });
  }
  saveTree(tree, root);
  signedAudit(root, { actor: actor.user_id, action: 'grant-cap', target: `${user_id}:${cap}@${scope}` });
  return u;
}

export function revokeCap(tree, root, actorToken, { user_id, cap, scope = '*' }) {
  const { user: actor } = verifySession(tree, actorToken);
  if (!canDo(actor, 'manage-access', scope) && !canDo(actor, 'manage-access', '*'))
    fail('manage-access required to revoke capabilities');
  const u = tree.users[user_id];
  if (!u) fail(`unknown user '${user_id}'`);
  u.grants = (u.grants || []).filter((g) => !(g.cap === cap && (scope === '*' || g.scope === scope)));
  saveTree(tree, root);
  signedAudit(root, { actor: actor.user_id, action: 'revoke-cap', target: `${user_id}:${cap}@${scope}` });
  return u;
}

// Promote a user to master. OWNER ONLY, and the harm warning is a hard
// gate: master means all projects, all users, org-tool approval, project
// deletion. Skipping the acknowledgment is refused.
export const MASTER_WARNING =
  'master access means: every project, every user, org tool approval, ' +
  'project deletion. Grant only to someone you trust with the whole tree.';
export function grantMaster(tree, root, actorToken, { user_id, acknowledge_master = false }) {
  const { user: actor } = verifySession(tree, actorToken);
  if (actor.clearance !== 'owner') fail('owner clearance required to grant master');
  if (!acknowledge_master) fail(`refusing without --acknowledge-master: ${MASTER_WARNING}`);
  const u = tree.users[user_id];
  if (!u) fail(`unknown user '${user_id}'`);
  u.clearance = 'master';
  if (tree.locker?.approval_mode === 'individual') tree.locker.approval_mode = 'independent';
  saveTree(tree, root);
  signedAudit(root, { actor: actor.user_id, action: 'grant-master', target: user_id });
  return u;
}

// Tombstone a user - never hard-deleted: audit attribution must stay
// resolvable, and the id can't be re-registered to squash old history.
// Owner can't be removed; nobody removes a higher-clearance user.
export function removeUser(tree, root, actorToken, { user_id }) {
  const { user: actor } = verifySession(tree, actorToken);
  if (!canDo(actor, 'remove-users', '*'))
    fail('remove-users capability required');
  const u = tree.users[user_id];
  if (!u) fail(`unknown user '${user_id}'`);
  if (u.clearance === 'owner') fail('the owner cannot be removed');
  if (CLEARANCES.indexOf(u.clearance) >= CLEARANCES.indexOf(actor.clearance))
    fail('cannot remove a user at or above your clearance');
  u.status = 'removed';
  u.removed_at = new Date().toISOString();
  u.removed_by = actor.user_id;
  saveTree(tree, root);
  signedAudit(root, { actor: actor.user_id, action: 'remove-user', target: user_id });
  return u;
}

// ---- roster: seats used vs the org's installed plan grant -----------------
// Seat accounting counts ACTIVE HUMAN users only - agents (kind 'model')
// never count against the package. The cap lives on the org's own
// license grant at state/org-grant.json (vendor-signed); absent grant =
// unlicensed local mode, cap display only.
export function roster(tree, root) {
  const users = Object.values(tree.users || {});
  const humans = users.filter((u) => u.kind === 'human' && u.status === 'active').length;
  const models = users.filter((u) => u.kind === 'model' && u.status === 'active').length;
  const removed = users.filter((u) => u.status === 'removed').length;
  const locked = users.filter((u) => u.status === 'locked-out').length;
  let users_cap = null, projects_cap = null, plan = null, cap_source = null;
  const grantPath = join(root, 'state', 'org-grant.json');
  if (existsSync(grantPath)) {
    try {
      const g = JSON.parse(readFileSync(grantPath, 'utf8'));
      users_cap = typeof g.max_users === 'number' ? g.max_users : null;
      projects_cap = typeof g.max_projects === 'number' ? g.max_projects : null;
      plan = g.plan || g.licensee?.plan || null;
      if (users_cap !== null) cap_source = 'signed-grant';
    } catch { /* corrupt grant -> unlicensed display, never blocks */ }
  }
  // Declared capacity: activated serials stack entitlements (Solo = 1
  // seat + 3 slots, add-ons sum). Signed grant still wins when present.
  const purchased = purchasedCapacity(root);
  if (users_cap === null && purchased.seats > 0) { users_cap = purchased.seats; cap_source = 'purchased'; }
  // Local and Pro have unlimited projects; only the legacy Solo contract
  // (or a signed org grant above) carries a project cap.
  if (projects_cap === null && purchased.solo && purchased.projects > 0 && subscriptionStatus(root).plan === 'solo')
    projects_cap = purchased.projects;
  const projects_active = Object.values(tree.projects || {})
    .filter((p) => !p.example && p.lifecycle !== 'archived' && p.lifecycle !== 'canceled').length;
  return {
    users_active: humans, users_cap, plan, cap_source,
    projects_active, projects_cap,
    purchased: { seats: purchased.seats, projects: purchased.projects, packs: purchased.packs },
    by_kind: { human: humans, model: models },
    locked_out: locked, tombstoned: removed,
    over_cap: users_cap !== null && humans > users_cap,
    over_project_cap: projects_cap != null && projects_active > projects_cap,
  };
}

export function unassignProject(tree, root, actorToken, { user_id, project_id }) {
  const { user: actor } = verifySession(tree, actorToken);
  if (!isAdminFor(actor, project_id) && !canDo(actor, 'assign-projects', project_id)
      && !canDo(actor, 'assign-projects', '*'))
    fail('admin-for-project or assign-projects required');
  const u = tree.users[user_id];
  if (!u) fail(`unknown user '${user_id}'`);
  const p = tree.projects[project_id];
  if (!p) fail(`unknown project '${project_id}'`);
  p.assigned_users = p.assigned_users.filter((x) => x !== user_id);
  u.assigned = (u.assigned || []).filter((x) => x !== project_id);
  // Revoke any outstanding checkouts for this (user, project) while
  // preserving other projects and all audit history.
  let revokedCheckouts = 0;
  for (const [hash, co] of Object.entries(tree.checkouts || {})) {
    if (co.user_id === user_id && co.project_id === project_id) {
      delete tree.checkouts[hash];
      revokedCheckouts++;
    }
  }
  if (p.state === 'checked-out' && p.checked_out_by === user_id) {
    p.state = 'available';
    delete p.checked_out_by;
    delete p.checked_out_at;
  }
  // Release any held project-specific locker tool checkouts and revoke live
  // material grants tied to this (user, project) so held tools cannot grant
  // new material access after unassignment.
  if (tree.locker && tree.locker.tools) {
    const nowIso = new Date().toISOString();
    for (const tool of Object.values(tree.locker.tools)) {
      if (tool.checkouts && tool.checkouts[user_id]?.project_id === project_id) {
        delete tool.checkouts[user_id];
      }
      if (tool.grants) {
        for (const g of Object.values(tool.grants)) {
          if (g.user_id === user_id && g.project_id === project_id && !g.revoked_at) {
            g.revoked_at = nowIso;
            g.revoke_reason = 'unassigned from project';
          }
        }
      }
    }
  }
  saveTree(tree, root);
  signedAudit(root, { actor: actor.user_id, action: 'unassign', target: `${user_id}->${project_id}` });
  if (revokedCheckouts > 0) {
    signedAudit(root, { actor: actor.user_id, action: 'checkout-revoked', target: `${user_id}->${project_id}` });
  }
  return p;
}

// ---- invites ---------------------------------------------------------------
// Admin issues a single-use, expiring invite token. The invitee redeems it
// with their own password. Rescinding kills the invite before redemption.
// Clearance and project assignments are baked in at issue time.

export function issueInvite(tree, root, adminToken, { user_id, kind = 'human', clearance = 'viewer', projects = [], ttlMs = 48 * 60 * 60 * 1000 }) {
  const { user: admin } = verifySession(tree, adminToken);
  const scoped = admin.clearance === 'admin'
    && projects.every((p) => (admin.admin_scope || []).includes(p));
  if (!isTop(admin) && !canDo(admin, 'invite-users') && !scoped)
    fail('invite-users capability or admin clearance required');
  validateSlugId(user_id, 'user_id');
  if (!USER_KINDS.includes(kind)) fail(`bad kind '${kind}'`);
  if (!CLEARANCES.includes(clearance) || clearance === 'owner')
    fail(`bad clearance '${clearance}'`);
  // An invite can never mint powers the inviter doesn't hold: scoped
  // admins can only invite within their ladder rung and their projects.
  if (!isTop(admin)) {
    if (CLEARANCES.indexOf(clearance) >= CLEARANCES.indexOf('master'))
      fail('only master/owner can invite master-level users');
    if (admin.clearance === 'admin' && CLEARANCES.indexOf(clearance) > CLEARANCES.indexOf('admin'))
      fail(`cannot invite at clearance above your own`);
  }
  if (tree.users[user_id]) fail(`user '${user_id}' already exists`);
  for (const p of projects) {
    if (!tree.projects[p]) fail(`unknown project '${p}'`);
  }
  const token = `qti_${randomBytes(24).toString('hex')}`;
  tree.invites[tokenHash(token)] = {
    user_id, kind, clearance, projects,
    issued_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + ttlMs).toISOString(),
  };
  saveTree(tree, root);
  signedAudit(root, { actor: admin.user_id, action: 'invite-issued', target: user_id });
  return { invite_token: token, user_id, expires_in_ms: ttlMs };
}

export function redeemInvite(tree, root, token, { password, public_key = null }) {
  const inv = tree.invites[tokenHash(String(token || ''))];
  if (!inv) fail('no such invite');
  if (Date.now() > Date.parse(inv.expires_at)) fail('invite expired');
  const u = addUser(tree, {
    user_id: inv.user_id, kind: inv.kind, password,
    public_key, clearance: inv.clearance,
  });
  for (const p of inv.projects) {
    tree.projects[p].assigned_users.push(u.user_id);
    u.assigned.push(p);
  }
  delete tree.invites[tokenHash(token)];
  saveTree(tree, root);
  signedAudit(root, { actor: u.user_id, action: 'invite-redeemed' });
  return u;
}

// Rescind by invite token OR by pending user_id.
export function rescindInvite(tree, root, adminToken, query) {
  const { user: admin } = verifySession(tree, adminToken);
  if (!isTop(admin) && !canDo(admin, 'revoke-invites') && !canDo(admin, 'invite-users'))
    fail('revoke-invites capability or admin clearance required');
  let key = tokenHash(String(query || ''));
  if (!tree.invites[key]) {
    key = Object.keys(tree.invites).find((k) => tree.invites[k].user_id === query);
    if (!key) fail('no pending invite matches');
  }
  const target = tree.invites[key].user_id;
  delete tree.invites[key];
  saveTree(tree, root);
  signedAudit(root, { actor: admin.user_id, action: 'invite-rescinded', target });
  return { rescinded: target };
}

export function lockUser(tree, userId, locked = true) {
  const u = tree.users[userId];
  if (!u) fail(`unknown user '${userId}'`);
  if (userId === tree.admin_id) fail('cannot lock out the owner');
  u.status = locked ? 'locked-out' : 'active';
  return u;
}

// Explicit content-tier grant for a specific user (admin only) - this is
// how a worker earns 'confidential' or 'restricted' visibility without
// becoming admin.
export function grantTier(tree, root, adminToken, userId, tier) {
  const { user: admin } = verifySession(tree, adminToken);
  // Tier grants affect file visibility across ALL projects - master/owner
  // or manage-access at '*' only.
  if (!isTop(admin) && !canDo(admin, 'manage-access', '*')) fail('admin clearance required');
  if (tier !== null && !TIERS.includes(tier)) fail(`bad tier '${tier}'`);
  const u = tree.users[userId];
  if (!u) fail(`unknown user '${userId}'`);
  if (tier === null) delete u.max_tier; else u.max_tier = tier;
  saveTree(tree, root);
  signedAudit(root, { actor: admin.user_id, action: 'grant-tier', target: `${userId}:${tier}` });
  return u;
}

// ---- authentication (tree gate) --------------------------------------------

export function authenticate(tree, root, { user_id, password, second_factor }) {
  const u = tree.users[user_id];
  // Identical failure for unknown users and bad passwords - distinct
  // errors would enumerate valid user_ids to anyone who can reach auth.
  if (!u || !u.password || !verifyPassword(password, u.password))
    fail('invalid credentials');
  if (u.status !== 'active') fail(`user '${user_id}' is ${u.status}`);
  if (u.two_factor) {
    if (u.two_factor.kind === 'totp') {
      if (consumeSecondFactor(u, second_factor) === null)
        fail('second factor required or invalid');
    } else {
      fail(`second factor provider '${u.two_factor.kind}' not yet wired`);
    }
  }
  const token = `qts_${randomBytes(24).toString('hex')}`;
  tree.sessions[tokenHash(token)] = {
    user_id, issued_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
  };
  saveTree(tree, root);
  signedAudit(root, { actor: user_id, action: 'authenticate' });
  return token;
}

export function verifySession(tree, token, at = Date.now()) {
  const s = tree.sessions[tokenHash(String(token || ''))];
  if (!s) fail('no session');
  if (at > Date.parse(s.expires_at)) fail('session expired');
  const u = tree.users[s.user_id];
  if (!u || u.status !== 'active') fail('session user not active');
  return { user: u, session: s };
}

// ---- project ACL (project gate) --------------------------------------------

export function registerTreeProject(tree, root, { project_id, canonical_root, required_clearance = 'viewer', description_ref = null, locker_tools = [], content_policy = [], require_2fa = false, disclosure_cap = 1, lifecycle = 'active' }) {
  validateSlugId(project_id, 'project_id');
  if (!CLEARANCES.includes(required_clearance)) fail(`bad clearance '${required_clearance}'`);
  if (!PROJECT_LIFECYCLES.includes(lifecycle)) fail(`bad lifecycle '${lifecycle}'`);
  validateToolList(locker_tools);
  for (const r of content_policy) {
    if (!r || typeof r.pattern !== 'string' || !TIERS.includes(r.tier))
      fail(`bad content_policy rule ${JSON.stringify(r)}`);
  }
  if (typeof disclosure_cap !== 'number' || disclosure_cap <= 0 || disclosure_cap > 1)
    fail(`bad disclosure_cap '${disclosure_cap}' (fraction 0..1)`);
  tree.projects[project_id] = {
    project_id, canonical_root, required_clearance,
    assigned_users: [],
    description_ref,
    locker_tools,
    files_manifest: null,
    content_policy,
    require_2fa,
    disclosure_cap,
    state: 'available',
    lifecycle,
    status_line: null,
    next_steps: [],
    description: null,
    // What done looks like and what it takes: the manager-facing brief.
    // deliverables: [{id, name, done, done_at, done_by, requires}]
    // needs: {people:[], tools:[], materials:[]}
    deliverables: [],
    needs: { people: [], tools: [], materials: [] },
    registered_at: new Date().toISOString(),
  };
  const restored = restoredBrief(canonical_root, project_id);
  if (restored) {
    const { description, status_line, next_steps, deliverables, needs, last_checkpoint } = restored;
    Object.assign(tree.projects[project_id], {
      description, status_line, next_steps,
      deliverables: deliverables.map((d) => ({ ...d, done_by: null })),
      needs: { people: [], tools: [], materials: [], ...needs },
      ...(last_checkpoint ? { last_checkpoint: { by: 'imported', ...last_checkpoint } } : {}),
    });
  }
  saveTree(tree, root);
  return tree.projects[project_id];
}

// Admin-only: set the human-readable status and next steps shown on the
// tree. Distinct from `state` (checkout lifecycle) - this is the "what
// is this project actually doing" line.
export function setProjectStatus(tree, root, adminToken, { project_id, status_line, next_steps }) {
  const { user: admin } = verifySession(tree, adminToken);
  if (!isAdminFor(admin, project_id)) fail('admin clearance for this project required');
  const p = tree.projects[project_id];
  if (!p) fail(`unknown project '${project_id}'`);
  if (status_line !== undefined) {
    if (status_line !== null && typeof status_line !== 'string') fail('status_line must be a string or null');
    p.status_line = status_line;
  }
  if (next_steps !== undefined) {
    if (!Array.isArray(next_steps) || next_steps.some((s) => typeof s !== 'string'))
      fail('next_steps must be an array of strings');
    p.next_steps = next_steps;
  }
  saveTree(tree, root);
  signedAudit(root, { actor: admin.user_id, action: 'project-status', target: project_id });
  return { ...p, ...projectContinuity(p) };
}

// The project brief: description, deliverable steps toward done, and the
// needs ledger (who / what tools / what materials). Admin-of-project only;
// every change is signed into the audit chain so the brief's history is
// attributable. Deliverables here are the MANAGER view - the signed scope
// manifest's `deliverables[].requires` governs run policy separately.
export function setProjectBrief(tree, root, adminToken, { project_id, description, deliverables, needs }) {
  const { user: admin } = verifySession(tree, adminToken);
  if (!isAdminFor(admin, project_id)) fail('admin clearance for this project required');
  const p = tree.projects[project_id];
  if (!p) fail(`unknown project '${project_id}'`);
  if (description !== undefined) {
    if (description !== null && (typeof description !== 'string' || description.length > 4000))
      fail('description must be a string <= 4000 chars or null');
    p.description = description;
  }
  if (deliverables !== undefined) {
    if (!Array.isArray(deliverables)) fail('deliverables must be an array');
    if (deliverables.length > 200) fail('deliverables cap is 200');
    const ids = new Set();
    for (const d of deliverables) {
      if (!d || typeof d.id !== 'string' || !SLUG_PATTERN.test(d.id)) fail(`bad deliverable id '${d && d.id}'`);
      if (ids.has(d.id)) fail(`duplicate deliverable '${d.id}'`);
      ids.add(d.id);
      if (typeof d.name !== 'string' || !d.name.trim()) fail(`deliverable '${d.id}' needs a name`);
      if (d.requires !== undefined && (typeof d.requires !== 'object' || d.requires === null || Array.isArray(d.requires)))
        fail(`deliverable '${d.id}' has a malformed requires block`);
    }
    p.deliverables = deliverables.map((d) => {
      const prev = (p.deliverables || []).find((x) => x.id === d.id);
      const done = d.done === true || (prev && prev.done === true && d.done !== false);
      return {
        id: d.id, name: d.name.trim(), done,
        done_at: done ? (prev && prev.done_at) || new Date().toISOString() : null,
        done_by: done ? (prev && prev.done_by) || admin.user_id : null,
        requires: d.requires || {},
      };
    });
  }
  if (needs !== undefined) {
    if (typeof needs !== 'object' || needs === null || Array.isArray(needs)) fail('needs must be an object');
    const clean = {};
    for (const k of ['people', 'tools', 'materials']) {
      if (needs[k] !== undefined) {
        if (!Array.isArray(needs[k]) || needs[k].some((s) => typeof s !== 'string' || s.length > 200))
          fail(`needs.${k} must be an array of short strings`);
        clean[k] = needs[k].slice(0, 50);
      }
    }
    p.needs = { people: [], tools: [], materials: [], ...clean };
  }
  saveTree(tree, root);
  signedAudit(root, { actor: admin.user_id, action: 'project-brief', target: project_id });
  return { ...p, ...projectContinuity(p) };
}

// Flip one deliverable's done flag without rewriting the whole list -
// used by the workspace checklist. Anyone entitled to the project can
// mark progress; attribution lands on their id.
export function markDeliverable(tree, root, token, { project_id, deliverable_id, done }) {
  const { user } = verifySession(tree, token);
  const p = tree.projects[project_id];
  if (!p) fail(`unknown project '${project_id}'`);
  if (!canAccessProject(tree, user, project_id))
    fail('not assigned to this project');
  const d = (p.deliverables || []).find((x) => x.id === deliverable_id);
  if (!d) fail(`unknown deliverable '${deliverable_id}'`);
  d.done = done === true;
  d.done_at = d.done ? new Date().toISOString() : null;
  d.done_by = d.done ? user.user_id : null;
  saveTree(tree, root);
  signedAudit(root, { actor: user.user_id, action: d.done ? 'deliverable-done' : 'deliverable-reopened', target: `${project_id}:${deliverable_id}` });
  return { ...d, ...projectContinuity(p) };
}

export function assignProject(tree, root, adminToken, { user_id, project_id }) {
  const { user: admin } = verifySession(tree, adminToken);
  if (!isAdminFor(admin, project_id) && !canDo(admin, 'assign-projects', project_id)
      && !canDo(admin, 'assign-projects', '*'))
    fail('admin-for-project or assign-projects required');
  if (!tree.users[user_id]) fail(`unknown user '${user_id}'`);
  const p = tree.projects[project_id];
  if (!p) fail(`unknown project '${project_id}'`);
  if (!p.assigned_users.includes(user_id)) p.assigned_users.push(user_id);
  if (!tree.users[user_id].assigned.includes(project_id))
    tree.users[user_id].assigned.push(project_id);
  saveTree(tree, root);
  signedAudit(root, { actor: admin.user_id, action: 'assign', target: `${user_id}->${project_id}` });
  return p;
}

// Centralized project access gate: active owner/master and in-scope project
// admins are retained; all non-admin workers require explicit, consistent
// project assignment (both project.assigned_users and user.assigned must agree).
// Clearance filters content visibility only and never substitutes for assignment.
export function canAccessProject(tree, user, projectId) {
  if (!tree || !tree.projects || !user) return false;
  const p = tree.projects[projectId];
  if (!p) return false;
  if (user.status !== 'active') return false;
  if (isAdminFor(user, projectId)) return true;
  const inProject = Array.isArray(p.assigned_users) && p.assigned_users.includes(user.user_id);
  const inUser = Array.isArray(user.assigned) && user.assigned.includes(projectId);
  return inProject && inUser;
}

// ---- content visibility ----------------------------------------------------
// Effective tier: clearance map, overridable per user via max_tier grant.
// viewer->public, operator->internal, admin->restricted; 'confidential'
// is reachable ONLY by explicit grant - IP protection by default.

const CLEARANCE_TIER = { viewer: 'public', operator: 'internal', admin: 'restricted', master: 'restricted', owner: 'restricted' };

export function effectiveTier(user) {
  const base = CLEARANCE_TIER[user.clearance] || 'public';
  if (user.max_tier && TIERS.includes(user.max_tier)) {
    return TIERS.indexOf(user.max_tier) > TIERS.indexOf(base) ? user.max_tier : base;
  }
  return base;
}

// Which files in the project's manifest may this user see on checkout?
export function visibleFiles(tree, user, projectId) {
  const p = tree.projects[projectId];
  if (!p) fail(`unknown project '${projectId}'`);
  if (!canAccessProject(tree, user, projectId))
    fail(`access denied: '${user?.user_id}' is not authorized for '${projectId}'`);
  const tierIdx = TIERS.indexOf(effectiveTier(user));
  const manifest = (p.files_manifest && p.files_manifest.files) || {};
  const allowed = [];
  let denied = 0;
  for (const [rel, meta] of Object.entries(manifest)) {
    const fileTier = TIERS.indexOf(meta.tier || 'internal');
    if (fileTier <= tierIdx) allowed.push(rel); else denied++;
  }
  return { allowed, denied, user_tier: TIERS[tierIdx] };
}

// The enforcement point: any file read the control plane serves to a
// checked-out worker goes through this gate. Denied paths are refused
// with no content and no hint of what exists there.
export function assertFileAllowed(visibility, relPath) {
  const norm = String(relPath).replaceAll('/', '\\');
  if (!visibility.allowed.includes(norm))
    fail(`file access denied: '${norm}' is above your clearance`);
  return true;
}

// ---- checkouts -------------------------------------------------------------

export function checkout(tree, root, token, projectId, { ttlMs = 4 * 60 * 60 * 1000, second_factor } = {}) {
  // Whole read-check-write span under the tree lock, on a FRESH load: the
  // caller's `tree` may be stale and another process may have checked the
  // project out since.
  acquireTreeLock(root);
  try {
    const fresh = loadTree(root);
    const { user } = verifySession(fresh, token);
    sweepExpiredCheckouts(fresh, root);
    const proj = fresh.projects[projectId];
    if (proj && proj.require_2fa) {
      if (!user.two_factor)
        fail(`project '${projectId}' requires two-factor enrollment first`);
      if (consumeSecondFactor(user, second_factor) === null)
        fail('project checkout requires fresh second factor');
    }
    if (!canAccessProject(fresh, user, projectId)) {
      signedAudit(root, { actor: user.user_id, action: 'checkout-denied', target: projectId });
      fail(`access denied: not assigned to '${projectId}'`);
    }
    const p = proj;
    // Lifecycle gate: only 'active' projects take checkouts. Proposed /
    // finished / canceled / archived projects are closed to work.
    if (p.lifecycle && p.lifecycle !== 'active') {
      signedAudit(root, { actor: user.user_id, action: 'checkout-denied', target: projectId });
      fail(`project '${projectId}' is ${p.lifecycle} - checkouts are closed`);
    }
    if (p.state === 'checked-out' && p.checked_out_by !== user.user_id)
      fail(`project '${projectId}' is checked out by '${p.checked_out_by}'`);
    const coToken = `qtc_${randomBytes(24).toString('hex')}`;
    const now = new Date();
    p.state = 'checked-out';
    p.checked_out_by = user.user_id;
    p.checked_out_at = now.toISOString();
    fresh.checkouts[tokenHash(coToken)] = {
      user_id: user.user_id, project_id: projectId,
      issued_at: now.toISOString(),
      expires_at: new Date(now.getTime() + ttlMs).toISOString(),
    };
    const visibility = visibleFiles(fresh, user, projectId);
    // Cumulative-disclosure enforcement: per-worker union of every path
    // ever served across all checkouts must stay under the project cap.
    if (p.files_manifest && p.files_manifest.files && p.canonical_root) {
      const cap = p.disclosure_cap ?? 1;
      try {
        enforceDisclosureCap(p.canonical_root, {
          userId: user.user_id, projectId,
          allowedPaths: visibility.allowed || [],
          manifestCount: Object.keys(p.files_manifest.files).length,
          cap,
        });
      } catch (e) {
        recordVerdict(p.canonical_root, {
          worker_id: user.user_id, project_id: projectId,
          verdict: 'disclosure-denied', detail: e.message,
        });
        throw e;
      }
    }
    saveTree(fresh, root);
    signedAudit(root, { actor: user.user_id, action: 'checkout', target: projectId });
    return {
      checkout_token: coToken, project_id: projectId, user_id: user.user_id,
      visibility,
    };
  } finally { releaseTreeLock(root); }
}

// Verifies a checkout token is live (exists + not expired). Expired tokens
// are invalid for use but do not silently free the project - the holder is
// still recorded until swept.
export function verifyCheckout(tree, coToken, at = Date.now()) {
  const co = tree.checkouts[tokenHash(String(coToken || ''))];
  if (!co) fail('no such checkout');
  if (co.expires_at && at > Date.parse(co.expires_at)) fail('checkout expired');
  const holder = tree.users?.[co.user_id];
  if (!holder || !canAccessProject(tree, holder, co.project_id))
    fail(`checkout revoked: '${co.user_id}' is no longer authorized for '${co.project_id}'`);
  return co;
}

// Expired checkouts stop blocking the project: release the held state and
// audit each expiry. Returns the released entries.
export function sweepExpiredCheckouts(tree, root, at = Date.now()) {
  const released = [];
  for (const [hash, co] of Object.entries(tree.checkouts)) {
    if (co.expires_at && at <= Date.parse(co.expires_at)) continue;
    delete tree.checkouts[hash];
    const p = tree.projects[co.project_id];
    if (p && p.state === 'checked-out' && p.checked_out_by === co.user_id) {
      p.state = 'available';
      delete p.checked_out_by;
      delete p.checked_out_at;
    }
    released.push(co);
    signedAudit(root, {
      actor: co.user_id, action: 'checkout-expired', target: co.project_id,
    });
  }
  if (released.length) saveTree(tree, root);
  return released;
}

export function checkin(tree, root, coToken, { sessionToken = null, note = null, projectId = null } = {}) {
  acquireTreeLock(root);
  try {
    const fresh = loadTree(root);
    let co, coKey = tokenHash(String(coToken || ''));
    if (coToken) {
      co = fresh.checkouts[coKey];
    } else if (sessionToken && projectId) {
      // Session-bound resolution: find the caller's live checkout on the
      // project. The raw qtc_ token never needs to transit the dashboard.
      const { user } = verifySession(fresh, sessionToken);
      for (const [h, c] of Object.entries(fresh.checkouts)) {
        if (c.project_id === projectId && c.user_id === user.user_id) { co = c; coKey = h; break; }
      }
      if (!co) fail(`no live checkout for '${projectId}'`);
    }
    if (!co) fail('no such checkout');
    if (co.expires_at && Date.now() > Date.parse(co.expires_at))
      fail('checkout expired - it has been (or will be) swept');
    // When a session is supplied (HTTP endpoint), the caller must BE the
    // checkout owner - a leaked qtc_ token alone is not enough there.
    if (sessionToken) {
      const { user } = verifySession(fresh, sessionToken);
      if (user.user_id !== co.user_id)
        fail('checkout belongs to a different user');
    }
    const holder = fresh.users?.[co.user_id];
    if (!holder || !canAccessProject(fresh, holder, co.project_id))
      fail(`checkout revoked: '${co.user_id}' is no longer authorized for '${co.project_id}'`);
    const p = fresh.projects[co.project_id];
    if (note !== null && note !== undefined) {
      // A check-in without a status note leaves context asserted, not
      // recorded: the note lands in the signed chain AND on the project.
      if (typeof note !== 'string' || note.length > 500) fail('bad note');
      if (p) p.last_checkpoint = { by: co.user_id, at: new Date().toISOString(), note };
      appendAudit(auditPath(root), {
        actor: co.user_id, action: 'checkpoint', target: co.project_id,
        signingKey: loadProjectSigningKey(root),
        extra: { ...classifyAction('checkpoint'), note },
      });
    }
    delete fresh.checkouts[coKey];
    if (p && p.state === 'checked-out' && p.checked_out_by === co.user_id) {
      p.state = 'available';
      delete p.checked_out_by;
      delete p.checked_out_at;
    }
    // Integrity check on return: did the project get mangled in translation?
    let drift = null;
    if (p && p.files_manifest && p.files_manifest.files) {
      const v = verifyFiles(p.files_manifest, p.canonical_root);
      drift = { ok: v.ok, changed: v.changed.length, missing: v.missing.length, unexpected: v.unexpected.length };
      recordVerdict(p.canonical_root, {
        worker_id: co.user_id, project_id: co.project_id,
        verdict: v.ok ? 'clean' : 'drifted',
        detail: `${v.changed.length}c/${v.missing.length}m/${v.unexpected.length}u`,
      });
      if (!v.ok) {
        signedAudit(root, {
          actor: 'watcher', action: 'checkin-drift',
          target: `${co.project_id}:${v.changed.length}c/${v.missing.length}m/${v.unexpected.length}u`,
        });
      }
    }
    saveTree(fresh, root);
    signedAudit(root, { actor: co.user_id, action: 'checkin', target: co.project_id });
    return { checked_in: co.project_id, drift, ...(p ? projectContinuity(p) : {}) };
  } finally { releaseTreeLock(root); }
}
