/**
 * Strava OAuth for end-users.
 * Scope: read + activity:read_all + activity:write
 *   - activity:read_all  → needed to fetch laps for webhook-delivered activities
 *   - activity:write     → needed to write splits into the description
 *
 * Flow:
 *   GET /auth/strava          → redirect to Strava consent page
 *   GET /auth/strava/callback → exchange code, upsert user, set JWT cookie
 *   GET /auth/me              → return current user from JWT
 *   POST /auth/logout         → clear cookie
 */
import { Router } from 'express';
import type { CookieOptions } from 'express';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import { randomBytes, timingSafeEqual } from 'crypto';
import supabase from '../db/client.ts';
import { readFlag } from '../db/prefs.ts';
import { isAdminAthlete } from '../middleware/requireAdmin.ts';
import requireUser from '../middleware/requireUser.ts';
import { encryptSecret } from '../lib/crypto.ts';
import { deauthorize, disconnectUser } from '../strava/disconnect.ts';
import { PASS_COOKIE, PASS_MAX_AGE, hasPass, inviteCode, inviteMatches, seatsFull, signPass } from '../lib/access.ts';

const router = Router();

// Generous for real use (a login is a handful of requests), tight enough to blunt brute-forcing and abuse.
router.use(rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false }));

const CLIENT_ID     = process.env.STRAVA_CLIENT_ID;
const CLIENT_SECRET = process.env.STRAVA_CLIENT_SECRET;
const JWT_SECRET    = process.env.JWT_SECRET ?? 'dev-jwt-secret-change-in-prod';
const FRONTEND_URL  = process.env.FRONTEND_URL ?? 'http://localhost:5173';
const API_BASE      = process.env.API_BASE ?? 'http://localhost:3001';

// Strava requires activity:read_all for webhook-delivered activities
const SCOPE = 'read,activity:read_all,activity:write';
// Strava lets people untick boxes on the consent screen; without these we can neither read laps
// (private activities included) nor write the description, so the connection would silently do nothing.
const REQUIRED_SCOPES = ['activity:read_all', 'activity:write'];
const grantedAll = (scope: unknown) => {
  const granted = typeof scope === 'string' ? scope.split(',') : [];
  return REQUIRED_SCOPES.every((s) => granted.includes(s));
};

// `secure` is off only outside production: browsers refuse Secure cookies on plain-http localhost.
// Cookie options are written inline at each res.cookie() call so the flags are visible to reviewers and scanners.
const IS_PROD = process.env.NODE_ENV === 'production';
// Clearing must use the same attributes the cookie was set with.
const cookieOptions = (maxAge: number): CookieOptions => ({ httpOnly: true, sameSite: 'lax', secure: IS_PROD, maxAge });
const SESSION_MAX_AGE = 30 * 24 * 60 * 60 * 1000; // 30 days
const STATE_MAX_AGE = 10 * 60 * 1000;

interface StravaTokenResponse {
  access_token?: string;
  refresh_token: string;
  expires_at: number;
  athlete: {
    id: number;
    firstname: string;
    lastname: string;
    profile_medium?: string;
    profile?: string;
    city?: string;
    state?: string;
    country?: string;
  };
}

type SessionPayload = { userId: number | string };

// Login-CSRF protection: a random `state` is bound to this browser by a short-lived cookie
// and must come back unchanged from Strava, or the callback is rejected.
const STATE_COOKIE = 'pahina_oauth_state';

