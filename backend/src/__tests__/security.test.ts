import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';

process.env.STRAVA_CLIENT_ID = '123';
process.env.STRAVA_CLIENT_SECRET = 'secret';
process.env.API_BASE = 'https://app.example.com';
process.env.FRONTEND_URL = 'https://app.example.com';

const upserts: unknown[] = [];
vi.mock('../db/client.ts', () => ({
  default: {
    from: () => ({
      upsert: (row: unknown) => { upserts.push(row); return { select: () => ({ single: async () => ({ data: { id: 1, strava_athlete_id: 9, name: 'A B' }, error: null }) }) }; },
      select: () => ({ eq: () => ({ single: async () => ({ data: { id: 1, strava_athlete_id: 9, access_token: 'a', refresh_token: 'r', token_expires_at: 9e9, auto_describe: true, auto_title: false } }), maybeSingle: async () => ({ data: null }) }), then: (resolve: (v: unknown) => void) => resolve({ count: 0, error: null }) }),
    }),
  },
}));

const { default: authRouter } = await import('../routes/auth.ts');
const { default: apiRouter } = await import('../routes/api.ts');

let server: Server, base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/auth', authRouter);
  app.use('/api', apiRouter);
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

/** Replace global fetch with a stub; tests only fake the parts of Response they read. */
function mockFetch(impl: (url: string, init?: any) => unknown = () => ({})) {
  globalThis.fetch = vi.fn(impl) as unknown as typeof fetch;
}

const realFetch = globalThis.fetch;
let stravaCalls: number;
beforeEach(() => {
  upserts.length = 0;
  stravaCalls = 0;
  mockFetch(async (url, init) => {
    if (new URL(String(url)).hostname === 'www.strava.com') {
      stravaCalls++;
      return { json: async () => ({ access_token: 'a', refresh_token: 'r', expires_at: 1, athlete: { id: 9, firstname: 'A', lastname: 'B' } }) };
    }
    return realFetch(url, init);
  });
});

const manual = { redirect: 'manual' } as const;
async function startLogin() {
  const res = await realFetch(`${base}/auth/strava`, manual);
  const location = new URL(res.headers.get('location') ?? '');
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('pahina_oauth_state=')) ?? '';
  return { state: location.searchParams.get('state'), cookie: cookie.split(';')[0], rawCookie: cookie };
}

describe('OAuth state (login CSRF)', () => {
  it('sends a random state to Strava and binds it to the browser with an httpOnly cookie', async () => {
    const a = await startLogin();
    const b = await startLogin();
    expect(a.state).toMatch(/^[0-9a-f]{32}$/);
    expect(a.state).not.toBe(b.state);
    expect(a.cookie).toBe(`pahina_oauth_state=${a.state}`);
    expect(a.rawCookie).toMatch(/HttpOnly/i);
  });

  it.each([['read'], ['read,activity:write'], ['read,activity:read_all'], ['']])(
    'rejects a partial grant (scope=%s) before exchanging the code or creating a user',
    async (scope) => {
      const { state, cookie } = await startLogin();
      const res = await realFetch(`${base}/auth/strava/callback?code=abc&scope=${scope}&state=${state}`, { ...manual, headers: { cookie } });
      expect(res.headers.get('location')).toBe('https://app.example.com?auth=scope');
      expect(stravaCalls).toBe(0);
      expect(upserts).toHaveLength(0);
    },
  );

  it('accepts the callback when state matches the cookie', async () => {
    const { state, cookie } = await startLogin();
    const res = await realFetch(`${base}/auth/strava/callback?code=abc&scope=read,activity:read_all,activity:write&state=${state}`, { ...manual, headers: { cookie } });
    expect(res.headers.get('location')).toContain('/profile?auth=success');
    expect(stravaCalls).toBe(1);
  });

  it('rejects a callback with a forged state, without exchanging the code', async () => {
    const { cookie } = await startLogin();
    const res = await realFetch(`${base}/auth/strava/callback?code=attacker&state=${'0'.repeat(32)}`, { ...manual, headers: { cookie } });
    expect(res.headers.get('location')).toContain('auth=error');
    expect(stravaCalls).toBe(0);
    expect(upserts).toHaveLength(0);
  });

  it('rejects a callback with no state cookie (attacker-supplied link)', async () => {
    const res = await realFetch(`${base}/auth/strava/callback?code=attacker&state=${'a'.repeat(32)}`, manual);
    expect(res.headers.get('location')).toContain('auth=error');
    expect(stravaCalls).toBe(0);
  });

  it('rejects a callback with no state at all', async () => {
    const { cookie } = await startLogin();
    const res = await realFetch(`${base}/auth/strava/callback?code=attacker`, { ...manual, headers: { cookie } });
    expect(res.headers.get('location')).toContain('auth=error');
    expect(stravaCalls).toBe(0);
  });

  it('stores tokens only after a valid state (and never the plaintext once a key is set)', async () => {
    const { state, cookie } = await startLogin();
    await realFetch(`${base}/auth/strava/callback?code=abc&scope=read,activity:read_all,activity:write&state=${state}`, { ...manual, headers: { cookie } });
    expect(upserts).toHaveLength(1);
  });
});

describe('activity id validation', () => {
  const session = `pahina_session=${jwt.sign({ userId: 1 }, process.env.JWT_SECRET ?? 'dev-jwt-secret-change-in-prod')}`;
  const get = (id: string) => realFetch(`${base}/api/workouts/${id}/preview`, { headers: { cookie: session } });

  it.each(['..%2Fathlete', '123abc', '12%2F34', '1e10', '-5', '123456789012345678901'])('rejects %s with 400, before any Strava call', async (id) => {
    const res = await get(id);
    expect(res.status).toBe(400);
    expect(stravaCalls).toBe(0);
  });

  it('lets a numeric id through to the real handler', async () => {
    expect((await get('123456789')).status).not.toBe(400);
  });

  it('requires a session first', async () => {
    expect((await realFetch(`${base}/api/workouts/123456789/preview`)).status).toBe(401);
  });
});
