import { describe, it, expect, vi, beforeEach } from 'vitest';

let deleted;
vi.mock('../db/client.js', () => ({
  default: { from: () => ({ delete: () => ({ eq: async (col, val) => { deleted = { col, val }; return { error: null }; } }) }) },
}));

const { disconnectUser } = await import('../strava/disconnect.js');
const user = { id: 7, access_token: 'tok', refresh_token: 'ref', token_expires_at: Date.now() / 1000 + 9999 };

beforeEach(() => { deleted = null; });

describe('disconnectUser', () => {
  it('revokes the token on Strava, then deletes the user', async () => {
    const calls = [];
    global.fetch = vi.fn(async (url, init) => { calls.push({ url, body: init.body.toString() }); return { ok: true }; });
    expect(await disconnectUser(user)).toEqual({ revoked: true });
    expect(calls[0].url).toBe('https://www.strava.com/oauth/deauthorize');
    expect(calls[0].body).toBe('access_token=tok');
    expect(deleted).toEqual({ col: 'id', val: 7 });
  });

  it('still deletes the data when Strava rejects the revoke', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 401 }));
    expect(await disconnectUser(user)).toEqual({ revoked: false });
    expect(deleted).toEqual({ col: 'id', val: 7 });
  });

  it('still deletes the data when Strava is unreachable', async () => {
    global.fetch = vi.fn(async () => { throw new Error('network down'); });
    expect(await disconnectUser(user)).toEqual({ revoked: false });
    expect(deleted).toEqual({ col: 'id', val: 7 });
  });
});
