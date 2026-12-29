/**
 * Numbers for the admin page, computed from rows we already store. Pure (no I/O, takes `now`) so
 * it's easy to test. Counts and dates only: never splits, titles, activity names or athlete names.
 */
export interface UserRec {
  id: number;
  created_at: string;
  last_login_at: string | null;
  auto_describe: boolean;
  auto_title: boolean;
  show_changes: boolean;
  calibrate_reps: boolean;
  show_signature: boolean;
}
export interface UpdateRec { user_id: number; created_at: string; updated_at: string }
export interface ErrorRec { user_id: number; source: string; created_at: string }

export interface DayCount { date: string; count: number }
export interface Trend { total: number; last7: number; prev7: number; series: DayCount[] }

export interface AdminStats {
  generatedAt: string;
  seats: { used: number; cap: number };
  signups: Trend;
  workouts: Trend;
  errors: Trend & { rate7: number | null; bySource: Record<string, number> };
  active: { last7: number; prev7: number };
  features: { key: string; label: string; count: number }[];
  athletes: {
    id: number;
    joined: string;
    lastLogin: string | null;
    lastWorkout: string | null;
    workouts: number;
    errors7: number;
  }[];
}

const DAY = 86_400_000;
const FEATURES: [keyof UserRec, string][] = [
  ['auto_describe', 'Splits in description'],
  ['auto_title', 'Workout titles'],
  ['show_changes', 'Change from previous rep'],
  ['calibrate_reps', 'Fix late-lapped reps'],
  ['show_signature', 'Signature line'],
];

const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function trend(times: number[], now: number, days: number): Trend {
  const counts = new Map<string, number>();
  let last7 = 0, prev7 = 0;
  for (const t of times) {
    counts.set(dayKey(t), (counts.get(dayKey(t)) ?? 0) + 1);
    if (t > now - 7 * DAY && t <= now) last7++;
    else if (t > now - 14 * DAY && t <= now - 7 * DAY) prev7++;
  }
  const series: DayCount[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = dayKey(now - i * DAY);
    series.push({ date, count: counts.get(date) ?? 0 });
  }
  return { total: times.length, last7, prev7, series };
}

export function buildStats(
  users: UserRec[],
  updates: UpdateRec[],
  errors: ErrorRec[],
  now: Date,
  { days = 30, cap = 10 }: { days?: number; cap?: number } = {}
): AdminStats {
  const n = now.getTime();
  const ms = (s: string) => Date.parse(s);

  const workouts = trend(updates.map((u) => ms(u.created_at)), n, days);
  const errs = trend(errors.map((e) => ms(e.created_at)), n, days);
  const bySource: Record<string, number> = {};
  for (const e of errors) if (ms(e.created_at) > n - 7 * DAY) bySource[e.source] = (bySource[e.source] ?? 0) + 1;

  const activeIn = (from: number, to: number) =>
    new Set(updates.filter((u) => ms(u.updated_at) > from && ms(u.updated_at) <= to).map((u) => u.user_id)).size;

  const attempts7 = workouts.last7 + errs.last7;

  return {
    generatedAt: now.toISOString(),
    seats: { used: users.length, cap },
    signups: trend(users.map((u) => ms(u.created_at)), n, days),
    workouts,
    errors: { ...errs, rate7: attempts7 ? errs.last7 / attempts7 : null, bySource },
    active: { last7: activeIn(n - 7 * DAY, n), prev7: activeIn(n - 14 * DAY, n - 7 * DAY) },
    features: FEATURES.map(([key, label]) => ({ key, label, count: users.filter((u) => u[key] === true).length })),
    athletes: [...users]
      .sort((a, b) => ms(a.created_at) - ms(b.created_at))
      .map((u) => {
        const mine = updates.filter((x) => x.user_id === u.id);
        const last = mine.reduce<number | null>((m, x) => (m === null || ms(x.updated_at) > m ? ms(x.updated_at) : m), null);
        return {
          id: u.id,
          joined: u.created_at,
          lastLogin: u.last_login_at,
          lastWorkout: last === null ? null : new Date(last).toISOString(),
          workouts: mine.length,
          errors7: errors.filter((e) => e.user_id === u.id && ms(e.created_at) > n - 7 * DAY).length,
        };
      }),
  };
}
