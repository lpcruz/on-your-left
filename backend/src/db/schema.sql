-- on-your-left database schema (workout splits)
-- Run in the Supabase SQL editor. Safe to re-run.

CREATE TABLE IF NOT EXISTS users (
  id                SERIAL PRIMARY KEY,
  strava_athlete_id BIGINT UNIQUE NOT NULL,
  name              TEXT NOT NULL,
  firstname         TEXT,
  lastname          TEXT,
  profile_photo     TEXT,
  city              TEXT,
  state             TEXT,
  country           TEXT,
  access_token      TEXT NOT NULL,
  refresh_token     TEXT NOT NULL,
  token_expires_at  BIGINT NOT NULL,  -- Unix timestamp
  scope             TEXT,
  -- When true, new/updated workout runs get splits written to Strava automatically.
  auto_describe     BOOLEAN NOT NULL DEFAULT true,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Log of activities we've written splits to (powers the dashboard history).
CREATE TABLE IF NOT EXISTS workout_updates (
  id                 SERIAL PRIMARY KEY,
  user_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  strava_activity_id BIGINT UNIQUE NOT NULL,
  name               TEXT,
  started_at         TIMESTAMPTZ,
  lap_count          INTEGER,
  splits_text        TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workout_updates_user_started
  ON workout_updates (user_id, started_at DESC);
