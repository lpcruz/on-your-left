import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import cookieParser from 'cookie-parser';

process.env.STRAVA_CLIENT_ID = '123';
process.env.STRAVA_CLIENT_SECRET = 'secret';
process.env.API_BASE = 'https://app.example.com';
process.env.FRONTEND_URL = 'https://app.example.com';
process.env.JWT_SECRET = 'test-secret';

let seatCount = 0;
let existingAthlete = false;
const upserts: unknown[] = [];
vi.mock('../db/client.ts', () => ({
  default: {
    from: () => ({
      upsert: (row: unknown) => { upserts.push(row); return { select: () => ({ single: async () => ({ data: { id: 1, strava_athlete_id: 9, name: 'A B' }, error: null }) }) }; },
      select: () => ({
        eq: () => ({ single: async () => ({ data: null }), maybeSingle: async () => ({ data: existingAthlete ? { id: 1 } : null }) }),
        then: (resolve: (v: unknown) => void) => resolve({ count: seatCount, error: null }),
      }),
    }),
  },
}));

const { default: authRouter } = await import('../routes/auth.ts');
const { inviteMatches } = await import('../lib/access.ts');

let server: Server, base: string, deauths: number;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/auth', authRouter);
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const realFetch = globalThis.fetch;
beforeEach(() => {
  seatCount = 0;
  existingAthlete = false;
  deauths = 0;
  upserts.length = 0;
  delete process.env.INVITE_CODE;
  delete process.env.SEAT_CAP;
  globalThis.fetch = vi.fn(async (url: any, init: any) => {
    const u = new URL(String(url));
    if (u.pathname === '/oauth/deauthorize') { deauths++; return { ok: true }; }
    if (u.hostname === 'www.strava.com') return { json: async () => ({ access_token: 'a', refresh_token: 'r', expires_at: 1, athlete: { id: 9, firstname: 'A', lastname: 'B' } }) };
    return realFetch(url, init);
  }) as unknown as typeof fetch;
});

const manual = { redirect: 'manual' } as const;
const cookieOf = (res: Response, name: string) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? '';

async function start(query = '', cookie = '') {
  const res = await realFetch(`${base}/auth/strava${query}`, { ...manual, headers: cookie ? { cookie } : {} });
  return { res, state: cookieOf(res, 'pahina_oauth_state'), pass: cookieOf(res, 'pahina_pass') };
}
async function callback(state: string, extraCookie = '') {
  const s = state.split('=')[1];
  return realFetch(`${base}/auth/strava/callback?code=abc&scope=read,activity:read_all,activity:write&state=${s}`, { ...manual, headers: { cookie: [state, extraCookie].filter(Boolean).join('; ') } });
}
const where = (res: Response) => res.headers.get('location');

describe('GET /auth/status', () => {
  it('reports full and invite-only as plain booleans', async () => {
    let body = await (await realFetch(`${base}/auth/status`)).json();
    expect(body).toEqual({ full: false, inviteOnly: false });
    seatCount = 10;
    process.env.INVITE_CODE = 'sesame';
    body = await (await realFetch(`${base}/auth/status`)).json();
    expect(body).toEqual({ full: true, inviteOnly: true });
  });
  it('honours SEAT_CAP', async () => {
    process.env.SEAT_CAP = '3';
    seatCount = 3;
    expect(((await (await realFetch(`${base}/auth/status`)).json()) as any).full).toBe(true);
  });
});

describe('seat cap', () => {
  it('lets a new athlete in while seats remain', async () => {
    seatCount = 9;
    const { state } = await start();
    expect(where(await callback(state))).toContain('/profile?auth=success');
    expect(deauths).toBe(0);
  });
  it('refuses a new athlete when full, revokes their Strava access, and creates nothing', async () => {
    seatCount = 10;
    const { state } = await start();
    expect(where(await callback(state))).toBe('https://app.example.com?auth=full');
    expect(deauths).toBe(1);
    expect(upserts).toHaveLength(0);
  });
  it('still lets an existing athlete back in when full', async () => {
    seatCount = 10;
    existingAthlete = true;
    const { state } = await start();
    expect(where(await callback(state))).toContain('/profile?auth=success');
    expect(deauths).toBe(0);
  });
});

describe('invite code', () => {
  beforeEach(() => { process.env.INVITE_CODE = 'sesame'; });

  it('is open when no INVITE_CODE is configured', async () => {
    delete process.env.INVITE_CODE;
    const { res } = await start();
    expect(where(res)).toContain('strava.com/oauth/authorize');
  });
  it('turns away a visitor with no code before they reach Strava', async () => {
    const { res } = await start();
    expect(where(res)).toBe('https://app.example.com?auth=invite');
    const wrong = await start('?invite=nope');
    expect(where(wrong.res)).toBe('https://app.example.com?auth=invite');
  });
  it('accepts the right code, and the whole sign-in works', async () => {
    const { res, state, pass } = await start('?invite=sesame');
    expect(where(res)).toContain('strava.com/oauth/authorize');
    expect(pass).toMatch(/^pahina_pass=/);
    expect(where(await callback(state, pass))).toContain('/profile?auth=success');
  });
  it('accepts the code in any letter case', async () => {
    const { res } = await start('?invite=SESAME');
    expect(where(res)).toContain('strava.com/oauth/authorize');
  });
  it('the pass is signed: a forged cookie does not work', async () => {
    const { res } = await start('', 'pahina_pass=1');
    expect(where(res)).toBe('https://app.example.com?auth=invite');
  });
  it('an invited browser can come back without the code', async () => {
    const { pass } = await start('?invite=sesame');
    expect(where((await start('', pass)).res)).toContain('strava.com/oauth/authorize');
  });
  it('refuses (and revokes) a new athlete who skipped the start step', async () => {
    delete process.env.INVITE_CODE;
    const { state } = await start();
    process.env.INVITE_CODE = 'sesame'; // switched on mid-flow
    expect(where(await callback(state))).toBe('https://app.example.com?auth=invite');
    expect(deauths).toBe(1);
  });
  it('compares codes safely', () => {
    expect(inviteMatches('sesame')).toBe(true);
    expect(inviteMatches('SeSaMe')).toBe(true); // case doesn't matter
    expect(inviteMatches('sesamf')).toBe(false);
    expect(inviteMatches('')).toBe(false);
    expect(inviteMatches(undefined)).toBe(false);
    expect(inviteMatches(['sesame'])).toBe(false);
  });
});
