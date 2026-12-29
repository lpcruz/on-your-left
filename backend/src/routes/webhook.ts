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
    console.error(`Webhook error (owner=${req.body?.owner_id}, object=${req.body?.object_id}):`, err instanceof Error ? err.message : String(err))
  );
});

/** Strava push event; every field is optional because we validate rather than trust it. */
interface StravaEvent {
  object_type?: string;
  aspect_type?: string;
  owner_id?: number;
  object_id?: number;
  updates?: { authorized?: string };
}

export async function handleEvent({ object_type, aspect_type, owner_id, object_id, updates }: StravaEvent) {
  if (object_type === 'athlete' && updates?.authorized === 'false') {
    await supabase.from('users').delete().eq('strava_athlete_id', owner_id);
    console.log(`Athlete ${owner_id} revoked access — removed`);
    return;
  }

  if (object_type !== 'activity' || !['create', 'update'].includes(aspect_type ?? '')) return;
  if (typeof owner_id !== 'number' || !Number.isSafeInteger(owner_id)) return;
  if (typeof object_id !== 'number' || !Number.isSafeInteger(object_id)) return; // Strava always sends numbers

  const { data: user } = await supabase
    .from('users')
    .select('id, access_token, refresh_token, token_expires_at, auto_describe, auto_title')
    .eq('strava_athlete_id', owner_id)
    .single();

  if (!user || (!user.auto_describe && !user.auto_title)) return; // unknown athlete, or everything switched off

  const result = await processActivity(user, object_id, { writeDescription: user.auto_describe });
  console.log(`Activity ${object_id}: ${result.status}`);
}

export default router;
