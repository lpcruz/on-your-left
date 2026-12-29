/**
 * Inspect one activity's laps the way the app sees them — handy for tuning the splits rules.
 * Prints, per lap: distance, time, raw pace, climb, grade, our grade-adjusted pace, and how the
 * lap was classified; then the exact description line and title we would write. Writes nothing.
 *
 *   npm run strava:laps -- <activity_id> [strava_athlete_id]
 *
 * Uses your local .env (Supabase + TOKEN_ENCRYPTION_KEY) to read the stored Strava token. With
 * more than one user in the database, pass the athlete id.
 */
import 'dotenv/config';
import supabase from '../db/client.ts';
import { buildSplitsBlock, classifyLaps, formatDuration, gradeAdjustedSeconds, formatPace, matchStandardDistance, METERS_PER_MILE } from '../lib/splits.ts';
import { buildWorkoutTitle } from '../lib/title.ts';
import { calibrateRep } from '../lib/calibrate.ts';
import { getActivity, getActivityStreams, getUserAccessToken } from './client.ts';
import type { UserRow } from '../types.ts';

const [activityId, athleteId] = process.argv.slice(2);
if (!activityId) {
  console.error('Usage: strava:laps -- <activity_id> [strava_athlete_id]');
  process.exit(1);
}

const query = supabase.from('users').select('id, strava_athlete_id, access_token, refresh_token, token_expires_at, auto_describe, auto_title');
const { data: users, error } = await (athleteId ? query.eq('strava_athlete_id', Number(athleteId)) : query);
if (error) { console.error('❌', error.message); process.exit(1); }
if (!users || users.length !== 1) {
  console.error(users?.length ? '❌ Several users — pass the strava athlete id as the second argument' : '❌ No matching user');
  process.exit(1);
}

const token = await getUserAccessToken(users[0] as UserRow);
const activity = await getActivity(token, activityId);
const rawLaps = activity.laps ?? [];
const laps = classifyLaps(rawLaps);

console.log(`\n${activity.name ?? '(untitled)'} — ${activity.sport_type ?? activity.type}, ${rawLaps.length} laps\n`);
console.log('lap  dist(mi)  time     pace     climb  grade   GAP      role      std');
laps.forEach((l, i) => {
  const adj = gradeAdjustedSeconds(l.paceSeconds, l.grade);
  const climb = rawLaps.filter((r) => (r.distance ?? 0) > 0 && (r.elapsed_time ?? 0) > 0)[i]?.total_elevation_gain ?? 0;
  console.log([
    String(i).padStart(3),
    (l.meters / METERS_PER_MILE).toFixed(2).padStart(8),
    formatDuration(l.seconds).padStart(7),
    ((formatPace(l.paceSeconds, l.meters) ?? '-') + '/mi').padStart(9),
    `${climb.toFixed(1)}m`.padStart(7),
    `${(l.grade * 100).toFixed(1)}%`.padStart(6),
    (adj === null ? '-' : `${formatPace(adj, l.meters)}/mi`).padStart(9),
    l.role.padEnd(9),
    l.std?.label ?? '-',
  ].join('  '));
});

// Reps that are close to a standard distance but visibly off (a lap hit late or early): ask the
// second-by-second streams what the time for exactly that distance was.
const sloppy = rawLaps
  .map((lap, index) => ({ lap, index }))
  .filter(({ lap }) => {
    const std = matchStandardDistance(lap.distance ?? 0);
    return std && lap.start_index !== undefined && Math.abs((lap.distance ?? 0) - std.m) / std.m >= 0.015;
  });
if (sloppy.length) {
  const streams = await getActivityStreams(token, activityId);
  console.log('\nCalibration against the distance stream (reps within 15% of a standard distance but >1.5% off):');
  for (const { lap, index } of sloppy) {
    const std = matchStandardDistance(lap.distance ?? 0)!;
    const c = streams ? calibrateRep(streams, lap.start_index!, lap.end_index!, std.m) : null;
    const raw = `${formatDuration(lap.elapsed_time ?? 0)} over ${Math.round(lap.distance ?? 0)}m`;
    console.log(c
      ? `  raw lap ${index}: ${raw}  →  ${std.label} in ${c.seconds.toFixed(1)}s ` +
        `(from start ${c.startAnchored.toFixed(1)}s / from end ${c.endAnchored.toFixed(1)}s, effort ${Math.round(c.effortMeters)}m, ${c.confidence} confidence)`
      : `  raw lap ${index}: ${raw}  →  ${std.label}: can't calibrate (${streams ? 'effort edges unclear or shorter than the rep' : 'no streams on this activity'})`);
  }
}

console.log(`\nDescription line: ${buildSplitsBlock(rawLaps) ?? '(none — not a workout?)'}`);
console.log(`Title:            ${buildWorkoutTitle(rawLaps) ?? '(none)'}\n`);
