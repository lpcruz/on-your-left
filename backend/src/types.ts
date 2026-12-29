/** Shared shapes for Strava payloads and our own database rows. */

export interface StravaLap {
  distance?: number;
  elapsed_time?: number;
  moving_time?: number;
  /** Metres climbed during the lap (gain only; Strava doesn't give net change per lap). */
  total_elevation_gain?: number;
  /** Indices into the activity's time/distance streams where the lap starts and ends. */
  start_index?: number;
  end_index?: number;
}

/** Second-by-second activity streams (cumulative distance in metres, elapsed time in seconds). */
export interface Streams {
  time: number[];
  distance: number[];
}

/** The subset of Strava's DetailedActivity / SummaryActivity that we read. */
export interface StravaActivity {
  id: number;
  name?: string;
  description?: string | null;
  start_date?: string;
  distance?: number;
  type?: string;
  sport_type?: string;
  workout_type?: number | null;
  laps?: StravaLap[];
}

/** A `users` row, as far as each query selects it. */
export interface UserRow {
  id: number | string;
  strava_athlete_id: number;
  access_token: string;
  refresh_token: string;
  token_expires_at: number;
  auto_describe: boolean;
  auto_title: boolean;
}

/** What processActivity / token helpers need from a user. */
export type TokenUser = Pick<UserRow, 'id' | 'access_token' | 'refresh_token' | 'token_expires_at'> &
  Partial<Pick<UserRow, 'auto_title'>>;

export interface StdDistance {
  m: number;
  label: string;
}

export type LapRole = 'work' | 'warmup' | 'rest' | 'cooldown';

/** A Strava lap after normalisation and classification. */
export interface Lap {
  seconds: number;
  meters: number;
  paceSecs: number;
  paceSeconds: number;
  /** Climb (m) divided by distance (m): a fraction, 0.06 = 6% uphill. 0 when unknown. */
  grade: number;
  std: StdDistance | null;
  role: LapRole;
}

export interface ProcessResult {
  status: 'updated' | 'unchanged' | 'preview' | 'skipped-not-workout' | 'skipped-no-laps';
  text?: string;
  title?: string | null;
  currentTitle?: string;
  titleApplies?: boolean;
}

declare global {
  namespace Express {
    interface Request {
      /** Set by requireUser; only present on routes behind it. */
      user: UserRow;
    }
  }
}
