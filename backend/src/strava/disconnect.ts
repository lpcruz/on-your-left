/**
 * Fully disconnect a user: revoke our access on Strava, then delete their row
 * (workout_updates cascade). Deletion happens even if the revoke fails — an
 * expired or already-revoked token must not stop someone removing their data.
 */
import supabase from '../db/client.ts';
import { getUserAccessToken } from './client.ts';
import type { TokenUser } from '../types.ts';

/** Revoke our access to an athlete on Strava (also frees their seat). Returns whether Strava accepted it. */
export async function deauthorize(accessToken: string): Promise<boolean> {
  const res = await fetch('https://www.strava.com/oauth/deauthorize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ access_token: accessToken }),
  });
  if (!res.ok) console.warn(`Strava deauthorize → ${res.status}`);
  return res.ok;
}

export async function disconnectUser(user: TokenUser): Promise<{ revoked: boolean }> {
  let revoked = false;
  try {
    const token = await getUserAccessToken(user);
    revoked = await deauthorize(token);
  } catch (err) {
    console.warn('Strava deauthorize failed (deleting data anyway):', err instanceof Error ? err.message : err);
  }

  const { error } = await supabase.from('users').delete().eq('id', user.id);
  if (error) throw new Error(error.message);
  return { revoked };
}
