-- One row per failed attempt to process an activity (webhook, sync or apply), for the admin page.
-- Deliberately no error text: just who (our internal user id), which activity, and where it failed.
CREATE TABLE IF NOT EXISTS workout_errors (
  id                 SERIAL PRIMARY KEY,
  user_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  strava_activity_id BIGINT,
  source             TEXT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workout_errors_created ON workout_errors (created_at DESC);
