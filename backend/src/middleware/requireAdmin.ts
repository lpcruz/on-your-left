import type { NextFunction, Request, Response } from 'express';

/** Strava athlete ids allowed into the admin page: ADMIN_ATHLETE_IDS="123,456". Empty = nobody. */
export function isAdminAthlete(athleteId: number | string | null | undefined): boolean {
  if (athleteId === null || athleteId === undefined) return false;
  const allowed = (process.env.ADMIN_ATHLETE_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return allowed.includes(String(athleteId));
}

/** Use after requireUser. Anyone else gets a plain 404, so the page doesn't even advertise itself. */
export default function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (isAdminAthlete(req.user?.strava_athlete_id)) return next();
  res.status(404).json({ error: 'Not found' });
}
