// qtr-keys.mjs - encrypted private-key storage. Keys on disk are
// armored in 'QTR ENCRYPTED PRIVATE KEY' PEM blocks whose body is a
// base64 JSON envelope {v, kdf:'scrypt', salt, nonce, tag, data} -
// scrypt derives the AES-256-GCM key from the passphrase, so a stolen
// keys/ directory yields ciphertext, not signing material. (The literal
// BEGIN/END lines are omitted from this comment on purpose: the bundle
// secret scanner treats armor-looking text that does not parse as a
// valid envelope as a smuggle attempt.)
//
// Passphrase resolution order: explicit option -> QUITTARY_KEY_PASSPHRASE
// env -> null (locked). Locked keys are never decrypted silently and
// never silently skipped by callers that require signing.

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { scryptSync, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Wire-format stability: existing armored keys carry IG-era and MUN-era
// marker/envelope ids. New writes use QTR; readers accept all forever.
export const KEY_FORMAT = 'qtr-encrypted-key/1.0';
const LEGACY_FORMATS = ['mun-encrypted-key/1.0', 'ig-encrypted-key/1.0'];
const MARKER = 'QTR ENCRYPTED PRIVATE KEY';
const LEGACY_MARKERS = ['MUN ENCRYPTED PRIVATE KEY', 'IG ENCRYPTED PRIVATE KEY'];
const SCRYPT = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * (2 ** 16) * 8 * 2 };

function fail(message) {
  throw new Error(`qtr-keys: ${message}`);
}

export function isEncryptedKey(text) {
  return typeof text === 'string'
    && [MARKER, ...LEGACY_MARKERS].some((m) => text.includes(`BEGIN ${m}`));
}

// explicit || env || null - null means "locked", callers decide whether
// locked is fatal for their operation.
export function resolvePassphrase(explicit) {
  if (typeof explicit === 'string' && explicit.length) return explicit;
  return process.env.QUITTARY_KEY_PASSPHRASE || null;
}

function deriveKey(passphrase, salt, params = SCRYPT) {
  const { N, r, p } = params;
  return scryptSync(passphrase, salt, 32, { N, r, p, maxmem: 128 * N * r * 2 });
}

export function encryptKeyPem(pem, passphrase) {
  if (typeof passphrase !== 'string' || passphrase.length < 8)
    fail('passphrase required (min 8 chars)');
  const salt = randomBytes(16);
  const key = deriveKey(passphrase, salt);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
  const data = Buffer.concat([cipher.update(pem, 'utf8'), cipher.final()]);
  const env = {
    v: KEY_FORMAT, kdf: 'scrypt', N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p,
    salt: salt.toString('base64'), nonce: nonce.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64'),
  };
  return `-----BEGIN ${MARKER}-----\n${Buffer.from(JSON.stringify(env)).toString('base64')}\n-----END ${MARKER}-----\n`;
}

export function decryptKeyPem(armored, passphrase) {
  const b64 = armored.replace(/-----[A-Z ]+-----/g, '').trim();
  let env;
  try { env = JSON.parse(Buffer.from(b64, 'base64').toString('utf8')); }
  catch { fail('corrupt encrypted key envelope'); }
  if (![KEY_FORMAT, ...LEGACY_FORMATS].includes(env.v) || env.kdf !== 'scrypt') fail(`unsupported key envelope '${env.v}'`);
  if (!Number.isInteger(env.N) || env.N < 2 ** 10 || env.N > 2 ** 20 || env.r < 1 || env.p < 1)
    fail('envelope scrypt params out of bounds');
  if (typeof passphrase !== 'string' || !passphrase) fail('passphrase required - set QUITTARY_KEY_PASSPHRASE or pass --key-pass');
  const tag = Buffer.from(env.tag, 'base64');
  if (tag.length !== 16) fail('envelope auth tag is not 128-bit');
  try {
    const key = deriveKey(passphrase, Buffer.from(env.salt, 'base64'), { N: env.N, r: env.r, p: env.p });
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(env.nonce, 'base64'), { authTagLength: 16 });
    d.setAuthTag(tag);
    return Buffer.concat([d.update(Buffer.from(env.data, 'base64')), d.final()]).toString('utf8');
  } catch { fail('key decryption failed - wrong passphrase or tampered envelope'); }
}

// Read a private key file. Plaintext PEMs pass through (backward compat);
// encrypted envelopes need a resolvable passphrase.
export function loadPrivateKeyPem(path, { passphrase } = {}) {
  const text = readFileSync(path, 'utf8');
  if (!isEncryptedKey(text)) return text;
  return decryptKeyPem(text, resolvePassphrase(passphrase));
}

// True when the file exists and is encrypted - distinct from "absent" so
// callers can tell "no key" from "key locked".
export function keyIsLocked(path) {
  return existsSync(path) && isEncryptedKey(readFileSync(path, 'utf8'));
}

// Encrypt every plaintext *.pem under a keys dir in place. Returns the
// converted paths; already-encrypted files are skipped.
export function encryptKeysDir(keysDir, passphrase) {
  const done = [];
  if (!existsSync(keysDir)) return done;
  for (const f of readdirSync(keysDir)) {
    if (!f.endsWith('.pem')) continue;
    const p = join(keysDir, f);
    const text = readFileSync(p, 'utf8');
    if (isEncryptedKey(text) || !text.includes('PRIVATE KEY')) continue;
    // Atomic per-file conversion: write+rename, never a direct overwrite.
    // A crash mid-write would otherwise destroy the only plaintext copy.
    const tmp = `${p}.tmp-${process.pid}`;
    writeFileSync(tmp, encryptKeyPem(text, passphrase), { mode: 0o600 });
    renameSync(tmp, p);
    done.push(p);
  }
  return done;
}

export function writePrivateKey(path, pem, { passphrase, mode = 0o600 } = {}) {
  mkdirSync(dirname(path), { recursive: true });
  const text = passphrase ? encryptKeyPem(pem, passphrase) : pem;
  writeFileSync(path, text, { mode });
  return path;
}
