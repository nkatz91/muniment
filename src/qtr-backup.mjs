// qtr-backup.mjs - passphrase-encrypted state archives. state/ holds the
// signing keys, tree, and delivery index: lose it and every attribution
// claim dies. Backup is a single JSON file - the whole directory's bytes
// inside an AES-256-GCM envelope keyed by PBKDF2(passphrase).
//
//   qtr backup state-backup.qtbck -p <pw>
//   qtr restore state-backup.qtbck -p <pw> [--to <dir>]

import {
  readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, existsSync,
} from 'node:fs';
import { join, relative, dirname, sep } from 'node:path';
import {
  randomBytes, pbkdf2Sync, createCipheriv, createDecipheriv,
} from 'node:crypto';

export const BACKUP_SCHEMA = 'qtr-backup/1.0';
const ITERATIONS = 210_000;

function fail(message) { throw new Error(`qtr-backup: ${message}`); }

function* walk(dir) {
  for (const ent of readdirSync(dir)) {
    const p = join(dir, ent);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (statSync(p).isFile()) yield p;
  }
}

function derive(passphrase, salt) {
  return pbkdf2Sync(passphrase, salt, ITERATIONS, 32, 'sha256');
}

// Archive state/ under root into an encrypted backup file object.
export function createBackup(root, passphrase) {
  if (typeof passphrase !== 'string' || passphrase.length < 8)
    fail('passphrase must be at least 8 characters');
  const stateDir = join(root, 'state');
  if (!existsSync(stateDir)) fail(`no state/ under ${root}`);
  const files = {};
  for (const p of walk(stateDir)) {
    const rel = relative(stateDir, p).split(sep).join('/');
    files[rel] = readFileSync(p).toString('base64');
  }
  const payload = Buffer.from(JSON.stringify({
    backed_up_at: new Date().toISOString(), files,
  }), 'utf8');
  const salt = randomBytes(16), iv = randomBytes(12);
  const key = derive(passphrase, salt);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  const data = Buffer.concat([cipher.update(payload), cipher.final()]);
  return {
    schema: BACKUP_SCHEMA,
    kdf: { name: 'pbkdf2', digest: 'sha256', iterations: ITERATIONS, salt: salt.toString('base64') },
    cipher: { name: 'aes-256-gcm', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64') },
    data: data.toString('base64'),
    file_count: Object.keys(files).length,
  };
}

// Decrypt a backup object and write its files under dest/state.
export function restoreBackup(backup, destDir, passphrase) {
  if (backup?.schema !== BACKUP_SCHEMA) fail(`bad schema '${backup?.schema}'`);
  const salt = Buffer.from(backup.kdf.salt, 'base64');
  const key = derive(passphrase, salt);
  const tag = Buffer.from(backup.cipher.tag, 'base64');
  if (tag.length !== 16) fail('bad auth tag length');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(backup.cipher.iv, 'base64'), { authTagLength: 16 });
  decipher.setAuthTag(tag);
  let payload;
  try {
    payload = Buffer.concat([decipher.update(Buffer.from(backup.data, 'base64')), decipher.final()]);
  } catch { fail('decrypt failed - wrong passphrase or corrupted backup'); }
  const { files } = JSON.parse(payload.toString('utf8'));
  const stateDir = join(destDir, 'state');
  for (const [rel, b64] of Object.entries(files)) {
    const target = join(stateDir, rel);
    // Path-safety: a crafted backup must not escape destDir.
    if (!target.startsWith(stateDir + sep) && target !== stateDir)
      fail(`unsafe path in backup: '${rel}'`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, Buffer.from(b64, 'base64'));
  }
  return { restored: Object.keys(files).length, to: stateDir };
}
