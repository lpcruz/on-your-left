import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../db/client.js', () => ({
  default: { from: () => ({ upsert: vi.fn().mockResolvedValue({ error: null }), update: () => ({ eq: vi.fn() }) }) },
}));

const { processActivity } = await import('../workouts/process.js');
const { mergeIntoDescription, buildSplitsBlock } = await import('../lib/splits.js');

const MI = 1609.344;
const laps = [
  { distance: MI, elapsed_time: 600, moving_time: 600 },
  { distance: 400, elapsed_time: 72, moving_time: 72 },
  { distance: 200, elapsed_time: 90, moving_time: 90 },
  { distance: 400, elapsed_time: 71, moving_time: 71 },
];
const user = { id: 1, access_token: 't', refresh_token: 'r', token_expires_at: Date.now() / 1000 + 9999 };

let activity, puts;
beforeEach(() => {
  puts = [];
  activity = { id: 99, type: 'Run', workout_type: 3, name: 'Track', description: 'felt good', laps };
  global.fetch = vi.fn(async (url, init) => {
    if (init?.method === 'PUT') {
      puts.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({}) };
    }
    return { ok: true, json: async () => activity };
  });
});

describe('processActivity', () => {
  it('writes splits and preserves the existing description', async () => {
    const r = await processActivity(user, 99);
    expect(r.status).toBe('updated');
    expect(puts).toHaveLength(1);
    expect(puts[0].description.startsWith('felt good\n\n⏱ 400m: ')).toBe(true);
  });

  it('skips on the echo webhook our own write triggers (no loop)', async () => {
    activity.description = mergeIntoDescription(activity.description, buildSplitsBlock(laps));
    const r = await processActivity(user, 99);
    expect(r.status).toBe('unchanged');
    expect(puts).toHaveLength(0);
  });

  it('skips non-workout runs', async () => {
    activity.workout_type = 0; activity.name = 'Easy';
    expect((await processActivity(user, 99)).status).toBe('skipped-not-workout');
    expect(puts).toHaveLength(0);
  });

  it('skips workouts with no usable laps', async () => {
    activity.laps = [{ distance: 0, elapsed_time: 0 }];
    expect((await processActivity(user, 99)).status).toBe('skipped-no-laps');
  });

  it('dry run returns text and writes nothing', async () => {
    const r = await processActivity(user, 99, { dryRun: true });
    expect(r.status).toBe('preview');
    expect(r.text).toBe('⏱ 400m: 1:12, 1:11');
    expect(puts).toHaveLength(0);
  });
});
