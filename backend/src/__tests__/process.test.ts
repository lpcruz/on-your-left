import type { StravaActivity } from '../types.ts';
import { describe, it, expect, vi, beforeEach } from 'vitest';

let titleWritten: string | null = null;
let showChanges: boolean | null = null;
let calibrateReps: boolean | null = null;
let showSignature: boolean | null = null;
vi.mock('../db/client.ts', () => ({
  default: {
    from: () => ({
      upsert: vi.fn().mockResolvedValue({ error: null }),
      update: () => ({ eq: vi.fn() }),
      select: (cols: string) => ({ eq: () => ({ maybeSingle: async () => (cols === 'show_changes' ? { data: { show_changes: showChanges }, error: null } : cols === 'calibrate_reps' ? { data: { calibrate_reps: calibrateReps }, error: null } : cols === 'show_signature' ? { data: { show_signature: showSignature }, error: null } : { data: titleWritten ? { title_written: titleWritten } : null }) }) }),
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
  calibrateReps = null;
  showSignature = null;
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
    expect(puts[0].description.startsWith('felt good\n\n72')).toBe(true);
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
    expect(r.text).toBe('72, 71');
    expect(r.titleApplies).toBe(false); // toggle off
    expect(puts).toHaveLength(0);
  });

  describe('show changes', () => {
    it('adds the change from the previous rep when the user turned it on', async () => {
      showChanges = true;
      activity.laps = [laps[1]!, laps[2]!, laps[3]!].map((l) => ({ ...l })); // 400m 72s, 200m, 400m 71s
      expect((await processActivity(user, 99, { dryRun: true })).text).toBe('72, 71 (↓1s)');
    });
    it('is off unless set', async () => {
      expect((await processActivity(user, 99, { dryRun: true })).text).toBe('72, 71');
    });
  });

  describe('signature', () => {
    const sig = 'Splits by Project Pahina · https://app.example.com/?ref=strava';
    beforeEach(() => { process.env.FRONTEND_URL = 'https://app.example.com'; });

    it('is added under the splits when the user has it on', async () => {
      showSignature = true;
      await processActivity(user, 99);
      expect(puts[0].description).toBe(`felt good\n\n72, 71\n\n\n${sig}`);
    });
    it('is left out when off', async () => {
      await processActivity(user, 99);
      expect(puts[0].description).not.toContain('Project Pahina');
    });
    it('is removed from an activity that has it once the user turns it off', async () => {
      activity.description = `felt good\n\n72, 71\n\n\n${sig}`;
      const r = await processActivity(user, 99);
      expect(r.status).toBe('updated');
      expect(puts[0].description).toBe('felt good\n\n72, 71');
    });
    it('does nothing on the echo of our own write (no loop)', async () => {
      showSignature = true;
      activity.description = `felt good\n\n72, 71\n\n\n${sig}`;
      expect((await processActivity(user, 99)).status).toBe('unchanged');
    });
    it('is never written outside production (non-https address)', async () => {
      showSignature = true;
      process.env.FRONTEND_URL = 'http://localhost:5173';
      await processActivity(user, 99);
      expect(puts[0].description).not.toContain('Project Pahina');
    });
  });

  describe('calibrate reps', () => {
    // jog 20s at 3 m/s, a 400m at 6 m/s (~67s), jog again; the lap was hit 5s late and ended 3s late
    const time: number[] = [], distance: number[] = [];
    let d = 0;
    for (let t = 0; t <= 130; t++) {
      time.push(t);
      distance.push(d);
      d += t < 20 ? 3 : t < 20 + 67 ? 6 : 3;
    }
    const late = { distance: distance[92]! - distance[30]!, elapsed_time: 62, moving_time: 62, start_index: 30, end_index: 92 }; // 357m in 62
    let streamCalls: number;
    beforeEach(() => {
      streamCalls = 0;
      activity.laps = [late, { ...late }, { ...late }];
      const base = globalThis.fetch;
      mockFetch(async (url, init) => {
        if (String(url).includes('/streams')) {
          streamCalls++;
          return { ok: true, json: async () => ({ time: { data: time }, distance: { data: distance } }) };
        }
        return (base as any)(url, init);
      });
    });

    it('is off unless set: no stream request, laps used as recorded', async () => {
      const r = await processActivity(user, 99, { dryRun: true });
      expect(streamCalls).toBe(0);
      expect(r.text).toBe('62 @ 4:39/mi, 62 @ 4:39/mi, 62 @ 4:39/mi'); // short laps read as pace work
    });
    it('restates late-lapped reps as the standard distance when on', async () => {
      calibrateReps = true;
      const r = await processActivity(user, 99, { dryRun: true, });
      expect(streamCalls).toBe(1);
      expect(r.text).toMatch(/^6[67], 6[67], 6[67]$/); // the true ~67s for a full 400m, not the short lap's 62s
      expect(r.title).toBe('3x400');
    });
    it('falls back to the raw laps if the streams can not be fetched', async () => {
      calibrateReps = true;
      mockFetch(async (url) => {
        if (String(url).includes('/streams')) throw new Error('boom');
        return { ok: true, json: async () => activity };
      });
      expect((await processActivity(user, 99, { dryRun: true })).status).toBe('preview');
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
      expect(puts[0].description).toContain('72, 71');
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
