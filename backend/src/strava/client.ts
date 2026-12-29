/**
 * Thin Strava API helpers: per-user token refresh and authenticated fetch.
 */
import supabase from '../db/client.ts';
import { decryptSecret, encryptSecret } from '../lib/crypto.ts';
import type { StravaActivity, TokenUser } from '../types.ts';

const API = 'https://www.strava.com/api/v3';

export class StravaError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Return a valid access token for the user, refreshing + persisting if needed. */
export async function getUserAccessToken(user: TokenUser): Promise<string> {
  const nowSecs = Math.floor(Date.now() / 1000);
  if (user.token_expires_at > nowSecs + 60) return decryptSecret(user.access_token);

  const res = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: process.env.STRAVA_CLIENT_ID,
      client_secret: process.env.STRAVA_CLIENT_SECRET,
      refresh_token: decryptSecret(user.refresh_token),
      grant_type: 'refresh_token',
    }),
  });
  const data = (await res.json()) as {
    access_token?: string;
    refresh_token: string;
    expires_at: number;
  };
  if (!data.access_token) throw new StravaError('Token refresh failed', res.status);

  await supabase
    .from('users')
    .update({
      access_token: encryptSecret(data.access_token),
      refresh_token: encryptSecret(data.refresh_token),
      token_expires_at: data.expires_at,
    })
    .eq('id', user.id);

  return data.access_token;
}

export async function stravaFetch<T = unknown>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  if (!res.ok) throw new StravaError(`Strava ${init.method ?? 'GET'} ${path} → ${res.status}`, res.status);
  return res.json() as Promise<T>;
}

export const getActivity = (token: string, id: number | string) =>
  stravaFetch<StravaActivity>(token, `/activities/${id}`);

export const listActivities = (token: string, { after, perPage = 30 }: { after?: number; perPage?: number } = {}) =>
  stravaFetch<StravaActivity[]>(token, `/athlete/activities?per_page=${perPage}${after ? `&after=${after}` : ''}`);

/** PUT any of { description, name } to an activity. */
export const updateActivity = (token: string, id: number | string, fields: { description?: string; name?: string }) =>
  stravaFetch(token, `/activities/${id}`, { method: 'PUT', body: JSON.stringify(fields) });
