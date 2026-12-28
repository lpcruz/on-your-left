/**
 * Process one Strava activity: if it's a workout run, write the splits block
 * into its description (replacing any previous block) and record the outcome.
 *
 * Idempotent and loop-safe: our own PUT triggers an `activity.update` webhook,
 * which lands back here — but the merged description is identical, so we skip.
 */
import supabase from '../db/client.js';
import { buildSplitsBlock, isWorkoutRun, mergeIntoDescription } from '../lib/splits.js';
import { getActivity, getUserAccessToken, updateDescription } from '../strava/client.js';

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

/**
 * @param {object} user  users row (needs id + token columns)
 * @param {number|string} activityId
 * @param {{dryRun?: boolean}} opts  dryRun: build the text but don't touch Strava or the DB
 * @returns {Promise<{status: string, text?: string}>}
 *   status: updated | unchanged | preview | skipped-not-workout | skipped-no-laps
 */
export async function processActivity(user, activityId, { dryRun = false } = {}) {
  const token = await getUserAccessToken(user);
  const activity = await getActivity(token, activityId);

  if (!isWorkoutRun(activity)) return { status: 'skipped-not-workout' };

  const block = buildSplitsBlock(activity.laps);
  if (!block) return { status: 'skipped-no-laps' };

  if (dryRun) return { status: 'preview', text: block };

  const description = mergeIntoDescription(activity.description, block);
  if (description === (activity.description ?? '')) {
    return { status: 'unchanged', text: block };
  }

  await updateDescription(token, activity.id, description);
  await record(user, activity, { splits_text: block, lap_count: activity.laps.length });
  console.log(`✅ Wrote splits to activity ${activity.id} (${activity.laps.length} laps)`);
  return { status: 'updated', text: block };
}
