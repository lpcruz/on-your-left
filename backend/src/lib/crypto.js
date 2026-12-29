/**
 * Encrypts Strava tokens at rest (AES-256-GCM).
 *
 * Needs TOKEN_ENCRYPTION_KEY: 32 random bytes, base64 — generate with `openssl rand -base64 32`.
 *
 * Stored format: "enc:v1:" + base64(iv[12] | authTag[16] | ciphertext)
 *  - Values without the prefix are treated as legacy plaintext and returned as-is,
 *    so rows written before encryption existed keep working until re-encrypted
 *    (on their next token refresh, or via `npm run db:encrypt-tokens`).
 *  - With no key configured, encryptSecret passes values through unchanged.
 *    server.js warns loudly about that in production.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const PREFIX = 'enc:v1:';

function getKey() {
  const raw = process.env.TOKEN_ENCRYPTION_KEY;
  if (!raw) return null;
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new Error('TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32)');
  }
  return key;
}

export const isEncrypted = (value) => typeof value === 'string' && value.startsWith(PREFIX);

/** Throws if the key is set but malformed. Returns whether encryption is active. */
export function assertEncryptionConfig() {
  return getKey() !== null;
}

export function encryptSecret(plain) {
  const key = getKey();
  if (!key || plain == null) return plain;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

export function decryptSecret(stored) {
  if (!isEncrypted(stored)) return stored; // legacy plaintext
  const key = getKey();
  if (!key) throw new Error('TOKEN_ENCRYPTION_KEY is required to read encrypted tokens');
  const raw = Buffer.from(stored.slice(PREFIX.length), 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}
