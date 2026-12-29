import type { NextFunction, Request, Response } from 'express';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence in depth for cookie-authenticated routes. Sessions are already SameSite=Lax and
 * the API only accepts JSON, but browsers also attach an Origin header to every cross-site
 * state-changing request — so reject any POST/PATCH/etc. whose Origin isn't one of ours.
 * Requests with no Origin (curl, Strava's webhook) aren't browser-driven and pass through.
 */
export default function sameOrigin(allowedOrigins: string[]) {
  const allowed = new Set(allowedOrigins.map((o) => new URL(o).origin));
  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.get('origin');
    if (SAFE_METHODS.has(req.method) || origin === undefined || allowed.has(origin)) return next();
    res.status(403).json({ error: 'Cross-origin request blocked' });
  };
}
