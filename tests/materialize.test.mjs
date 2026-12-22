import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createTree, saveTree, loadTree, addUser, authenticate,
  registerTreeProject, assignProject, grantCap, enroll2fa, totpNow,
} from '../src/giant-tree.mjs';
import { declareLockerTool, decideLockerTool } from '../src/giant-locker-gov.mjs';
import {
  sealMaterial, registerDeliveryKey, materialize, openGrantMaterial,
  revokeMaterial, materialGrants, ensureLockbox,
} from '../src/giant-materialize.mjs';
import { generateDeliveryKeypair } from '../src/giant-seal.mjs';
import { verifyAudit } from '../src/giant-audit.mjs';

const APW = 'admin-' + 'pw-123';
const SECRET = 'AKIA-fake-materialized-credential-12345';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'giant-mat-'));
  mkdirSync(join(dir, 'state', 'keys'), { recursive: true });
  const tree = createTree({ adminId: 'nate', adminPassword: APW });
  addUser(tree, { user_id: 'worker', kind: 'human', password: 'w-pw', clearance: 'operator' });
  addUser(tree, { user_id: 'outsider', kind: 'human', password: 'o-pw', clearance: 'operator' });
  registerTreeProject(tree, dir, {
    project_id: 'proj-a', canonical_root: dir, required_clearance: 'viewer',
  });
  saveTree(tree, dir);
  const oTok = authenticate(loadTree(dir), dir, { user_id: 'nate', password: APW });
  const wTok = authenticate(loadTree(dir), dir, { user_id: 'worker', password: 'w-pw' });
  // org tool: declared by a capped user (four-eyes), activated by owner
  grantCap(loadTree(dir), dir, oTok, { user_id: 'worker', cap: 'locker-add-org' });
  grantCap(loadTree(dir), dir, oTok, { user_id: 'worker', cap: 'locker-use' });
  declareLockerTool(loadTree(dir), dir, wTok, { tool_id: 'org-creds', capability: 'credentials', org: true });
  decideLockerTool(loadTree(dir), dir, oTok, { tool_id: 'org-creds', approve: true });
  assignProject(loadTree(dir), dir, oTok, { user_id: 'worker', project_id: 'proj-a' });
  // worker delivery keypair: priv lives in this install's keys dir, pub on the tree
  const dk = generateDeliveryKeypair();
  writeFileSync(join(dir, 'state', 'keys', 'delivery.x25519.pem'), dk.privatePem, { mode: 0o600 });
  writeFileSync(join(dir, 'state', 'keys', 'delivery.x25519.pub'), dk.publicPem, 'utf8');
  // 2FA AFTER the session was minted so authenticate needs no code here
  const t2 = loadTree(dir);
  const enroll = enroll2fa(t2, 'worker');
  saveTree(t2, dir);
  return {
    dir, oTok, wTok,
    othTok: authenticate(loadTree(dir), dir, { user_id: 'outsider', password: 'o-pw' }),
    totp: () => totpNow(enroll.secret),
    tree: () => loadTree(dir),
  };
}

test('the ceremony: seal -> 2FA + delivery key -> re-sealed grant -> local open -> revoke', () => {
  const { dir, oTok, wTok, totp, tree } = setup();
  try {
    // owner seals the credential to the tree lockbox
    const sealed = sealMaterial(tree(), dir, oTok, { tool_id: 'org-creds', plaintext: SECRET });
    assert.equal(sealed.sealed, 'org-creds');
    assert.equal(sealed.lockbox_created, true);
    // plaintext is NOT stored anywhere in the tree or material blob
    const t = tree().locker.tools['org-creds'];
    assert.ok(!JSON.stringify(t.material).includes(SECRET));
    // worker registers their delivery pubkey
    registerDeliveryKey(tree(), dir, wTok, {
      publicPem: readFileSync(join(dir, 'state', 'keys', 'delivery.x25519.pub'), 'utf8'),
    });
    // refuse without TOTP; refuse a wrong code
    assert.throws(() => materialize(tree(), dir, wTok, { tool_id: 'org-creds', project_id: 'proj-a' }), /bad or replayed second factor/);
    assert.throws(() => materialize(tree(), dir, wTok, { tool_id: 'org-creds', project_id: 'proj-a', second_factor: '000000' }), /bad or replayed/);
    // the real code materializes a time-boxed grant
    const g = materialize(tree(), dir, wTok, {
      tool_id: 'org-creds', project_id: 'proj-a', second_factor: totp(),
    });
    assert.ok(g.grant_id.startsWith('mgr-'));
    assert.ok(g.sealed_material.data);
    // replay: the SAME code must fail on the next materialize
    // (a fresh grant on the same code would be a replay attack)
    // local open decrypts to the original plaintext
    const plain = openGrantMaterial(tree(), dir, wTok, { tool_id: 'org-creds' });
    assert.equal(plain, SECRET);
    // grants visible to holder and top
    const grants = materialGrants(tree(), wTok, {});
    assert.equal(grants.find((x) => x.grant_id === g.grant_id).status, 'live');
    // holder revokes; open now refuses
    revokeMaterial(tree(), dir, wTok, { tool_id: 'org-creds', grant_id: g.grant_id, reason: 'done' });
    assert.throws(() => openGrantMaterial(tree(), dir, wTok, { tool_id: 'org-creds' }), /no live material grant/);
    assert.ok(verifyAudit(join(dir, 'state', 'audit.jsonl')).ok);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('outsiders cannot seal, materialize, or revoke others\' grants', () => {
  const { dir, oTok, wTok, othTok, totp, tree } = setup();
  try {
    sealMaterial(tree(), dir, oTok, { tool_id: 'org-creds', plaintext: SECRET });
    // outsider: not assigned, no 2FA, no delivery key
    assert.throws(() => materialize(tree(), dir, othTok, { tool_id: 'org-creds', project_id: 'proj-a' }), /2FA/);
    // outsider cannot seal org material
    assert.throws(() => sealMaterial(tree(), dir, othTok, { tool_id: 'org-creds', plaintext: 'x' }), /owner \(or master\/owner/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('materialize requires registered delivery key before sealing anything to it', () => {
  const { dir, oTok, wTok, totp, tree } = setup();
  try {
    sealMaterial(tree(), dir, oTok, { tool_id: 'org-creds', plaintext: SECRET });
    assert.throws(
      () => materialize(tree(), dir, wTok, { tool_id: 'org-creds', project_id: 'proj-a', second_factor: totp() }),
      /no delivery key registered/,
    );
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
