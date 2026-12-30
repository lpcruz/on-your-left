import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const written = new Set<number>();
const inserted: Record<string, unknown>[] = [];
const usersRows = [
  { id: 1, access_token: 't1', refresh_token: 'r', token_expires_at: 9e9, auto_describe: true, auto_title: false },
  { id: 2, access_token: 't2', refresh_token: 'r', token_expires_at: 9e9, auto_describe: false, auto_title: false }, // everything off
  { id: 3, access_token: 't3', refresh_token: 'r', token_expires_at: 9e9, auto_describe: true, auto_title: false },
];

vi.mock('../db/client.ts', () => ({
  default: {
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => { inserted.push({ table, ...row }); return { error: null }; },
      upsert: async () => ({ error: null }),
      select: (cols: string) => {
        if (table === 'users') {
          // list of users (awaited directly) and the per-user preference lookups (.eq().maybeSingle())
          return { then: (resolve: (v: unknown) => void) => resolve({ data: usersRows, error: null }), eq: () => ({ maybeSingle: async () => ({ data: null }) }) };
        }
        if (cols === 'strava_activity_id') {
          return { eq: () => ({ in: async (_c: string, ids: number[]) => ({ data: ids.filter((i) => written.has(i)).map((i) => ({ strava_activity_id: i })) }) }) };
        }
        // title_written / show_* lookups used by processActivity
        return { eq: () => ({ maybeSingle: async () => ({ data: null }) }) };
      },
    }),
  },
}));

const { pollRecentWorkouts, _resetPollMemory } = await import('../workouts/poll.ts');
const { default: internalRouter } = await import('../routes/internal.ts');

const MI = 1609.344;
const laps = [
  { distance: MI, elapsed_time: 600, moving_time: 600 },
  { distance: 400, elapsed_time: 72, moving_time: 72 },
  { distance: 200, elapsed_time: 90, moving_time: 90 },
  { distance: 400, elapsed_time: 71, moving_time: 71 },
];
const workoutRun = (id: number) => ({ id, type: 'Run', workout_type: 3, name: 'Run', start_date: '2026-12-30T10:00:00Z' });

const realFetch = globalThis.fetch;
let listed: Record<string, any[]>;
let puts: string[];
let detailFails: Set<number>;
beforeEach(() => {
  written.clear();
  inserted.length = 0;
  puts = [];
  detailFails = new Set();
  _resetPollMemory();
  listed = {
    t1: [workoutRun(11), { id: 12, type: 'Run', workout_type: 0, name: 'Easy run' }, workoutRun(13)],
    t3: [workoutRun(31)],
  };
  globalThis.fetch = vi.fn(async (url: any, init: any) => {
    const u = new URL(String(url));
    if (u.pathname.endsWith('/athlete/activities')) {
      const token = (init.headers.Authorization as string).replace('Bearer ', '');
      return { ok: true, json: async () => (u.searchParams.get('page') === '1' ? listed[token] ?? [] : []) };
    }
    const m = u.pathname.match(/\/activities\/(\d+)$/);
    if (m) {
      const id = Number(m[1]);
      if (init?.method === 'PUT') { puts.push(String(id)); return { ok: true, json: async () => ({}) }; }
      if (detailFails.has(id)) return { ok: false, status: 500, json: async () => ({}) };
      return { ok: true, json: async () => ({ ...workoutRun(id), laps, description: '' }) };
    }
    return { ok: true, json: async () => ({}) };
  }) as unknown as typeof fetch;
});

describe('pollRecentWorkouts', () => {
  it('writes unprocessed workout runs, ignores other runs, and skips athletes with everything off', async () => {
    const s = await pollRecentWorkouts();
    expect(puts.sort()).toEqual(['11', '13', '31']);
    expect(s).toMatchObject({ users: 2, checked: 3, written: 3, errors: 0 });
  });

  it('skips activities already written', async () => {
    written.add(11);
    await pollRecentWorkouts();
    expect(puts.sort()).toEqual(['13', '31']);
  });

  it('one failing activity is recorded, does not stop the others, and is not retried right away', async () => {
    detailFails.add(11);
    const s = await pollRecentWorkouts();
    expect(puts.sort()).toEqual(['13', '31']);
    expect(s.errors).toBe(1);
    expect(inserted).toEqual([{ table: 'workout_errors', user_id: 1, strava_activity_id: 11, source: 'poll' }]);
    detailFails.clear();
    puts.length = 0;
    written.add(13).add(31); // as the real table would now say
    await pollRecentWorkouts();
    expect(puts).toEqual([]); // 11 is throttled for a few hours, the rest are done
  });
});

describe('POST /internal/poll', () => {
  let server: Server, base: string;
  beforeAll(async () => {
    const app = express();
    app.use('/internal', internalRouter);
    await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());
  const call = (auth?: string) => realFetch(`${base}/internal/poll`, { method: 'POST', headers: auth ? { authorization: auth } : {} });

  it('404 when CRON_SECRET is not set, even with a header', async () => {
    delete process.env.CRON_SECRET;
    expect((await call('Bearer anything')).status).toBe(404);
  });
  it('404 without or with the wrong secret, 202 with the right one', async () => {
    process.env.CRON_SECRET = 's3cret-value';
    expect((await call()).status).toBe(404);
    expect((await call('Bearer nope')).status).toBe(404);
    expect((await call('s3cret-value')).status).toBe(404); // must be a Bearer header
    const ok = await call('Bearer s3cret-value');
    expect(ok.status).toBe(202);
    expect(await ok.json()).toEqual({ started: true });
  });
});
