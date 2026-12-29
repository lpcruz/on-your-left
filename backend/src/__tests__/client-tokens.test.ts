import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { randomBytes } from 'crypto';

let updated: any;
vi.mock('../db/client.ts', () => ({
  default: { from: () => ({ update: (fields: unknown) => ({ eq: async () => { updated = fields; return {}; } }) }) },
}));

const { getUserAccessToken } = await import('../strava/client.ts');
const { encryptSecret, decryptSecret, isEncrypted } = await import('../lib/crypto.ts');

const original = process.env.TOKEN_ENCRYPTION_KEY;
beforeEach(() => { process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64'); updated = null; });
afterEach(() => { original === undefined ? delete process.env.TOKEN_ENCRYPTION_KEY : (process.env.TOKEN_ENCRYPTION_KEY = original); });

/** Replace global fetch with a stub; tests only fake the parts of Response they read. */
function mockFetch(impl: (url: string, init?: any) => unknown = () => ({})) {
  globalThis.fetch = vi.fn(impl) as unknown as typeof fetch;
}

const future = () => Math.floor(Date.now() / 1000) + 3600;
const past = () => Math.floor(Date.now() / 1000) - 10;

describe('getUserAccessToken with encrypted tokens', () => {
  it('decrypts a still-valid access token without calling Strava', async () => {
    mockFetch();
    const user = { id: 1, access_token: encryptSecret('live-token'), refresh_token: encryptSecret('r'), token_expires_at: future() };
    expect(await getUserAccessToken(user)).toBe('live-token');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends the decrypted refresh token to Strava and stores the new tokens encrypted', async () => {
    let sent: any;
    mockFetch(async (_url, init) => {
      sent = JSON.parse(init.body);
      return { json: async () => ({ access_token: 'new-access', refresh_token: 'new-refresh', expires_at: future() }) };
    });
    const user = { id: 1, access_token: encryptSecret('old'), refresh_token: encryptSecret('old-refresh'), token_expires_at: past() };
    expect(await getUserAccessToken(user)).toBe('new-access');
    expect(sent.refresh_token).toBe('old-refresh');
    expect(isEncrypted(updated.access_token) && isEncrypted(updated.refresh_token)).toBe(true);
    expect(decryptSecret(updated.access_token)).toBe('new-access');
  });

  it('still works for legacy plaintext rows, and upgrades them on refresh', async () => {
    mockFetch(async () => ({ json: async () => ({ access_token: 'a2', refresh_token: 'r2', expires_at: future() }) }));
    const user = { id: 1, access_token: 'plain', refresh_token: 'plain-r', token_expires_at: past() };
    await getUserAccessToken(user);
    expect(isEncrypted(updated.access_token)).toBe(true);
  });
});
