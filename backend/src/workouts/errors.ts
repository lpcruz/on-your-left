import supabase from '../db/client.ts';

/**
 * Note that processing an activity failed, so the admin page can show an error rate. Stores only
 * our user id, the activity id and where it happened (never the error text). Must never throw:
 * it runs inside error handlers.
 */
export async function recordError(userId: number | string, activityId: number | string | null, source: 'webhook' | 'sync' | 'apply' | 'poll') {
  try {
    const id = activityId === null ? null : Number(activityId);
    const { error } = await supabase.from('workout_errors').insert({
      user_id: userId,
      strava_activity_id: id !== null && Number.isSafeInteger(id) ? id : null,
      source,
    });
    if (error) console.warn('Could not record a workout error:', error.message);
  } catch {
    /* ignore */
  }
}
