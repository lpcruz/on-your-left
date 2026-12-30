/**
 * Called by the scheduled GitHub Actions workflow, never by a browser.
 *
 *   POST /internal/poll   Authorization: Bearer <CRON_SECRET>
 *
 * Answers 404 (not 401) to anyone without the secret, so the path doesn't advertise itself, and 404
 * for everyone if CRON_SECRET isn't set. The work runs after the response, since Heroku cuts requests off at 30s.
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { timingSafeEqual } from 'crypto';
import { pollRecentWorkouts } from '../workouts/poll.ts';

const router = Router();

router.use(rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: true, legacyHeaders: false }));

function authorised(header: string | undefined): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header?.startsWith('Bearer ')) return false;
  const given = Buffer.from(header.slice(7));
  const want = Buffer.from(secret);
  return given.length === want.length && timingSafeEqual(given, want);
}

let running = false;

router.post('/poll', (req, res) => {
  if (!authorised(req.headers.authorization)) return res.status(404).json({ error: 'Not found' });
  if (running) return res.status(202).json({ started: false, reason: 'already running' });
  running = true;
  res.status(202).json({ started: true });
  pollRecentWorkouts()
    .then((s) => console.log('Poll done', s))
    .catch((err: unknown) => console.warn('Poll crashed:', err instanceof Error ? err.message : 'unknown error'))
    .finally(() => { running = false; });
});

export default router;