function stateMatches(expected: unknown, actual: unknown): boolean {
  if (typeof expected !== 'string' || typeof actual !== 'string' || expected.length !== actual.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

// ── GET /auth/strava ──────────────────────────────────────────────────────────
// Public, and only booleans: lets the home page show "full" / "invite only" instead of a dead button.
router.get('/status', async (_req, res) => {
  res.json({ full: await seatsFull(), inviteOnly: inviteCode() !== null });
});

router.get('/strava', (req, res) => {
  if (!CLIENT_ID) return res.status(503).json({ error: 'Strava not configured' });

  // Invite-only (INVITE_CODE set): a valid ?invite= link, or a browser that was invited or has signed in before.
  if (inviteCode() !== null) {
    if (inviteMatches(req.query.invite)) {
      res.cookie(PASS_COOKIE, signPass(), { httpOnly: true, sameSite: 'lax', secure: IS_PROD, maxAge: PASS_MAX_AGE });
    } else if (!hasPass(req.cookies?.[PASS_COOKIE])) {
      return res.redirect(`${FRONTEND_URL}?auth=invite`);
    }
  }

  const state = randomBytes(16).toString('hex');
  res.cookie(STATE_COOKIE, state, { httpOnly: true, sameSite: 'lax', secure: IS_PROD, maxAge: STATE_MAX_AGE });

  const redirectUri = `${API_BASE}/auth/strava/callback`;
  const url =
    `https://www.strava.com/oauth/authorize` +
    `?client_id=${CLIENT_ID}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&response_type=code` +
    `&approval_prompt=auto` +
    `&scope=${encodeURIComponent(SCOPE)}` +
    `&state=${state}`;

  res.redirect(url);
});

// ── GET /auth/strava/callback ─────────────────────────────────────────────────
router.get('/strava/callback', async (req, res) => {
  const { code, error, scope, state } = req.query;

  const expectedState = req.cookies?.[STATE_COOKIE];
  res.clearCookie(STATE_COOKIE, cookieOptions(0));
  if (!stateMatches(expectedState, state)) {
    return res.redirect(`${FRONTEND_URL}?auth=error`);
  }

  if (error || !code) {
    return res.redirect(`${FRONTEND_URL}?auth=denied`);
  }

  // Checked before the code exchange, so a partial grant never creates a connection.
  if (!grantedAll(scope)) {
    return res.redirect(`${FRONTEND_URL}?auth=scope`);
  }

  try {
    // Exchange code for tokens
    const tokenRes = await fetch('https://www.strava.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        code,
        grant_type: 'authorization_code',
      }),
    });

    const tokenData = (await tokenRes.json()) as StravaTokenResponse;
    if (!tokenData.access_token) {
      console.error('Strava token exchange failed:', tokenData);
      return res.redirect(`${FRONTEND_URL}?auth=error`);
    }

    const athlete = tokenData.athlete;

    // Only a brand-new athlete needs a seat or an invite; people who already have an account always get back in.
    // A refused newcomer has just authorized us on Strava, so revoke that straight away to free their seat there too.
    const { data: existing } = await supabase.from('users').select('id').eq('strava_athlete_id', athlete.id).maybeSingle();
    if (!existing) {
      const needsInvite = inviteCode() !== null && !hasPass(req.cookies?.[PASS_COOKIE]);
      const refusal = needsInvite ? 'invite' : (await seatsFull()) ? 'full' : null;
      if (refusal) {
        await deauthorize(tokenData.access_token).catch(() => false);
        return res.redirect(`${FRONTEND_URL}?auth=${refusal}`);
      }
    }

    // Upsert user in DB
    const { data: user, error: dbErr } = await supabase
      .from('users')
      .upsert(
        {
          strava_athlete_id: athlete.id,
          name:             `${athlete.firstname} ${athlete.lastname}`,
          firstname:        athlete.firstname,
          lastname:         athlete.lastname,
          profile_photo:    athlete.profile_medium ?? athlete.profile,
          city:             athlete.city,
          state:            athlete.state,
          country:          athlete.country,
          access_token:     encryptSecret(tokenData.access_token),
          refresh_token:    encryptSecret(tokenData.refresh_token),
          token_expires_at: tokenData.expires_at,
          scope:            scope ?? SCOPE,
          last_login_at:    new Date().toISOString(),
        },
        { onConflict: 'strava_athlete_id', ignoreDuplicates: false }
      )
      .select('id, strava_athlete_id, name, firstname, profile_photo, city, state')
      .single();

    if (dbErr) {
      console.error('DB upsert failed:', dbErr.message);
      return res.redirect(`${FRONTEND_URL}?auth=error`);
    }

    // Issue JWT
    const token = jwt.sign(
      { userId: user.id }, // minimal claims: the token is readable by anyone holding it
      JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.cookie(PASS_COOKIE, signPass(), { httpOnly: true, sameSite: 'lax', secure: IS_PROD, maxAge: PASS_MAX_AGE });
    res.cookie('pahina_session', token, { httpOnly: true, sameSite: 'lax', secure: IS_PROD, maxAge: SESSION_MAX_AGE });
    res.redirect(`${FRONTEND_URL}/profile?auth=success`);
  } catch (err) {
    console.error('Auth callback error:', err instanceof Error ? err.message : String(err));
    res.redirect(`${FRONTEND_URL}?auth=error`);
  }
});

