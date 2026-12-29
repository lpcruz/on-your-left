/**
 * Strava webhook.
 *
 *   GET  /webhook/strava  — one-time subscription verification
 *   POST /webhook/strava  — events:
 *       activity.create / activity.update → write workout splits (if a workout run)
 *       athlete.update with authorized=false → user revoked us; delete their tokens
 *
 * We handle `update` as well as `create` because runners usually set the
 * activity type to "Workout" *after* the upload syncs.
 */
import { Router } from 'express';
import supabase from '../db/client.ts';
import { processActivity } from '../workouts/process.ts';
import { recordError } from '../workouts/errors.ts';

const router = Router();

const VERIFY_TOKEN = process.env.STRAVA_WEBHOOK_VERIFY_TOKEN ?? 'oyl-webhook-verify';

router.get('/strava', (req, res) => {
  const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;

  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    console.log('✅ Strava webhook verified');
    return res.json({ 'hub.challenge': challenge });
  }
  res.status(403).json({ error: 'Verification failed' });
});

router.post('/strava', (req, res) => {
  // Strava expects a 200 within 2 seconds — ack first, work after.
  res.sendStatus(200);
  handleEvent(req.body ?? {}).catch((err: unknown) =>
    // Constant format string; ids are logged only once validated as integers (see safeId).
    console.error('Webhook error', { owner: safeId(req.body?.owner_id), object: safeId(req.body?.object_id) }, errorText(err))
  );
});

/** Webhook bodies are attacker-controlled: only ever log or query with a value that is provably an integer. */
function safeId(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
}

/** Strip control characters so an error message can't forge extra log lines. */
function errorText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(/[\r\n\u2028\u2029]/g, ' ').slice(0, 300);
}

/** Strava push event; every field is optional because we validate rather than trust it. */
interface StravaEvent {
  object_type?: string;
  aspect_type?: string;
  owner_id?: number;
  object_id?: number;
  updates?: { authorized?: string };
}

export async function handleEvent({ object_type, aspect_type, owner_id, object_id, updates }: StravaEvent) {
  const owner = safeId(owner_id);
  const object = safeId(object_id);

  if (object_type === 'athlete' && updates?.authorized === 'false') {
    if (owner === null) return;
    await supabase.from('users').delete().eq('strava_athlete_id', owner);
    console.log('Athlete revoked access — removed');
    return;
  }

  if (object_type !== 'activity' || !['create', 'update'].includes(aspect_type ?? '')) return;
  if (owner === null || object === null) return; // Strava always sends numbers

  const { data: user } = await supabase
    .from('users')
    .select('id, access_token, refresh_token, token_expires_at, auto_describe, auto_title')
    .eq('strava_athlete_id', owner)
    .single();

  if (!user || (!user.auto_describe && !user.auto_title)) return; // unknown athlete, or everything switched off

  let result;
  try {
    result = await processActivity(user, object, { writeDescription: user.auto_describe });
  } catch (err) {
    await recordError(user.id, object, 'webhook');
    throw err;
  }
  console.log('Activity processed for user', user.id, result.status); // our own DB id, never the request's
}

export default router;
