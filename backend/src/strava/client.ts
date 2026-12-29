/**
 * Thin Strava API helpers: per-user token refresh and authenticated fetch.
 */
import supabase from '../db/client.ts';
import { decryptSecret, encryptSecret } from '../lib/crypto.ts';
import type { Streams, StravaActivity, TokenUser } from '../types.ts';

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

/** Activity ids end up in a request path, so only plain digits are allowed ("../" can't sneak in). */
function activityPath(id: number | string): string {
  const s = String(id);
  if (!/^\d{1,20}$/.test(s)) throw new StravaError('Invalid activity id', 400);
  return `/activities/${s}`;
}

export async function stravaFetch<T = unknown>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  // Never let a path change where the request goes: it must stay on the Strava API origin.
  const url = new URL(`${API}${path}`);
  if (url.origin !== new URL(API).origin || !url.pathname.startsWith('/api/v3/')) {
    throw new StravaError('Refusing request outside the Strava API', 400);
  }
  const res = await fetch(url, {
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

export const getActivity = async (token: string, id: number | string) =>
  stravaFetch<StravaActivity>(token, activityPath(id));

export const listActivities = (
  token: string,
  { after, perPage = 30, page = 1 }: { after?: number; perPage?: number; page?: number } = {}
) =>
  stravaFetch<StravaActivity[]>(
    token,
    `/athlete/activities?per_page=${perPage}&page=${page}${after ? `&after=${after}` : ''}`
  );

const PAGE_SIZE = 100;
const MAX_PAGES = 5; // 500 activities: plenty for a month, and bounded for Strava's rate limits

/**
 * Every activity since `after`, newest first.
 *
 * Strava returns results oldest-first when `after` is set, one page at a time, so a single
 * request shows the oldest runs and silently drops the newest once there are more than a page.
 * Walk the pages, then sort.
 */
export async function listActivitiesSince(token: string, after: number): Promise<StravaActivity[]> {
  const all: StravaActivity[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const batch = await listActivities(token, { after, perPage: PAGE_SIZE, page });
    all.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return all.sort((a, b) => Date.parse(b.start_date ?? '') - Date.parse(a.start_date ?? ''));
}

/** Time and cumulative-distance streams, one sample per second (null if the activity has none, e.g. manual entries). */
export async function getActivityStreams(token: string, id: number | string): Promise<Streams | null> {
  const data = await stravaFetch<{ time?: { data: number[] }; distance?: { data: number[] } }>(
    token,
    `${activityPath(id)}/streams?keys=time,distance&key_by_type=true`
  );
  return data.time && data.distance ? { time: data.time.data, distance: data.distance.data } : null;
}

/** PUT any of { description, name } to an activity. */
export const updateActivity = async (token: string, id: number | string, fields: { description?: string; name?: string }) =>
  stravaFetch(token, activityPath(id), { method: 'PUT', body: JSON.stringify(fields) });
