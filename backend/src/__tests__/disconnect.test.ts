import { describe, it, expect, vi, beforeEach } from 'vitest';

let deleted: any;
vi.mock('../db/client.ts', () => ({
  default: { from: () => ({ delete: () => ({ eq: async (col: string, val: unknown) => { deleted = { col, val }; return { error: null }; } }) }) },
}));

/** Replace global fetch with a stub; tests only fake the parts of Response they read. */
function mockFetch(impl: (url: string, init?: any) => unknown = () => ({})) {
  globalThis.fetch = vi.fn(impl) as unknown as typeof fetch;
}

const { disconnectUser } = await import('../strava/disconnect.ts');
const user = { id: 7, access_token: 'tok', refresh_token: 'ref', token_expires_at: Date.now() / 1000 + 9999 };

beforeEach(() => { deleted = null; });

describe('disconnectUser', () => {
  it('revokes the token on Strava, then deletes the user', async () => {
    const calls: { url: string; body: string }[] = [];
    mockFetch(async (url, init) => { calls.push({ url, body: init.body.toString() }); return { ok: true }; });
    expect(await disconnectUser(user)).toEqual({ revoked: true });
    expect(calls[0]?.url).toBe('https://www.strava.com/oauth/deauthorize');
    expect(calls[0]?.body).toBe('access_token=tok');
    expect(deleted).toEqual({ col: 'id', val: 7 });
  });

  it('still deletes the data when Strava rejects the revoke', async () => {
    mockFetch(async () => ({ ok: false, status: 401 }));
    expect(await disconnectUser(user)).toEqual({ revoked: false });
    expect(deleted).toEqual({ col: 'id', val: 7 });
  });

  it('still deletes the data when Strava is unreachable', async () => {
    mockFetch(async () => { throw new Error('network down'); });
    expect(await disconnectUser(user)).toEqual({ revoked: false });
    expect(deleted).toEqual({ col: 'id', val: 7 });
  });
});
