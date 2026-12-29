/** The signed-in user, as returned by GET /auth/me. */
export interface User {
  name: string;
  firstname?: string;
  profile_photo?: string | null;
  city?: string | null;
  state?: string | null;
  auto_describe?: boolean;
  auto_title?: boolean;
  show_changes?: boolean;
  calibrate_reps?: boolean;
  show_signature?: boolean;
  is_admin?: boolean;
}

export type PrefKey = 'auto_describe' | 'auto_title' | 'show_changes' | 'calibrate_reps' | 'show_signature';

/** A saved workout row from GET /api/workouts. */
export interface Workout {
  strava_activity_id: number | string;
  name: string;
  started_at?: string | null;
  title_written?: string | null;
  lap_count: number;
  splits_text: string;
}

/** A recent Strava activity from GET /api/workouts/candidates. */
export interface Candidate {
  id: number | string;
  name: string;
  start_date: string;
  distance: number;
}

/** Response of GET /api/workouts/:id/preview. */
export interface PreviewData {
  status: string;
  text?: string;
  title?: string;
  titleApplies?: boolean;
  currentTitle?: string;
}

/** What the preview panel shows: a preview, or an error, for one activity. */
export interface PreviewResult extends Partial<PreviewData> {
  id?: number | string;
  error?: string;
}

/** GET /api/admin/stats: counts and dates only. */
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
  athletes: { id: number; joined: string; lastLogin: string | null; lastWorkout: string | null; workouts: number; errors7: number }[];
}
