/**
 * Turn Strava laps into a one-line, coach-readable splits summary.
 *
 * Pure functions only — no I/O — so the formatting rules are easy to test.
 *
 *   Track workout:  36, 35, 1:53, 1:51, 1:14, 1:14, 1:15
 *   Mile repeats:    7:30, 7:15, 7:00, 6:50
 *   Pace workout:    20:00 @ 6:35/mi
 *                    30 @ 5:20/mi, 29 @ 5:18/mi, 31 @ 5:24/mi
 *
 * - The time of each work lap, in order, comma-separated. Under a minute it's
 *   bare seconds ("36"); otherwise m:ss (or h:mm:ss).
 * - Track workouts (most work laps are a standard rep distance: 200m, 400m,
 *   mile…) show times only; the distance is the point of the workout and the
 *   title ("8x400") says it.
 * - Pace workouts (tempo for time, hill sprints, fartlek — mostly non-standard
 *   distances) add "@ average mile pace" to every lap, since pace is what matters.
 *   The call is made per workout, not per lap, so a fartlek lap that happens
 *   to land near 400m keeps its pace and one stray GPS lap in a track session
 *   doesn't grow one.
 * - Warm-up, cool-down and recovery laps are left out. Many athletes record
 *   those as separate activities, and the coach only needs the work.
 *
 * Note: Strava's API only exposes whole seconds for lap times.
 */

import type { Lap, StdDistance, StravaActivity, StravaLap } from '../types.ts';

export const METERS_PER_MILE = 1609.344;


// Multi-line block written by earlier versions; still recognised so it gets replaced.
const LEGACY_START = '⏱ WORKOUT SPLITS';
const LEGACY_END = '— auto-posted by On Your Left';

// Strava's description limit isn't documented; stay comfortably under 2000.
const MAX_BLOCK_CHARS = 1800;

const STANDARD_DISTANCES: StdDistance[] = [
  { m: 100, label: '100m' },
  { m: 150, label: '150m' },
  { m: 200, label: '200m' },
  { m: 300, label: '300m' },
  { m: 400, label: '400m' },
  { m: 500, label: '500m' },
  { m: 600, label: '600m' },
  { m: 800, label: '800m' },
  { m: 1000, label: '1000m' },
  { m: 1200, label: '1200m' },
  { m: 1500, label: '1500m' },
  { m: 1600, label: '1600m' },
  { m: METERS_PER_MILE, label: '1 mi' },
  { m: 2000, label: '2000m' },
  { m: 3000, label: '3000m' },
  { m: 2 * METERS_PER_MILE, label: '2 mi' },
  { m: 5000, label: '5k' },
];

// ── Formatting helpers ──────────────────────────────────────────────────────

