import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = 'test-secret';

const NOW = new Date('2026-12-30T12:00:00Z');
const days = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

let errorsTableMissing = false;
const inserted: Record<string, unknown>[] = [];
const tables: Record<string, Record<string, unknown>[]> = {
  users: [
    { id: 1, created_at: days(20), last_login_at: days(1), auto_describe: true, auto_title: true, show_changes: false, calibrate_reps: true, show_signature: false, strava_athlete_id: 111, name: 'Secret Name', access_token: 'tok' },
    { id: 2, created_at: days(2), last_login_at: days(2), auto_describe: true, auto_title: false, show_changes: false, calibrate_reps: false, show_signature: true, strava_athlete_id: 222, name: 'Other Person', access_token: 'tok2' },
  ],
  workout_updates: [
    { id: 1, user_id: 1, created_at: days(1), updated_at: days(1), splits_text: '72, 71', name: 'Private run' },
    { id: 2, user_id: 1, created_at: days(10), updated_at: days(10) },
  ],
  workout_errors: [{ id: 1, user_id: 2, source: 'webhook', created_at: days(1) }],
};

vi.mock('../db/client.ts', () => ({
  default: {
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => { inserted.push({ table, ...row }); return { error: null }; },
      select: (_cols: string) => ({
        // requireUser: .eq('id', n).single()
        eq: (_c: string, id: number) => ({ single: async () => ({ data: tables.users!.find((u) => u.id === id) ?? null }) }),
        // admin stats: .order('id').range(a, b)
        order: () => ({
          range: async (from: number, to: number) =>
            table === 'workout_errors' && errorsTableMissing
              ? { data: null, error: { message: 'relation does not exist' } }
              : { data: (tables[table] ?? []).slice(from, to + 1), error: null },
        }),
      }),
    }),
  },
}));

const { default: apiRouter } = await import('../routes/api.ts');
const { buildStats } = await import('../lib/adminStats.ts');
const { recordError } = await import('../workouts/errors.ts');

let server: Server, base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api', apiRouter);
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());
beforeEach(() => { process.env.ADMIN_ATHLETE_IDS = '111'; errorsTableMissing = false; inserted.length = 0; });

const get = (userId?: number) =>
  fetch(`${base}/api/admin/stats`, { headers: userId ? { cookie: `pahina_session=${jwt.sign({ userId }, 'test-secret')}` } : {} });

describe('GET /api/admin/stats', () => {
  it('401 without a session, 404 for a signed-in non-admin', async () => {
    expect((await get()).status).toBe(401);
    expect((await get(2)).status).toBe(404);
  });
  it('404 for everyone when no admins are configured', async () => {
    process.env.ADMIN_ATHLETE_IDS = '';
    expect((await get(1)).status).toBe(404);
  });
  it('returns counts and dates only: no names, tokens, splits or activity names', async () => {
    const res = await get(1);
    expect(res.status).toBe(200);
    const text = await res.text();
    for (const secret of ['Secret Name', 'Other Person', 'tok', '72, 71', 'Private run', 'strava_athlete_id']) expect(text).not.toContain(secret);
    const stats = JSON.parse(text);
    expect(stats.seats).toEqual({ used: 2, cap: 10 });
    expect(stats.workouts.total).toBe(2);
    expect(stats.errors.total).toBe(1);
  });
  it('still works if the errors table has not been migrated yet', async () => {
    errorsTableMissing = true;
    const res = await get(1);
    expect(res.status).toBe(200);
    expect((await res.json() as any).errors.total).toBe(0);
  });
});

describe('buildStats', () => {
  const stats = buildStats(tables.users as any, tables.workout_updates as any, tables.workout_errors as any, NOW);
  it('counts the last 7 days against the 7 before', () => {
    expect(stats.signups).toMatchObject({ total: 2, last7: 1, prev7: 0 });
    expect(stats.workouts).toMatchObject({ total: 2, last7: 1, prev7: 1 });
    expect(stats.active).toEqual({ last7: 1, prev7: 1 });
  });
  it('zero-fills a 30-day series ending today', () => {
    expect(stats.workouts.series).toHaveLength(30);
    expect(stats.workouts.series.at(-1)!.date).toBe('2026-12-30');
    expect(stats.workouts.series.reduce((a, d) => a + d.count, 0)).toBe(2);
  });
  it('error rate is errors / (workouts + errors) this week', () => {
    expect(stats.errors.rate7).toBeCloseTo(0.5);
    expect(stats.errors.bySource).toEqual({ webhook: 1 });
    expect(buildStats([], [], [], NOW).errors.rate7).toBeNull();
  });
  it('counts feature adoption and lists athletes by internal id', () => {
    expect(stats.features.find((f) => f.key === 'calibrate_reps')!.count).toBe(1);
    expect(stats.features.find((f) => f.key === 'auto_describe')!.count).toBe(2);
    expect(stats.athletes.map((a) => [a.id, a.workouts, a.errors7])).toEqual([[1, 2, 0], [2, 0, 1]]);
  });
});

describe('recordError', () => {
  it('stores who, which activity and where: no error text', async () => {
    await recordError(2, '12345', 'sync');
    expect(inserted).toEqual([{ table: 'workout_errors', user_id: 2, strava_activity_id: 12345, source: 'sync' }]);
  });
});
