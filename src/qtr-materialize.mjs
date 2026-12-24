// qtr-materialize.mjs - the locker's reserved gate, interface v1.
// Tool DECLARATIONS are non-secret; tool MATERIAL (the actual credential
// or config a tool represents) is sealed at rest and only ever exists as
// plaintext on the holder's side of the seal.
//
// The ceremony, end to end:
//
//   seal     owner/master seals material into the declaration, encrypted
//            to the tree LOCKBOX x25519 key (state/keys/lockbox.*) -
//            armored like every private key here, never exported
//   checkout worker must hold a live project checkout + the tool itself
//   2FA      materialization refuses without an enrolled TOTP and a
//            fresh, replay-proof code
//   re-seal  lockbox opens the material and re-seals it to the WORKER's
//            registered delivery key - the plaintext never persists
//   grant    a time-boxed grant record lands on the tool + audit chain
//   revoke   holder returns, or project admin/master revokes; expiry is
//            policy-bound (plaintext can't be clawed back - the audit
//            record is the accountability layer, same posture as the
//            rest of the system)

import { existsSync, mkdirSync } from 'node:fs';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  verifySession, isTop, isAdminFor, canDo, verifyTotp, saveTree, treeAudit, canAccessProject,
} from './qtr-tree.mjs';
import { sealPayload, openPayload, generateDeliveryKeypair } from './qtr-seal.mjs';
import { writePrivateKey, loadPrivateKeyPem, resolvePassphrase } from './qtr-keys.mjs';
import { lockerOf, checkoutTool } from './qtr-locker-gov.mjs';

function fail(message) {
  throw new Error(`qtr-materialize: ${message}`);
}

const DEFAULT_GRANT_TTL_MS = 4 * 60 * 60 * 1000;
const MAX_GRANT_TTL_MS = 24 * 60 * 60 * 1000;

// ---- lockbox -----------------------------------------------------------------------

function lockboxPaths(root) {
  const dir = join(root, 'state', 'keys');
  return { priv: join(dir, 'lockbox.x25519.pem'), pub: join(dir, 'lockbox.x25519.pub') };
}

// The lockbox is the tree's own delivery key: material at rest is sealed
// to it. Created lazily on first seal; armored when a passphrase is given.
export function ensureLockbox(root, { passphrase = null } = {}) {
  const p = lockboxPaths(root);
  if (existsSync(p.pub)) return { publicPem: readFileSync(p.pub, 'utf8'), privPath: p.priv, created: false };
  const kp = generateDeliveryKeypair();
  mkdirSync(join(root, 'state', 'keys'), { recursive: true });
  writePrivateKey(p.priv, kp.privatePem, { passphrase: passphrase || resolvePassphrase(null) });
  writeFileSync(p.pub, kp.publicPem, 'utf8');
  return { publicPem: kp.publicPem, privPath: p.priv, created: true };
}

function lockboxPrivate(root, keyPass) {
  const p = lockboxPaths(root);
  if (!existsSync(p.priv)) fail('no lockbox key - seal material first');
  return loadPrivateKeyPem(p.priv, { passphrase: keyPass });
}

// ---- seal material into a declaration ------------------------------------------------

export function sealMaterial(tree, root, actorToken, { tool_id, plaintext }) {
  const { user: actor } = verifySession(tree, actorToken);
  const t = lockerOf(tree).tools[tool_id];
  if (!t) fail(`no tool '${tool_id}'`);
  if (typeof plaintext !== 'string' || !plaintext.length) fail('material must be text');
  const own = t.owner === actor.user_id;
  if (!own && !(t.owner === 'org' && isTop(actor)))
    fail('only the tool owner (or master/owner for org tools) may seal material');
  const box = ensureLockbox(root);
  t.material = {
    v: 'qtr-material/1.0',
    ...sealPayload(plaintext, box.publicPem),
    sealed_by: actor.user_id, sealed_at: new Date().toISOString(),
  };
  if (!t.grants) t.grants = {};
  saveTree(tree, root);
  treeAudit(root, { actor: actor.user_id, action: 'tool-material-seal', target: tool_id });
  return { sealed: tool_id, lockbox_created: box.created };
}

// ---- worker delivery key --------------------------------------------------------------

// The worker registers the PUBLIC half of their delivery keypair
// (state/keys/delivery.x25519.pub, minted by `qtr keys --delivery`).
// Materialization re-seals to this key - the worker opens locally.
export function registerDeliveryKey(tree, root, actorToken, { publicPem, user_id = null }) {
  const { user: actor } = verifySession(tree, actorToken);
  const target = user_id || actor.user_id;
  if (target !== actor.user_id && !isTop(actor) && !canDo(actor, 'manage-access'))
    fail('only the user themselves (or manage-access/top) may register a delivery key');
  if (typeof publicPem !== 'string' || !publicPem.includes('PUBLIC KEY'))
    fail('publicPem must be a PEM public key');
  const u = tree.users[target];
  if (!u) fail(`unknown user '${target}'`);
  u.delivery_pubkey = publicPem;
  saveTree(tree, root);
  return { user_id: target, delivery_key: 'registered' };
}

// ---- the ceremony ---------------------------------------------------------------------

