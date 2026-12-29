import type { StravaActivity } from '../types.ts';
import { describe, it, expect, vi, beforeEach } from 'vitest';

let titleWritten: string | null = null;
let showChanges: boolean | null = null;
vi.mock('../db/client.ts', () => ({
  default: {
    from: () => ({
      upsert: vi.fn().mockResolvedValue({ error: null }),
      update: () => ({ eq: vi.fn() }),
      select: (cols: string) => ({ eq: () => ({ maybeSingle: async () => (cols === 'show_changes' ? { data: { show_changes: showChanges }, error: null } : { data: titleWritten ? { title_written: titleWritten } : null }) }) }),
    }),
  },
}));

const { processActivity } = await import('../workouts/process.ts');
const { mergeIntoDescription, buildSplitsBlock } = await import('../lib/splits.ts');

/** Replace global fetch with a stub; tests only fake the parts of Response they read. */
function mockFetch(impl: (url: string, init?: any) => unknown = () => ({})) {
  globalThis.fetch = vi.fn(impl) as unknown as typeof fetch;
}

const MI = 1609.344;
const laps = [
  { distance: MI, elapsed_time: 600, moving_time: 600 },
  { distance: 400, elapsed_time: 72, moving_time: 72 },
  { distance: 200, elapsed_time: 90, moving_time: 90 },
  { distance: 400, elapsed_time: 71, moving_time: 71 },
];
const user = { id: 1, access_token: 't', refresh_token: 'r', token_expires_at: Date.now() / 1000 + 9999 };

let activity: StravaActivity, puts: any[];
beforeEach(() => {
  puts = [];
  titleWritten = null;
  showChanges = null;
  activity = { id: 99, type: 'Run', workout_type: 3, name: 'Track', description: 'felt good', laps };
  mockFetch(async (_url, init) => {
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
    expect(puts[0].description.startsWith('felt good\n\n1:')).toBe(true);
  });

  it('skips on the echo webhook our own write triggers (no loop)', async () => {
    activity.description = mergeIntoDescription(activity.description, buildSplitsBlock(laps)!);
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
    expect(r.text).toBe('1:12, 1:11');
    expect(r.titleApplies).toBe(false); // toggle off
    expect(puts).toHaveLength(0);
  });

  describe('show changes', () => {
    it('adds the change from the previous rep when the user turned it on', async () => {
      showChanges = true;
      activity.laps = [laps[1]!, laps[2]!, laps[3]!].map((l) => ({ ...l })); // 400m 72s, 200m, 400m 71s
      expect((await processActivity(user, 99, { dryRun: true })).text).toBe('1:12, 1:11 (↓1s)');
    });
    it('is off unless set', async () => {
      expect((await processActivity(user, 99, { dryRun: true })).text).toBe('1:12, 1:11');
    });
  });

  describe('auto title', () => {
    const titled = { ...user, auto_title: true };

    it('preview says whether the title would be applied, without writing', async () => {
      activity.name = 'Morning Run';
      let r = await processActivity(titled, 99, { dryRun: true });
      expect(r).toMatchObject({ title: '2x400', currentTitle: 'Morning Run', titleApplies: true });
      activity.name = 'Tuesday track';
      r = await processActivity(titled, 99, { dryRun: true });
      expect(r).toMatchObject({ title: '2x400', titleApplies: false });
      expect(puts).toHaveLength(0);
    });

    it('replaces a default Strava title and the description in one PUT', async () => {
      activity.name = 'Morning Run';
      const r = await processActivity(titled, 99);
      expect(r.status).toBe('updated');
      expect(puts).toHaveLength(1);
      expect(puts[0].name).toBe('2x400');
      expect(puts[0].description).toContain('1:12, 1:11');
    });

    it('never overwrites a title the athlete typed', async () => {
      activity.name = 'Tuesday track workout';
      await processActivity(titled, 99);
      expect(puts[0].name).toBeUndefined();
      expect(puts[0].description).toBeDefined();
    });

    it('re-titles when the current title is one we wrote earlier', async () => {
      activity.name = '1x400 workout'.replace(' workout', '');
      titleWritten = '1x400';
      await processActivity(titled, 99);
      expect(puts[0].name).toBe('2x400');
    });

    it('does nothing on the echo webhook after we set the title', async () => {
      activity.name = '2x400';
      activity.description = mergeIntoDescription(activity.description, buildSplitsBlock(laps)!);
      titleWritten = '2x400';
      expect((await processActivity(titled, 99)).status).toBe('unchanged');
      expect(puts).toHaveLength(0);
    });

    it('does not touch titles when the toggle is off', async () => {
      activity.name = 'Morning Run';
      await processActivity({ ...user, auto_title: false }, 99);
      expect(puts[0].name).toBeUndefined();
    });

    it('title-only mode leaves the description alone', async () => {
      activity.name = 'Morning Run';
      await processActivity(titled, 99, { writeDescription: false });
      expect(puts[0]).toEqual({ name: '2x400' });
    });
  });
});
