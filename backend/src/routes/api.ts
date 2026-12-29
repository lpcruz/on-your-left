/**
 * Dashboard API (all routes require a session).
 *
 *   GET  /api/workouts                       recent workouts we've written splits to
 *   GET  /api/workouts/candidates            recent Workout-labelled runs on Strava (for previewing)
 *   POST /api/workouts/sync                  scan the last 14 days of Strava runs
 *   GET  /api/workouts/:activityId/preview   build the splits text, write nothing
 *   POST /api/workouts/:activityId/apply     build + write now
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import supabase from '../db/client.ts';
import requireUser from '../middleware/requireUser.ts';
import { getUserAccessToken, listActivities } from '../strava/client.ts';
import { isWorkoutRun } from '../lib/splits.ts';
import { processActivity } from '../workouts/process.ts';

const router = Router();

router.use(rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false }));
router.use(requireUser);

// The id is interpolated into a Strava API path — digits only, so it can't smuggle in "../".
router.param('activityId', (_req, res, next, id: string) => {
  if (/^\d{1,20}$/.test(id)) return next();
  res.status(400).json({ error: 'Invalid activity id' });
});

const SYNC_DAYS = 14;

router.get('/workouts', async (req, res) => {
  const { data, error } = await supabase
    .from('workout_updates')
    .select('strava_activity_id, name, started_at, lap_count, splits_text, title_written, updated_at')
    .eq('user_id', req.user.id)
    .order('started_at', { ascending: false })
    .limit(20);

  if (error) return res.status(500).json({ error: error.message });
  res.json({ workouts: data });
});

router.get('/workouts/candidates', async (req, res) => {
  try {
    const token = await getUserAccessToken(req.user);
    const after = Math.floor(Date.now() / 1000) - 30 * 86400;
    const activities = await listActivities(token, { after, perPage: 50 });
    res.json({
      activities: activities
        .filter(isWorkoutRun)
        .map((a) => ({ id: a.id, name: a.name, start_date: a.start_date, distance: a.distance })),
    });
  } catch (err) {
    console.error('candidates failed:', err instanceof Error ? err.message : String(err));
    res.status(502).json({ error: 'Could not load runs from Strava' });
  }
});

router.post('/workouts/sync', async (req, res) => {
  try {
    const token = await getUserAccessToken(req.user);
    const after = Math.floor(Date.now() / 1000) - SYNC_DAYS * 86400;
    const activities = await listActivities(token, { after, perPage: 50 });

    // The summary list already carries type, name and workout_type — filter before
    // spending a detailed-activity call (Strava rate limits) on each run.
    const candidates = activities.filter(isWorkoutRun);

    const results = [];
    for (const a of candidates) {
      const r = await processActivity(req.user, a.id);
      results.push({ id: a.id, name: a.name, status: r.status });
    }
    res.json({ scanned: activities.length, workouts: results });
  } catch (err) {
    console.error('sync failed:', err instanceof Error ? err.message : String(err));
    res.status(502).json({ error: 'Could not sync with Strava' });
  }
});

router.get('/workouts/:activityId/preview', async (req, res) => {
  try {
    res.json(await processActivity(req.user, req.params.activityId, { dryRun: true }));
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

router.post('/workouts/:activityId/apply', async (req, res) => {
  try {
    res.json(await processActivity(req.user, req.params.activityId));
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

export default router;
