// qtr-travel-lock.mjs - optional passphrase encryption of a whole working
// traveler for transfer. The signed envelope is the plaintext inside; a
// lost passphrase cannot be recovered. dist/qtr-receive.mjs mirrors opening.

import { randomBytes, pbkdf2Sync, createCipheriv, createDecipheriv } from 'node:crypto';

export const PRIVATE_FORMAT = 'qtr-private/1';
const AAD = Buffer.from(PRIVATE_FORMAT);
const ITERATIONS = 600000;

function fail(message) {
  throw new Error(`qtr-travel-lock: ${message}`);
}

const isWorking = (body) => Boolean(body && body.format !== PRIVATE_FORMAT
  && body.sections?.continuity && !body.sections.grant);
const keyFor = (passphrase, salt) => pbkdf2Sync(passphrase, salt, ITERATIONS, 32, 'sha256');

export function lockTraveler(text, passphrase) {
  if (typeof passphrase !== 'string' || passphrase.length < 12) fail('the transfer passphrase needs at least 12 characters');
  if (!isWorking(JSON.parse(text))) fail('only working travelers can be encrypted for transfer');
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFor(passphrase, salt), iv, { authTagLength: 16 });
  cipher.setAAD(AAD);
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const b64 = (buffer) => buffer.toString('base64');
  return JSON.stringify({ format: PRIVATE_FORMAT, salt: b64(salt), iv: b64(iv), tag: b64(cipher.getAuthTag()), data: b64(data) }) + '\n';
}

export function unlockTraveler(body, passphrase) {
  if (body?.format !== PRIVATE_FORMAT) return body;
  if (typeof passphrase !== 'string' || !passphrase) fail('this traveler is encrypted - the transfer passphrase is required');
  const bytes = (value, length) => {
    const buffer = typeof value === 'string' ? Buffer.from(value, 'base64') : null;
    if (!buffer?.length || (length && buffer.length !== length)) fail('the encrypted traveler is malformed');
    return buffer;
  };
  const salt = bytes(body.salt, 16);
  const iv = bytes(body.iv, 12);
  const tag = bytes(body.tag, 16);
  const data = bytes(body.data);
  let inner;
  try {
    const decipher = createDecipheriv('aes-256-gcm', keyFor(passphrase, salt), iv, { authTagLength: 16 });
    decipher.setAAD(AAD);
    decipher.setAuthTag(tag);
    inner = JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8'));
  } catch { fail('wrong transfer passphrase, or the traveler was altered'); }
  if (!isWorking(inner)) fail('the encrypted file does not hold a working traveler');
  return inner;
}
