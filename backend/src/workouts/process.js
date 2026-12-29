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
import supabase from '../db/client.js';
import { buildSplitsBlock, isWorkoutRun, mergeIntoDescription } from '../lib/splits.js';
import { buildWorkoutTitle, isGenericTitle } from '../lib/title.js';
import { getActivity, getUserAccessToken, updateActivity } from '../strava/client.js';

async function record(user, activity, fields) {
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

async function titleWrittenByUs(activityId) {
  const { data } = await supabase
    .from('workout_updates')
    .select('title_written')
    .eq('strava_activity_id', activityId)
    .maybeSingle();
  return data?.title_written ?? null;
}

/**
 * @param {object} user  users row (id, tokens, auto_title)
 * @param {number|string} activityId
 * @param {object} [opts]
 * @param {boolean} [opts.dryRun]            build text/title but don't touch Strava or the DB
 * @param {boolean} [opts.writeDescription]  false → leave the description alone (title only)
 * @returns {Promise<{status: string, text?: string, title?: string|null, currentTitle?: string, titleApplies?: boolean}>}
 *   status: updated | unchanged | preview | skipped-not-workout | skipped-no-laps
 */
export async function processActivity(user, activityId, { dryRun = false, writeDescription = true } = {}) {
  const token = await getUserAccessToken(user);
  const activity = await getActivity(token, activityId);

  if (!isWorkoutRun(activity)) return { status: 'skipped-not-workout' };

  const block = buildSplitsBlock(activity.laps);
  if (!block) return { status: 'skipped-no-laps' };

  const title = buildWorkoutTitle(activity.laps);

  // Only replace default Strava titles, or one we wrote earlier — never a title the athlete typed.
  let newName = null;
  if (
    user.auto_title && title && title !== activity.name &&
    (isGenericTitle(activity.name) || (await titleWrittenByUs(activity.id)) === activity.name)
  ) {
    newName = title;
  }

  if (dryRun) {
    return { status: 'preview', text: block, title, currentTitle: activity.name, titleApplies: !!newName };
  }

  const body = {};

  if (writeDescription) {
    const description = mergeIntoDescription(activity.description, block);
    if (description !== (activity.description ?? '')) body.description = description;
  }

  if (newName) body.name = newName;

  if (!Object.keys(body).length) return { status: 'unchanged', text: block, title };

  await updateActivity(token, activity.id, body);
  await record(user, activity, {
    ...(body.description ? { splits_text: block } : {}),
    lap_count: activity.laps.length,
    ...(body.name ? { title_written: body.name } : {}),
  });
  console.log(`✅ Updated activity ${activity.id} (${Object.keys(body).join(' + ')})`);
  return { status: 'updated', text: block, title: body.name ?? null };
}
