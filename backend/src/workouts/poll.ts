/**
 * Safety net for what Strava's webhook doesn't report. Strava only pushes an event when an
 * activity's title, type or privacy changes, so labelling a run "Workout" afterwards (the workout-type
 * dropdown) can go unnoticed. This looks at each athlete's recent runs and writes the ones that
 * are workouts but haven't been written yet.
 *
 * Cheap on Strava's rate limits: one list request per athlete per run, and a full activity fetch
 * only for a workout we haven't processed. Activities we looked at but couldn't use (e.g. no laps)
 * are not retried for a few hours.
 */
import supabase from '../db/client.ts';
import { isWorkoutRun } from '../lib/splits.ts';
import { getUserAccessToken, listActivitiesSince } from '../strava/client.ts';
import { processActivity } from './process.ts';
import { recordError } from './errors.ts';
import type { UserRow } from '../types.ts';

const LOOKBACK_HOURS = 36;
const RETRY_AFTER_MS = 6 * 60 * 60 * 1000;

/** activity id → when we last looked at it without writing anything. In memory: a restart just means one extra look. */
const looked = new Map<number, number>();

type PollUser = Pick<UserRow, 'id' | 'access_token' | 'refresh_token' | 'token_expires_at' | 'auto_describe' | 'auto_title'>;

export interface PollSummary { users: number; checked: number; written: number; errors: number }

export async function pollRecentWorkouts(now = Date.now()): Promise<PollSummary> {
  const summary: PollSummary = { users: 0, checked: 0, written: 0, errors: 0 };

  const { data: users, error } = await supabase
    .from('users')
    .select('id, access_token, refresh_token, token_expires_at, auto_describe, auto_title');
  if (error || !users) {
    console.warn('Poll: could not read users:', error?.message);
    return summary;
  }

  for (const user of users as PollUser[]) {
    if (!user.auto_describe && !user.auto_title) continue; // everything switched off
    summary.users++;
    try {
      const token = await getUserAccessToken(user);
      const after = Math.floor(now / 1000) - LOOKBACK_HOURS * 3600;
      const workouts = (await listActivitiesSince(token, after)).filter(isWorkoutRun);
      if (!workouts.length) continue;

      const { data: done } = await supabase
        .from('workout_updates')
        .select('strava_activity_id')
        .eq('user_id', user.id)
        .in('strava_activity_id', workouts.map((a) => a.id));
      const written = new Set((done ?? []).map((r: { strava_activity_id: number | string }) => Number(r.strava_activity_id)));

      for (const a of workouts) {
        if (written.has(a.id)) continue;
        const last = looked.get(a.id);
        if (last !== undefined && now - last < RETRY_AFTER_MS) continue;
        summary.checked++;
        try {
          const r = await processActivity(user, a.id, { writeDescription: user.auto_describe });
          if (r.status === 'updated') summary.written++;
          else looked.set(a.id, now);
        } catch {
          summary.errors++;
          looked.set(a.id, now);
          await recordError(user.id, a.id, 'poll');
        }
      }
    } catch (err) {
      summary.errors++;
      console.warn('Poll failed for user', user.id, err instanceof Error ? err.message.replace(/[\r\n]+/g, ' ').slice(0, 200) : 'unknown error');
    }
  }
  return summary;
}

/** Test hook: forget what has been looked at. */
export const _resetPollMemory = () => looked.clear();