export function formatDuration(totalSeconds: number): string {
  const s = Math.round(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** Seconds → "m:ss" pace per mile, or null when there's no distance. */
/** A lap time as written in the splits line: bare seconds under a minute ("36"), else m:ss. */
export function formatSplit(totalSeconds: number): string {
  const s = Math.round(totalSeconds);
  return s < 60 ? String(s) : formatDuration(s);
}

export function formatPace(seconds: number, meters: number): string | null {
  if (!meters || meters <= 0 || !seconds) return null;
  return formatDuration(seconds / (meters / METERS_PER_MILE));
}

export function formatMiles(meters: number): string {
  return `${(meters / METERS_PER_MILE).toFixed(2)} mi`;
}

// ── Classification ──────────────────────────────────────────────────────────

/** Nearest standard rep distance if the lap is within GPS-noise tolerance. */
export function matchStandardDistance(meters: number): StdDistance | null {
  let best: StdDistance | null = null;
  let bestErr = Infinity;
  for (const d of STANDARD_DISTANCES) {
    const err = Math.abs(meters - d.m);
    const tol = Math.max(d.m * 0.03, 8);
    if (err <= tol && err / d.m < bestErr) {
      best = d;
      bestErr = err / d.m;
    }
  }
  return best;
}

/** Standard rep distance for a lap, unless it looks like a timed tempo that merely lands near a long distance. */
function standardFor(meters: number, seconds: number): StdDistance | null {
  const std = matchStandardDistance(meters);
  return std && std.m >= 3000 && isTimeBasedLap(seconds) ? null : std;
}

function isTimeBasedLap(seconds: number): boolean {
  return seconds >= 480 && seconds % 60 === 0;
}

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Equal-distance laps (last may be a remainder) with no big jump between neighbours. */
function isSmoothProgression(laps: Lap[]): boolean {
  const body = laps.filter((l, i) => i < laps.length - 1 || l.meters >= 0.1 * METERS_PER_MILE);
  if (body.length < 3) return false;
  const dists = body.slice(0, -1).map((l) => l.meters);
  const typical = median(dists);
  if (dists.some((d) => Math.abs(d - typical) > typical * 0.05)) return false;
  return body.every((l, i) => i === 0 || Math.max(l.paceSecs, body[i - 1]!.paceSecs) / Math.min(l.paceSecs, body[i - 1]!.paceSecs) <= 1.12);
}

/**
 * Normalise raw Strava laps and tag each as work / warmup / rest / cooldown.
 * Laps >20% slower than the typical "work" pace are treated as non-work:
 * a leading run is warm-up, a trailing run is cool-down, the rest are recoveries.
 */
export function classifyLaps(rawLaps: StravaLap[]): Lap[] {
  const laps: Lap[] = rawLaps
    .filter((l) => (l.distance ?? 0) > 0 && (l.elapsed_time ?? 0) > 0)
    .map((l): Lap => {
      const seconds = l.elapsed_time!;
      const distance = l.distance!;
      const paceSecs = (l.moving_time || seconds) / (distance / METERS_PER_MILE);
      return {
        seconds,
        meters: distance,
        paceSecs,
        paceSeconds: l.moving_time || seconds,
        // A whole-minute lap of 8+ min near a long distance (3k+) is a timed tempo
        // ("20 min tempo"), not a distance rep.
        std: standardFor(distance, seconds),
        role: 'work',
      };
    });

  if (laps.length < 3) return laps;

  // Progression runs (cutdowns etc.): same-distance laps whose pace changes smoothly.
  // Early slow laps are part of the workout, not a warm-up — keep everything.
  if (isSmoothProgression(laps)) {
    const last = laps[laps.length - 1]!;
    if (last.meters < 0.1 * METERS_PER_MILE) laps.pop(); // GPS remainder after the last autolap
    return laps;
  }

  const fastestCount = Math.max(1, Math.floor(laps.length / 3));
  const workPace = median(
    [...laps].sort((a, b) => a.paceSecs - b.paceSecs).slice(0, fastestCount).map((l) => l.paceSecs)
  );
  const isSlow = (l: Lap) => l.paceSecs > workPace * 1.2;

  if (laps.every(isSlow)) return laps; // can't tell what's work

  let first = 0;
  while (first < laps.length && isSlow(laps[first]!)) first++;
  let last = laps.length - 1;
  while (last >= 0 && isSlow(laps[last]!)) last--;

  laps.forEach((l, i) => {
    if (!isSlow(l)) return;
    l.role = i < first ? 'warmup' : i > last ? 'cooldown' : 'rest';
  });
  return laps;
}

// ── Rendering ───────────────────────────────────────────────────────────────

/** Track workout = most work laps are standard rep distances; otherwise it's pace-based. */
export function isTrackWorkout(work: Lap[]): boolean {
  return work.filter((l) => l.std !== null).length > work.length / 2;
}

/**
 * One line: the time of every work lap, in order. Recovery/warm-up/cool-down laps are skipped.
 * Returns null if there are no work laps.
 */
export function buildSplitsBlock(rawLaps: StravaLap[] | null | undefined): string | null {
  const work = classifyLaps(rawLaps ?? []).filter((l) => l.role === 'work');
  if (work.length === 0) return null;

  const withPace = !isTrackWorkout(work);
  let text = work
    .map((l) => (withPace ? `${formatSplit(l.seconds)} @ ${formatPace(l.paceSeconds, l.meters)}/mi` : formatSplit(l.seconds)))
    .join(', ');

  if (text.length > MAX_BLOCK_CHARS) {
    text = text.slice(0, MAX_BLOCK_CHARS);
    text = text.slice(0, text.lastIndexOf(', ')) + ' …';
  }
  return text;
}

// ── Description merging ─────────────────────────────────────────────────────

const LEGACY_RE = new RegExp(
  `${LEGACY_START}[\\s\\S]*?${LEGACY_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`
);
// We write no label, so we recognise our own line by its shape: nothing but times (m:ss, or bare
// seconds like "36"), optional "@ pace/mi", commas — optionally cut off with " …". Lines from
// earlier versions, which also had rep labels (400m, 2 mi, 5k) and " | ", still match so they get replaced.
const TIME = String.raw`\d+(?::\d\d){1,2}`;
const ITEM = String.raw`(?:(?:\d+m|\d+ mi|\d+k) )?(?:${TIME}|\d{1,2})(?: @ ${TIME}/mi)?`;
const LINE_RE = new RegExp(String.raw`^${ITEM}(?:(?:, | \| )${ITEM})*(?: …)?$`, 'm');

/** Replace our previous splits (old block or numbers-only line) in a description, or append. */
export function mergeIntoDescription(existing: string | null | undefined, block: string): string {
  const current = existing ?? '';
  if (LEGACY_RE.test(current)) return current.replace(LEGACY_RE, () => block);
  if (LINE_RE.test(current)) return current.replace(LINE_RE, () => block);
  return current.trim() ? `${current.trimEnd()}\n\n${block}` : block;
}

// ── Activity detection ──────────────────────────────────────────────────────

const RUN_TYPES = ['Run', 'TrailRun'];

/** Strava workout_type 3 = "Workout" on runs; also accept "workout" in the title. */
export function isWorkoutRun(activity: Pick<StravaActivity, 'sport_type' | 'type' | 'workout_type' | 'name'>): boolean {
  const type = activity.sport_type ?? activity.type;
  if (!RUN_TYPES.includes(type ?? '')) return false;
  return activity.workout_type === 3 || /\bworkout\b/i.test(activity.name ?? '');
}
