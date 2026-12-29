/**
 * Process one Strava activity: if it's a workout run, write the splits line
 * into its description (replacing any previous one) and, if the user opted in,
 * a generated title like "3(4x400)". Records the outcome.
 *
 * Idempotent and loop-safe: our own PUT triggers an `activity.update` webhook,
 * which lands back here — but nothing would change, so we skip.
 *
 * Titles are only replaced when they're Strava defaults ("Morning Run") or
 * were written by us — a title you typed yourself is never overwritten.
 */
import supabase from '../db/client.ts';
import { buildSplitsBlock, isWorkoutRun, mergeIntoDescription } from '../lib/splits.ts';
import { buildWorkoutTitle, isGenericTitle } from '../lib/title.ts';
import { calibrateLaps, needsCalibration } from '../lib/calibrate.ts';
import { signatureLine } from '../lib/signature.ts';
import { readFlag } from '../db/prefs.ts';
import { getActivity, getActivityStreams, getUserAccessToken, updateActivity } from '../strava/client.ts';
import type { ProcessResult, StravaActivity, TokenUser } from '../types.ts';

async function record(user: TokenUser, activity: StravaActivity, fields: Record<string, unknown>) {
  const { error } = await supabase.from('workout_updates').upsert(
    {
      user_id: user.id,
      strava_activity_id: activity.id,
      name: activity.name ?? null,
      started_at: activity.start_date ?? null,
      updated_at: new Date().toISOString(),
      ...fields,
    },
    { onConflict: 'strava_activity_id' }
  );
  if (error) console.warn(`workout_updates upsert failed for ${activity.id}:`, error.message);
}

async function titleWrittenByUs(activityId: number): Promise<string | null> {
  const { data } = await supabase
    .from('workout_updates')
    .select('title_written')
    .eq('strava_activity_id', activityId)
    .maybeSingle<{ title_written: string | null }>();
  return data?.title_written ?? null;
}

/**
 * Options:
 *  - dryRun            build text/title but don't touch Strava or the DB
 *  - writeDescription  false → leave the description alone (title only)
 *
 * status: updated | unchanged | preview | skipped-not-workout | skipped-no-laps
 */
export async function processActivity(
  user: TokenUser,
  activityId: number | string,
  { dryRun = false, writeDescription = true }: { dryRun?: boolean; writeDescription?: boolean } = {}
): Promise<ProcessResult> {
  const token = await getUserAccessToken(user);
  const activity = await getActivity(token, activityId);

  if (!isWorkoutRun(activity)) return { status: 'skipped-not-workout' };

  let laps = activity.laps;
  // Opt-in: restate reps whose lap button was hit late/early using the distance stream.
  if (laps && needsCalibration(laps) && (await readFlag(user.id, 'calibrate_reps'))) {
    try {
      const streams = await getActivityStreams(token, activity.id);
      if (streams) laps = calibrateLaps(laps, streams);
    } catch (err) {
      console.warn('Rep calibration skipped:', err instanceof Error ? err.message : String(err));
    }
  }

  const block = buildSplitsBlock(laps, { showChanges: await readFlag(user.id, 'show_changes') });
  if (!block) return { status: 'skipped-no-laps' };

  const title = buildWorkoutTitle(laps);

  // Only replace default Strava titles, or one we wrote earlier — never a title the athlete typed.
  let newName: string | null = null;
  if (
    user.auto_title && title && title !== activity.name &&
    (isGenericTitle(activity.name) || (await titleWrittenByUs(activity.id)) === activity.name)
  ) {
    newName = title;
  }

  if (dryRun) {
    return { status: 'preview', text: block, title, currentTitle: activity.name, titleApplies: !!newName };
  }

  const body: { description?: string; name?: string } = {};

  if (writeDescription) {
    const signature = (await readFlag(user.id, 'show_signature')) ? signatureLine() : null;
    const description = mergeIntoDescription(activity.description, block, signature);
    if (description !== (activity.description ?? '')) body.description = description;
  }

  if (newName) body.name = newName;

  if (!Object.keys(body).length) return { status: 'unchanged', text: block, title };

  await updateActivity(token, activity.id, body);
  await record(user, activity, {
    ...(body.description ? { splits_text: block } : {}),
    lap_count: activity.laps?.length ?? 0,
    ...(body.name ? { title_written: body.name } : {}),
  });
  console.log(`✅ Updated activity ${activity.id} (${Object.keys(body).join(' + ')})`);
  return { status: 'updated', text: block, title: body.name ?? null };
}
