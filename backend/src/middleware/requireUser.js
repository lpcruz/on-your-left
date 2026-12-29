import jwt from 'jsonwebtoken';
import supabase from '../db/client.js';

const JWT_SECRET = process.env.JWT_SECRET ?? 'dev-jwt-secret-change-in-prod';

/** Loads the signed-in user (incl. Strava tokens) onto req.user, or 401s. */
export default async function requireUser(req, res, next) {
  const token = req.cookies?.pahina_session;
  if (!token) return res.status(401).json({ error: 'Not authenticated' });

  try {
    const { userId } = jwt.verify(token, JWT_SECRET);
    const { data: user } = await supabase
      .from('users')
      .select('id, strava_athlete_id, access_token, refresh_token, token_expires_at, auto_describe, auto_title')
      .eq('id', userId)
      .single();
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid session' });
  }
}
