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
 * - The time of each work lap, in order, comma-separated. Under 90 seconds it's
 *   bare seconds ("36", "67", "84"); from 1:30 it's m:ss (or h:mm:ss).
 * - Track reps (a standard rep distance: 200m, 400m, mile…) show times only;
 *   the distance is the point and the title ("8x400") says it.
 * - Pace work (tempo for time, hill sprints, fartlek — non-standard distances)
 *   adds "@ average mile pace", since pace is what matters.
 * - Optionally (a profile setting) each rep after the first shows its change from the previous
 *   comparable rep: "36, 37 (↑1s), 35 (↓2s)" — ↑ means the time went up (slower).
 * - Decided lap by lap, so a single activity can mix both ("6x400, 20:00 tempo,
 *   hill sprints"); see paceFlags for how stray laps are smoothed.
 * - Warm-up, cool-down and recovery laps are left out. Many athletes record
 *   those as separate activities, and the coach only needs the work.
 *
 * Note: Strava's API only exposes whole seconds for lap times.
 */

import { SIGNATURE_GAP, stripSignature } from './signature.ts';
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
/** A lap time as written in the splits line: bare seconds under 90 ("36", "84"), else m:ss. */
const BARE_SECONDS_BELOW = 90;
export function formatSplit(totalSeconds: number): string {
  const s = Math.round(totalSeconds);
  return s < BARE_SECONDS_BELOW ? String(s) : formatDuration(s);
}

// ── Grade-adjusted pace (GAP) ───────────────────────────────────────────────

/** Minetti et al. (2002): energy cost of running (J/kg/m) at a given grade (fraction, e.g. 0.06). */
function runningCost(grade: number): number {
  const g = Math.max(-0.45, Math.min(0.45, grade));
  return 155.4 * g ** 5 - 30.4 * g ** 4 - 43.3 * g ** 3 + 46.3 * g ** 2 + 19.5 * g + 3.6;
}

/** Below this, a lap's climb is rolling-terrain noise, not a hill — leave its pace alone. */
export const GAP_MIN_GRADE = 0.03;
const GAP_MAX_GRADE = 0.25;

/**
 * The flat-ground pace that would cost the same effort: a 5:36/mi climb at ~6% is a ~4:05 effort.
 * Only climbs are adjusted: Strava reports a lap's elevation *gain*, so a downhill lap looks flat.
 * Returns null when the lap isn't steep enough to bother.
 */
export function gradeAdjustedSeconds(seconds: number, grade: number): number | null {
  if (grade < GAP_MIN_GRADE) return null;
  return seconds * (runningCost(0) / runningCost(Math.min(grade, GAP_MAX_GRADE)));
}

/** "4:05/mi GAP" for a steep climb, "5:36/mi" otherwise. */
export function paceLabel(l: Pick<Lap, 'paceSeconds' | 'meters' | 'grade'>): string {
  const adjusted = gradeAdjustedSeconds(l.paceSeconds, l.grade);
  return adjusted === null
    ? `${formatPace(l.paceSeconds, l.meters)}/mi`
    : `${formatPace(adjusted, l.meters)}/mi GAP`;
}

export function formatPace(seconds: number, meters: number): string | null {
  if (!meters || meters <= 0 || !seconds) return null;
  return formatDuration(seconds / (meters / METERS_PER_MILE));
}

export function formatMiles(meters: number): string {
  return `${(meters / METERS_PER_MILE).toFixed(2)} mi`;
}

// ── Classification ──────────────────────────────────────────────────────────

/** How far (as a fraction) a lap may be from a standard distance and still count as that rep. */
const STD_TOLERANCE = 0.05; // watch GPS on a track routinely reads 300m as 310m

/** Nearest standard rep distance if the lap is within GPS-noise tolerance. */
export function matchStandardDistance(meters: number): StdDistance | null {
  let best: StdDistance | null = null;
  let bestErr = Infinity;
  for (const d of STANDARD_DISTANCES) {
    const err = Math.abs(meters - d.m);
    const tol = Math.max(d.m * STD_TOLERANCE, 8);
    if (err <= tol && err / d.m < bestErr) {
      best = d;
      bestErr = err / d.m;
    }
  }
  return best;
}

/** Nearest standard distance within `tolerance` (a fraction), for laps too far off to match outright. */
export function nearestStandardDistance(meters: number, tolerance: number): StdDistance | null {
  let best: StdDistance | null = null;
  let bestErr = Infinity;
  for (const d of STANDARD_DISTANCES) {
    const err = Math.abs(meters - d.m) / d.m;
    if (err <= tolerance && err < bestErr) {
      best = d;
      bestErr = err;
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
// A lap this small isn't a rep: it's the sliver left when the watch is stopped just after an
// autolap (a few metres, a couple of seconds), or a double press of the lap button. Real efforts
// are longer — even a 100m sprint takes ~12s and covers well over 40m.
const MIN_LAP_METERS = 40;
const MIN_LAP_SECONDS = 8;

export function classifyLaps(rawLaps: StravaLap[]): Lap[] {
  const laps: Lap[] = rawLaps
    .filter((l) => (l.distance ?? 0) >= MIN_LAP_METERS && (l.elapsed_time ?? 0) >= MIN_LAP_SECONDS)
    .map((l): Lap => {
      const seconds = l.elapsed_time!;
      const distance = l.distance!;
      const paceSecs = (l.moving_time || seconds) / (distance / METERS_PER_MILE);
      return {
        seconds,
        meters: distance,
        paceSecs,
        paceSeconds: l.moving_time || seconds,
        grade: Math.max(0, l.total_elevation_gain ?? 0) / distance,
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
  const slow = laps.map((l) => l.paceSecs > workPace * 1.2);

  // Combined sessions: 400s at 4:50, then a tempo at 6:35 or hill sprints at 6:30. Those are
  // "slow" next to the fastest reps but they're deliberate efforts, not recoveries. The tell is
  // that each one is clearly faster than the laps on BOTH sides of it (the jogs/walks between
  // efforts, or the warm-up and cool-down), and not jog-slow itself. Only interior laps qualify:
  // a cool-down mile that follows a walk is faster than its one neighbour too, but it's not an effort.
  const raw = [...slow];
  laps.forEach((l, i) => {
    const prev = laps[i - 1];
    const next = laps[i + 1];
    if (!raw[i] || !prev || !next) return;
    const clearlyFaster = l.paceSecs <= prev.paceSecs * 0.85 && l.paceSecs <= next.paceSecs * 0.85;
    if (clearlyFaster && l.paceSecs <= workPace * 1.6) slow[i] = false;
  });
  // The first/last lap has one neighbour, so it can't qualify that way. It counts as an effort only
  // if it repeats the effort two laps in (same time, same pace): the last sprint of a set when the
  // watch stopped without a cool-down lap. A cool-down mile matches no sprint, so it stays out.
  const repeatsEffort = (l: Lap, twin: Lap | undefined, twinSlow: boolean | undefined) =>
    twin !== undefined && twinSlow === false && l.paceSecs <= workPace * 1.6 &&
    Math.max(l.seconds, twin.seconds) / Math.min(l.seconds, twin.seconds) <= 1.12 &&
    Math.max(l.paceSecs, twin.paceSecs) / Math.min(l.paceSecs, twin.paceSecs) <= 1.1;
  const n = laps.length;
  if (raw[n - 1] && repeatsEffort(laps[n - 1]!, laps[n - 3], slow[n - 3])) slow[n - 1] = false;
  if (raw[0] && repeatsEffort(laps[0]!, laps[2], slow[2])) slow[0] = false;

  if (slow.every(Boolean)) return laps; // can't tell what's work

  let first = 0;
  while (first < laps.length && slow[first]) first++;
  let last = laps.length - 1;
  while (last >= 0 && slow[last]) last--;

  laps.forEach((l, i) => {
    if (!slow[i]) return;
    l.role = i < first ? 'warmup' : i > last ? 'cooldown' : 'rest';
  });
  markTimedReps(laps);
  markTimedStructure(laps);
  adoptNeighbourDistance(laps);
  return laps;
}

/**
 * Hill sprints and other timed reps ("4x40s") are defined by time, not distance: the time is
 * steady but the distance wanders with the terrain, and one rep can land on a standard distance
 * by coincidence (196m ≈ 200m). So in a run of 3+ work laps with similar times, if fewer than half
 * share one standard distance, none of them are distance reps — clear their `std`. A real track set
 * (most laps on the same standard distance) is untouched, stray lap and all.
 */
function markTimedReps(laps: Lap[]): void {
  const work = laps.filter((l) => l.role === 'work');
  let start = 0;
  while (start < work.length) {
    let end = start + 1;
    let lo = work[start]!.seconds;
    let hi = lo;
    while (end < work.length) {
      const s = work[end]!.seconds;
      if (Math.max(hi, s) / Math.min(lo, s) > 1.12) break;
      lo = Math.min(lo, s);
      hi = Math.max(hi, s);
      end++;
    }
    const run = work.slice(start, end);
    if (run.length >= 3 && run.every((l) => l.seconds < TEMPO_MIN_SECONDS)) {
      const counts = new Map<string, number>();
      for (const l of run) if (l.std) counts.set(l.std.label, (counts.get(l.std.label) ?? 0) + 1);
      const common = Math.max(0, ...counts.values());
      // Whole-minute efforts (4:00, 4:00, 4:01, 3:59) are timed, not distance reps, even when a steady
      // runner's 4 minutes keeps landing on the same standard distance (≈1000m): the time is the
      // set's definition, so what's worth showing is the pace. Needs 2:00+ so a 1:00 quarter can't match.
      const minute = Math.round(median(run.map((l) => l.seconds)) / 60) * 60;
      const wholeMinutes = minute >= 120 && run.every((l) => Math.abs(l.seconds - minute) <= 2);
      if (common < run.length / 2 || wholeMinutes) for (const l of run) l.std = null;
    }
    start = end;
  }
}

/** Nearest multiple of `grid` seconds, and whether `seconds` is within `tolerance` of it. */
function roundTime(seconds: number, grid = 15, tolerance = 2): { value: number; round: boolean } {
  const value = Math.round(seconds / grid) * grid;
  return { value, round: value > 0 && Math.abs(seconds - value) <= tolerance };
}

/**
 * Fartlek: a run of 4+ short efforts whose TIMES are the plan (1:30, 1:45, 2:00, 2:00, 1:45, 1:30 —
 * all within a couple of seconds of a round 15s mark, and more than one distinct duration) while
 * the distances are just what that pace happened to cover. Some of them will still land near a
 * standard distance by coincidence (an 1:31 effort covers ~420m, "400m"), which would wrongly turn
 * the title into "1x400, 1x500, ..." and show pace on only some laps. So for such a run, none are
 * distance reps — clear their `std`.
 *
 * Not applied when the distances are accurate (nearly every lap within 2% of a standard distance):
 * that is a track ladder that merely has tidy times.
 */
function markTimedStructure(laps: Lap[]): void {
  const work = laps.filter((l) => l.role === 'work');
  let start = 0;
  while (start < work.length) {
    let end = start;
    while (end < work.length && work[end]!.seconds < TEMPO_MIN_SECONDS) end++;
    if (end === start) { start++; continue; }
    const run = work.slice(start, end);
    start = end;
    if (run.length < 4) continue;

    const times = run.map((l) => roundTime(l.seconds));
    const roundShare = times.filter((t) => t.round).length / run.length;
    const distinct = new Set(times.map((t) => t.value)).size;
    const tight = run.filter((l) => l.std && Math.abs(l.meters - l.std.m) / l.std.m <= 0.02).length / run.length;
    const anyStd = run.some((l) => l.std);
    if (anyStd && roundShare >= 0.8 && distinct >= 2 && tight < 0.75) for (const l of run) l.std = null;
  }
}

/**
 * A rep that misses its standard distance by more than GPS noise explains — typically the first one
 * of a set, where the watch locks on late or the lap button is hit a few metres early — takes the
 * distance of the neighbouring rep it clearly belongs to: same time (within 12%) and within 15% of
 * that distance. So "215m in 36s" next to "200m in 37s" is the first of 2x200, not a stray timed lap.
 * Runs after markTimedReps so a hill-sprint set whose first rep landed on 200m by coincidence has
 * already been cleared and can't pull its neighbours in.
 */
function adoptNeighbourDistance(laps: Lap[]): void {
  const work = laps.filter((l) => l.role === 'work');
  const snapshot = work.map((l) => l.std);
  work.forEach((l, i) => {
    if (l.std) return;
    for (const j of [i - 1, i + 1]) {
      const std = snapshot[j];
      const nb = work[j];
      if (!std || !nb) continue;
      const timeRatio = Math.max(l.seconds, nb.seconds) / Math.min(l.seconds, nb.seconds);
      if (timeRatio <= 1.12 && Math.abs(l.meters - std.m) / std.m <= 0.15 && l.seconds < TEMPO_MIN_SECONDS) {
        l.std = std;
        return;
      }
    }
  });
}

// ── Rendering ───────────────────────────────────────────────────────────────

// A single non-standard lap this long is a tempo/steady effort, never a stray GPS lap.
const TEMPO_MIN_SECONDS = 480;

/**
 * Which work laps get "@ pace" (true) and which are times-only track reps (false).
 *
 * Athletes often put everything in one activity — 6×400, then a tempo, then hill sprints — so this
 * is decided lap by lap: a lap on a standard rep distance is a track rep, anything else is pace work.
 *
 * Then one smoothing pass so a lone odd lap takes the style of the laps around it, instead of
 * flipping the line's style for a single lap: a fartlek lap that happens to land near 400m between
 * pace laps keeps its pace; one off-distance GPS lap inside a set of 400s stays times-only. A long
 * non-standard lap (a tempo) is never smoothed away — it really is pace work, even between track sets.
 */
export function paceFlags(work: Lap[]): boolean[] {
  const flags = work.map((l) => l.std === null);

  // Runs of equal flags: { start, len, flag }
  const runs: { start: number; len: number; flag: boolean }[] = [];
  flags.forEach((f, i) => {
    const last = runs[runs.length - 1];
    if (last && last.flag === f) last.len++;
    else runs.push({ start: i, len: 1, flag: f });
  });

  if (runs.length === 1) return flags; // one style throughout (incl. a single-lap workout)

  const out = [...flags];
  runs.forEach((run, r) => {
    if (run.len !== 1) return;
    const lap = work[run.start]!;
    if (run.flag && lap.seconds >= TEMPO_MIN_SECONDS) return; // a real tempo
    // Runs alternate, so both neighbours (when there are two) have the opposite flag. Inside a
    // sequence the lone lap always joins them; at either end it joins only a run of 2+ laps.
    const prev = runs[r - 1];
    const next = runs[r + 1];
    const joins = prev && next ? true : (prev ?? next)!.len >= 2;
    if (joins) out[run.start] = !run.flag;
  });
  return out;
}

/**
 * One line: the time of every work lap, in order. Recovery/warm-up/cool-down laps are skipped.
 * Returns null if there are no work laps.
 */
/** Time change as written: "↑1s", "↓2s", "↑1:17" (past a minute it's m:ss), or "=" when identical. */
export function formatChange(deltaSeconds: number): string {
  if (deltaSeconds === 0) return '=';
  const abs = Math.abs(deltaSeconds);
  return `${deltaSeconds > 0 ? '↑' : '↓'}${abs < 60 ? `${abs}s` : formatDuration(abs)}`;
}

/** Only compare laps that are meant to be the same rep: same standard distance, or similar timed laps. */
function comparable(a: Lap, b: Lap): boolean {
  if (a.std && b.std) return a.std.label === b.std.label;
  if (a.std || b.std) return false;
  return Math.max(a.seconds, b.seconds) / Math.min(a.seconds, b.seconds) <= 1.25;
}

export function buildSplitsBlock(
  rawLaps: StravaLap[] | null | undefined,
  { showChanges = false }: { showChanges?: boolean } = {}
): string | null {
  const work = classifyLaps(rawLaps ?? []).filter((l) => l.role === 'work');
  if (work.length === 0) return null;

  const flags = paceFlags(work);
  let text = work
    .map((l, i) => {
      const prev = work[i - 1];
      const change =
        showChanges && prev && comparable(prev, l)
          ? ` (${formatChange(Math.round(l.seconds) - Math.round(prev.seconds))})`
          : '';
      return `${formatSplit(l.seconds)}${change}${flags[i] ? ` @ ${paceLabel(l)}` : ''}`;
    })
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
// seconds like "36"), optional "(↑2s)" change, optional "@ pace/mi [GAP]", commas — optionally cut off with " …". Lines from
// earlier versions, which also had rep labels (400m, 2 mi, 5k) and " | ", still match so they get replaced.
const TIME = String.raw`\d+(?::\d\d){1,2}`;
const DELTA = String.raw` \((?:=|[↑↓](?:\d+s|\d+:\d\d))\)`;
const ITEM = String.raw`(?:(?:\d+m|\d+ mi|\d+k) )?(?:${TIME}|\d{1,2})(?:${DELTA})?(?: @ ${TIME}/mi(?: GAP)?)?`;
const LINE_RE = new RegExp(String.raw`^${ITEM}(?:(?:, | \| )${ITEM})*(?: …)?$`, 'm');

/**
 * Replace our previous splits (old block or numbers-only line) in a description, or append.
 * With a `signature`, it is always the very last thing in the description, after a gap of blank
 * lines; any signature we wrote before is removed first, so moving, changing or turning it off
 * updates the description cleanly.
 */
export function mergeIntoDescription(existing: string | null | undefined, block: string, signature: string | null = null): string {
  const current = stripSignature(existing ?? '');
  let merged: string;
  if (LEGACY_RE.test(current)) merged = current.replace(LEGACY_RE, () => block);
  else if (LINE_RE.test(current)) merged = current.replace(LINE_RE, () => block);
  else merged = current.trim() ? `${current.trimEnd()}\n\n${block}` : block;
  return signature ? `${merged.trimEnd()}${SIGNATURE_GAP}${signature}` : merged;
}

// ── Activity detection ──────────────────────────────────────────────────────

const RUN_TYPES = ['Run', 'TrailRun'];

/** Strava workout_type 3 = "Workout" on runs; also accept "workout" in the title. */
export function isWorkoutRun(activity: Pick<StravaActivity, 'sport_type' | 'type' | 'workout_type' | 'name'>): boolean {
  const type = activity.sport_type ?? activity.type;
  if (!RUN_TYPES.includes(type ?? '')) return false;
  return activity.workout_type === 3 || /\bworkout\b/i.test(activity.name ?? '');
}
