-- One-time migration for an existing on-your-left (crowd tracker) database.
-- Run schema.sql first, then this. DESTRUCTIVE: drops the old crowd-tracking tables.

ALTER TABLE users ADD COLUMN IF NOT EXISTS auto_describe BOOLEAN NOT NULL DEFAULT true;

DROP TABLE IF EXISTS strava_runs;
DROP TABLE IF EXISTS crowd_reports;
DROP TABLE IF EXISTS typical_crowds;
DROP TABLE IF EXISTS routes;