// ── GET /auth/me ──────────────────────────────────────────────────────────────
router.get('/me', async (req, res) => {
  const token = req.cookies?.pahina_session;
  if (!token) return res.status(401).json({ user: null });

  try {
    const payload = jwt.verify(token, JWT_SECRET) as SessionPayload;

    const { data: user, error } = await supabase
      .from('users')
      .select('id, strava_athlete_id, name, firstname, lastname, profile_photo, city, state, country, last_login_at, auto_describe, auto_title')
      .eq('id', payload.userId)
      .single();

    if (error || !user) return res.status(401).json({ user: null });

    // Read separately so this keeps working before these optional columns have been added.
    const [show_changes, calibrate_reps, show_signature] = await Promise.all([
      readFlag(payload.userId, 'show_changes'),
      readFlag(payload.userId, 'calibrate_reps'),
      readFlag(payload.userId, 'show_signature'),
    ]);
    res.json({ user: { ...user, show_changes, calibrate_reps, show_signature, is_admin: isAdminAthlete(user.strava_athlete_id) } });
  } catch {
    res.status(401).json({ user: null });
  }
});

// ── POST /auth/logout ─────────────────────────────────────────────────────────
router.post('/logout', (_req, res) => {
  res.clearCookie('pahina_session', cookieOptions(0));
  res.json({ ok: true });
});

// ── POST /auth/disconnect ─────────────────────────────────────────────────────
// Revoke our access on Strava, delete the user and their history, end the session.
router.post('/disconnect', requireUser, async (req, res) => {
  try {
    const { revoked } = await disconnectUser(req.user);
    res.clearCookie('pahina_session', cookieOptions(0));
    res.json({ ok: true, revoked });
  } catch (err) {
    console.error('Disconnect failed:', err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: 'Could not delete your data. Try again.' });
  }
});

// ── PATCH /auth/preferences ───────────────────────────────────────────────────
router.patch('/preferences', async (req, res) => {
  const token = req.cookies?.pahina_session;
  if (!token) return res.status(401).json({ error: 'Not authenticated' });

  try {
    const payload = jwt.verify(token, JWT_SECRET) as SessionPayload;
    const updates: Record<string, boolean> = {};
    for (const key of ['auto_describe', 'auto_title', 'show_changes', 'calibrate_reps', 'show_signature']) {
      if (key in req.body) {
        if (typeof req.body[key] !== 'boolean') return res.status(400).json({ error: `${key} must be a boolean` });
        updates[key] = req.body[key];
      }
    }
    if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });

    const { data: user, error } = await supabase
      .from('users')
      .update(updates)
      .eq('id', payload.userId)
      .select('id, auto_describe, auto_title, show_changes, calibrate_reps, show_signature')
      .single();

    if (error) {
      console.error('Saving preferences failed:', error.message);
      return res.status(500).json({ error: error.message });
    }

    res.json({ user });
  } catch {
    res.status(401).json({ error: 'Invalid session' });
  }
});

export default router;
