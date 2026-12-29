/**
 * Dashboard API (all routes require a session).
 *
 *   GET  /api/workouts                       recent workouts we've written splits to
 *   GET  /api/workouts/candidates            recent Workout-labelled runs on Strava (for previewing)
 *   POST /api/workouts/sync                  scan the last 14 days of Strava runs
 *   GET  /api/workouts/:activityId/preview   build the splits text, write nothing
 *   POST /api/workouts/:activityId/apply     build + write now
 *   GET  /api/admin/stats                    usage numbers (admins only, counts and dates, no athlete data)
 *   POST /api/report                         file a GitHub issue on this repo from the in-app form
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import supabase from '../db/client.ts';
import requireUser from '../middleware/requireUser.ts';
import { getUserAccessToken, listActivitiesSince } from '../strava/client.ts';
import { isWorkoutRun } from '../lib/splits.ts';
import { createIssue, parseReport } from '../lib/issue.ts';
import { processActivity } from '../workouts/process.ts';
import { recordError } from '../workouts/errors.ts';
import requireAdmin from '../middleware/requireAdmin.ts';
import { buildStats } from '../lib/adminStats.ts';
import type { ErrorRec, UpdateRec, UserRec } from '../lib/adminStats.ts';

const router = Router();

router.use(rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false }));
router.use(requireUser);

// Issues are public and cost a GitHub API call: a handful per person per hour is plenty.
const reportLimit = rateLimit({
  windowMs: 60 * 60_000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.id ?? 'anon'),
  message: { error: 'You\'ve sent a few reports already — please try again later.' },
});

router.post('/report', reportLimit, async (req, res) => {
  if (!process.env.GITHUB_ISSUES_TOKEN) {
    return res.status(503).json({ error: 'Reporting from the app isn\'t set up.', fallback: true });
  }
  const report = parseReport(req.body);
  if (!report) return res.status(400).json({ error: 'Please add a short summary and some details.' });
  const issue = await createIssue(report);
  if (!issue) return res.status(502).json({ error: 'GitHub didn\'t accept the report.', fallback: true });
  res.status(201).json({ ok: true, number: issue.number, url: issue.url });
});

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
    .order('started_at', { ascending: false, nullsFirst: false })
    .limit(20);

  if (error) return res.status(500).json({ error: error.message });
  res.json({ workouts: data });
});

router.get('/workouts/candidates', async (req, res) => {
  try {
    const token = await getUserAccessToken(req.user);
    const after = Math.floor(Date.now() / 1000) - 30 * 86400;
    const activities = await listActivitiesSince(token, after);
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
    const activities = await listActivitiesSince(token, after);

    // The summary list already carries type, name and workout_type — filter before
    // spending a detailed-activity call (Strava rate limits) on each run.
    const candidates = activities.filter(isWorkoutRun);

    const results = [];
    for (const a of candidates) {
      try {
        const r = await processActivity(req.user, a.id);
        results.push({ id: a.id, name: a.name, status: r.status });
      } catch (err) {
        await recordError(req.user.id, a.id, 'sync');
        throw err;
      }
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
    await recordError(req.user.id, req.params.activityId, 'apply');
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// ── Admin ────────────────────────────────────────────────────────────────────

/** Supabase returns at most 1000 rows per request, so page through. */
async function fetchAll<T>(table: string, columns: string, required = true): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select(columns).order('id').range(from, from + 999);
    if (error) {
      if (required) throw new Error(error.message);
      console.warn(`Admin stats: could not read ${table}:`, error.message);
      return out;
    }
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

router.get('/admin/stats', requireAdmin, async (_req, res) => {
  try {
    const [users, updates, errors] = await Promise.all([
      fetchAll<UserRec>('users', 'id, created_at, last_login_at, auto_describe, auto_title, show_changes, calibrate_reps, show_signature'),
      fetchAll<UpdateRec>('workout_updates', 'id, user_id, created_at, updated_at'),
      fetchAll<ErrorRec>('workout_errors', 'id, user_id, source, created_at', false),
    ]);
    const cap = Number.parseInt(process.env.SEAT_CAP ?? '', 10);
    res.json(buildStats(users, updates, errors, new Date(), { cap: cap > 0 ? cap : 10 }));
  } catch (err) {
    console.error('admin stats failed:', err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: 'Could not load stats' });
  }
});

export default router;