export function materialize(tree, root, actorToken, {
  tool_id, project_id, second_factor = null, keyPass = null,
  ttlMs = DEFAULT_GRANT_TTL_MS,
} = {}) {
  const { user: actor } = verifySession(tree, actorToken);
  const t = lockerOf(tree).tools[tool_id];
  if (!t) fail(`no tool '${tool_id}'`);
  if (!t.material) fail(`tool '${tool_id}' carries no sealed material`);
  if (!t.grants) t.grants = {};
  if (ttlMs > MAX_GRANT_TTL_MS) fail(`grant ttl exceeds the ${MAX_GRANT_TTL_MS / 3600000}h ceiling`);

  // 2FA is part of the ceremony, not optional hardening.
  if (!actor.two_factor) fail('materialization requires 2FA - enroll first (qtr user, enroll2fa)');
  const ctr = verifyTotp(actor.two_factor.secret_b32, second_factor,
    Date.now(), actor.two_factor.last_counter ?? null);
  if (ctr === null) fail('bad or replayed second factor');
  actor.two_factor.last_counter = ctr;

  if (!actor.delivery_pubkey)
    fail('no delivery key registered - run qtr keys --delivery and register the .pub');

  // checkout is the authorization layer; reuse its full gate and always
  // re-verify current project membership for org/project-scoped tools even
  // when a prior checkout record exists.
  const self = t.owner === actor.user_id;
  if (!self) {
    const targetProject = project_id || t.checkouts[actor.user_id]?.project_id;
    if (!targetProject || !canAccessProject(tree, actor, targetProject))
      fail(`access denied: '${actor.user_id}' is not authorized for project '${targetProject || ''}'`);
    if (t.checkouts[actor.user_id]?.project_id && project_id && t.checkouts[actor.user_id].project_id !== project_id)
      fail(`held checkout is for '${t.checkouts[actor.user_id].project_id}', not '${project_id}'`);
  }
  if (!t.checkouts[actor.user_id]) checkoutTool(tree, root, actorToken, { tool_id, project_id });
  const co = t.checkouts[actor.user_id];

  // lockbox opens at rest, re-seals to the worker; plaintext touches memory only
  const material = openPayload(t.material, lockboxPrivate(root, keyPass));
  const sealed = sealPayload(material, actor.delivery_pubkey);

  const grant_id = `mgr-${randomBytes(6).toString('hex')}`;
  const grant = {
    grant_id, user_id: actor.user_id, project_id: co.project_id,
    issued_at: new Date().toISOString(), ttl_ms: ttlMs,
    expires_at: new Date(Date.now() + ttlMs).toISOString(),
    revoked_at: null,
    sealed_material: sealed, // ciphertext to the worker's key - safe at rest
  };
  t.grants[grant_id] = grant;
  saveTree(tree, root);
  treeAudit(root, {
    actor: actor.user_id, action: 'tool-materialize', target: tool_id,
  });
  return { grant_id, tool_id, expires_at: grant.expires_at, sealed_material: sealed };
}

// Local open: the worker's install decrypts with their delivery private
// key. The tree never sees the plaintext it issued. Expired/revoked
// grants refuse to open - policy enforcement at the last mile.
export function openGrantMaterial(tree, root, actorToken, { tool_id, deliveryPrivatePem, keyPass = null }) {
  const { user: actor } = verifySession(tree, actorToken);
  const t = lockerOf(tree).tools[tool_id];
  if (!t) fail(`no tool '${tool_id}'`);
  const live = Object.values(t.grants || {}).find((g) =>
    g.user_id === actor.user_id && !g.revoked_at && Date.parse(g.expires_at) > Date.now());
  if (!live) fail(`no live material grant on '${tool_id}'`);
  if (live.project_id && !canAccessProject(tree, actor, live.project_id))
    fail(`access denied: '${actor.user_id}' is no longer authorized for project '${live.project_id}'`);
  const priv = deliveryPrivatePem
    || loadPrivateKeyPem(join(root, 'state', 'keys', 'delivery.x25519.pem'), { passphrase: keyPass });
  return openPayload(live.sealed_material, priv);
}

// ---- revoke + view ----------------------------------------------------------------------

export function revokeMaterial(tree, root, actorToken, { tool_id, grant_id, reason = '' }) {
  const { user: actor } = verifySession(tree, actorToken);
  const t = lockerOf(tree).tools[tool_id];
  if (!t) fail(`no tool '${tool_id}'`);
  const g = (t.grants || {})[grant_id];
  if (!g) fail(`no grant '${grant_id}'`);
  const holder = g.user_id === actor.user_id;
  const projAdmin = g.project_id && isAdminFor(actor, g.project_id);
  if (!holder && !projAdmin && !isTop(actor))
    fail('only the holder, the project admin, or master/owner may revoke a material grant');
  if (g.revoked_at) fail(`grant '${grant_id}' already revoked`);
  g.revoked_at = new Date().toISOString();
  g.revoke_reason = String(reason).slice(0, 300);
  saveTree(tree, root);
  treeAudit(root, {
    actor: actor.user_id, action: 'tool-material-revoke', target: `${tool_id}:${grant_id}`,
  });
  return { revoked: grant_id, by: holder ? 'holder' : projAdmin ? 'project-admin' : 'top' };
}

// Grant status for a tool: live / expired / revoked. Expiry is policy -
// the audit trail is what makes a stale grant provable, not undeletable.
export function materialGrants(tree, actorToken, { tool_id = null } = {}) {
  const { user: actor } = verifySession(tree, actorToken);
  const now = Date.now();
  const out = [];
  for (const [tid, t] of Object.entries(lockerOf(tree).tools)) {
    if (tool_id && tid !== tool_id) continue;
    for (const g of Object.values(t.grants || {})) {
      const visible = g.user_id === actor.user_id || isTop(actor)
        || (g.project_id && isAdminFor(actor, g.project_id));
      if (!visible) continue;
      out.push({
        grant_id: g.grant_id, tool_id: tid, user_id: g.user_id,
        project_id: g.project_id, issued_at: g.issued_at, expires_at: g.expires_at,
        status: g.revoked_at ? 'revoked'
          : Date.parse(g.expires_at) < now ? 'expired' : 'live',
      });
    }
  }
  return out;
}
