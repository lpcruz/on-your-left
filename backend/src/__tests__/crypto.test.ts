import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { randomBytes } from 'crypto';
import { decryptSecret, encryptSecret, isEncrypted, assertEncryptionConfig } from '../lib/crypto.ts';

const original = process.env.TOKEN_ENCRYPTION_KEY;
beforeEach(() => { process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64'); });
afterEach(() => {
  if (original === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
  else process.env.TOKEN_ENCRYPTION_KEY = original;
});

describe('token encryption', () => {
  it('round-trips and never stores the plaintext', () => {
    const stored = encryptSecret('strava-access-token-123');
    expect(isEncrypted(stored)).toBe(true);
    expect(stored).not.toContain('strava-access-token-123');
    expect(decryptSecret(stored)).toBe('strava-access-token-123');
  });

  it('uses a fresh IV each time', () => {
    expect(encryptSecret('same')).not.toBe(encryptSecret('same'));
  });

  it('reads legacy plaintext rows unchanged', () => {
    expect(decryptSecret('plain-old-token')).toBe('plain-old-token');
  });

  it('rejects tampered ciphertext', () => {
    const stored = encryptSecret('secret');
    const bad = stored.slice(0, -4) + (stored.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    expect(() => decryptSecret(bad)).toThrow();
  });

  it('rejects a truncated payload and a shortened auth tag', () => {
    const stored = encryptSecret('secret');
    const raw = Buffer.from(stored.slice('enc:v1:'.length), 'base64');
    expect(() => decryptSecret('enc:v1:' + raw.subarray(0, 20).toString('base64'))).toThrow();
    // Same ciphertext with the tag cut to 4 bytes must not validate.
    const shortTag = Buffer.concat([raw.subarray(0, 12), raw.subarray(12, 16), raw.subarray(28)]);
    expect(() => decryptSecret('enc:v1:' + shortTag.toString('base64'))).toThrow();
  });

  it('cannot be decrypted with a different key', () => {
    const stored = encryptSecret('secret');
    process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    expect(() => decryptSecret(stored)).toThrow();
  });

  it('passes values through when no key is configured, but refuses to read encrypted ones', () => {
    const stored = encryptSecret('secret');
    delete process.env.TOKEN_ENCRYPTION_KEY;
    expect(encryptSecret('x')).toBe('x');
    expect(assertEncryptionConfig()).toBe(false);
    expect(() => decryptSecret(stored)).toThrow(/TOKEN_ENCRYPTION_KEY/);
  });

  it('rejects a key of the wrong length', () => {
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.from('too-short').toString('base64');
    expect(() => assertEncryptionConfig()).toThrow(/32 bytes/);
  });
});
