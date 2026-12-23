// qtr-seal.mjs - client-bound encryption for bundle payloads. The
// proprietary 'contents' section is sealed to the licensee's X25519
// delivery key: an ephemeral keypair ECDH-agrees a shared secret, HKDF
// derives an AES-256-GCM key, and the plaintext never leaves the sender
// readable by anyone but that one recipient.
//
// Why this matters: a licensed bundle that is forwarded to a competitor
// is ciphertext. Possession is not access - resale collapses to the
// licensee handing over their own private key, which is attribution the
// license grant already provides. Signature + checksums cover the sealed
// ciphertext, so tampering fails before decryption is even attempted.

import {
  generateKeyPairSync, createPrivateKey, createPublicKey,
  diffieHellman, hkdfSync, createCipheriv, createDecipheriv, randomBytes,
} from 'node:crypto';

export const SEAL_ALG = 'x25519-hkdf-sha256+aes-256-gcm';

function fail(message) {
  throw new Error(`qtr-seal: ${message}`);
}

// Recipients generate a delivery keypair once and publish only the
// public half (in their licensee block on the grant). X25519 is
// ECDH-only - identity stays on the Ed25519 signing key.
export function generateDeliveryKeypair() {
  const { publicKey, privateKey } = generateKeyPairSync('x25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicPem: publicKey, privatePem: privateKey };
}

const SEAL_INFO = 'quittary-seal/1.0';
const LEGACY_SEAL_INFOS = ['muniment-seal/1.0'];

function deriveKey(sharedSecret, salt, info = SEAL_INFO) {
  return Buffer.from(
    hkdfSync('sha256', sharedSecret, salt, info, 32),
  );
}

// Seal an arbitrary JSON-able payload to a recipient's x25519 public
// PEM. Returns the sealed envelope (all fields base64/hex).
export function sealPayload(payload, recipientPublicPem) {
  if (typeof recipientPublicPem !== 'string' || !recipientPublicPem.includes('BEGIN PUBLIC KEY'))
    fail('recipientPublicPem must be an x25519 PEM public key');
  const { publicKey: ephPub, privateKey: ephPriv } = generateKeyPairSync('x25519');
  let secret;
  try {
    secret = diffieHellman({
      privateKey: ephPriv, publicKey: createPublicKey(recipientPublicPem),
    });
  } catch (e) { fail(`ECDH failed - is this an x25519 public key? (${e.message})`); }
  const salt = randomBytes(16);
  const key = deriveKey(secret, salt);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return {
    alg: SEAL_ALG,
    eph_pub: ephPub.export({ type: 'spki', format: 'der' }).toString('base64'),
    salt: salt.toString('base64'),
    nonce: nonce.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
}

// Open a sealed envelope with the recipient's x25519 private PEM.
export function openPayload(sealed, recipientPrivatePem) {
  if (!sealed || sealed.alg !== SEAL_ALG) fail(`unsupported seal '${sealed && sealed.alg}'`);
  if (typeof recipientPrivatePem !== 'string' || !recipientPrivatePem.includes('BEGIN PRIVATE KEY'))
    fail('recipientPrivatePem must be an x25519 PEM private key');
  for (const f of ['eph_pub', 'salt', 'nonce', 'tag', 'data'])
    if (typeof sealed[f] !== 'string') fail(`sealed envelope missing '${f}'`);
  let ephPub;
  try {
    ephPub = createPublicKey({
      key: Buffer.from(sealed.eph_pub, 'base64'), format: 'der', type: 'spki',
    });
  } catch (e) { fail(`malformed ephemeral key in envelope (${e.message})`); }
  let secret;
  try {
    secret = diffieHellman({
      privateKey: createPrivateKey(recipientPrivatePem), publicKey: ephPub,
    });
  } catch (e) { fail(`ECDH failed - wrong recipient key? (${e.message})`); }
  const salt = Buffer.from(sealed.salt, 'base64');
  const tag = Buffer.from(sealed.tag, 'base64');
  if (tag.length !== 16) fail('seal auth tag is not 128-bit - refusing');
  // Older seals used the muniment-era HKDF info string - try both.
  for (const info of [SEAL_INFO, ...LEGACY_SEAL_INFOS]) {
    const key = deriveKey(secret, salt, info);
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(sealed.nonce, 'base64'), { authTagLength: 16 });
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([
        decipher.update(Buffer.from(sealed.data, 'base64')), decipher.final(),
      ]);
      return JSON.parse(plain.toString('utf8'));
    } catch { /* try the next era's info */ }
  }
  fail('decryption failed - ciphertext tampered or key mismatch');
}

// Is this object a sealed envelope?
export function isSealed(v) {
  return v !== null && typeof v === 'object' && v.alg === SEAL_ALG;
}
