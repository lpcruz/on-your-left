/**
 * Who may open an account: a seat cap (SEAT_CAP, default 10, matching Strava's limit for new apps)
 * and an optional invite code (INVITE_CODE). With no INVITE_CODE the site is open until the seats
 * are full. Existing athletes can always sign back in.
 */
import jwt from 'jsonwebtoken';
import { timingSafeEqual } from 'crypto';
import supabase from '../db/client.ts';

const JWT_SECRET = process.env.JWT_SECRET ?? 'dev-jwt-secret-change-in-prod';

export const PASS_COOKIE = 'pahina_pass';
export const PASS_MAX_AGE = 365 * 24 * 60 * 60 * 1000;

export function seatCap(): number {
  const n = Number.parseInt(process.env.SEAT_CAP ?? '', 10);
  return n > 0 ? n : 10;
}

export const inviteCode = (): string | null => process.env.INVITE_CODE?.trim() || null;

/** Constant-time check of an invite code from a link against the configured one (ignoring letter case). */
export function inviteMatches(provided: unknown): boolean {
  const code = inviteCode()?.toLowerCase();
  if (!code || typeof provided !== 'string') return false;
  const given = provided.toLowerCase();
  if (given.length !== code.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(code));
}

/** A signed, long-lived "this browser was invited / has signed in before" marker (not the code itself). */
export const signPass = () => jwt.sign({ pass: true }, JWT_SECRET, { expiresIn: '365d' });

export function hasPass(token: unknown): boolean {
  if (typeof token !== 'string') return false;
  try {
    return (jwt.verify(token, JWT_SECRET) as { pass?: boolean }).pass === true;
  } catch {
    return false;
  }
}

/** True when every seat is taken. If we can't tell, say no, so a database hiccup never locks people out. */
export async function seatsFull(): Promise<boolean> {
  const { count, error } = await supabase.from('users').select('id', { count: 'exact', head: true });
  if (error || count === null) {
    console.warn('Could not count seats (treating as open):', error?.message);
    return false;
  }
  return count >= seatCap();
}
