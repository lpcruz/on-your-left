/**
 * Recover the true time of a standard-distance rep when the lap button was hit late or early.
 *
 * Strava laps are only as good as the button press: a 400m lapped 30m late reads as a 370m lap that
 * is ~5s too fast. The activity's time/distance streams know better. We find where the effort
 * actually started and stopped (the speed jumps up, then drops back to a jog), then time exactly
 * `target` metres from each edge:
 *
 *   start-anchored: effort start → when the distance reached start + target
 *   end-anchored:   when the distance was end − target → effort end
 *
 * If the two agree (the effort really was ≈ the target distance) the answer is trustworthy.
 * If they disagree, one edge was sloppy and we can't tell which, so we report `low` and the caller
 * should keep the lap's own time. GPS on a track is only good to ~±8 m (±1–2 s), so this fixes
 * sloppy laps; it can't make a well-lapped rep more precise.
 *
 * Pure functions, no I/O.
 */
import type { Streams, StravaLap } from '../types.ts';
import { nearestStandardDistance } from './splits.ts';

export interface Calibration {
  /** Best estimate of the time to cover exactly `target` metres, in seconds. */
  seconds: number;
  /** high: both anchors agree within a second; low: don't apply this. */
  confidence: 'high' | 'low';
  startAnchored: number;
  endAnchored: number;
  /** Distance covered between the detected effort edges. */
  effortMeters: number;
}

const WINDOW_SECONDS = 20; // how far outside the lap an effort edge may sit
const SPEED_SPAN = 3; // samples used to smooth speed

/** Interpolated elapsed time at which the cumulative distance reached `d` (null if it never did). */
export function timeAtDistance(s: Streams, d: number, from = 0): number | null {
  for (let i = Math.max(1, from); i < s.distance.length; i++) {
    const d1 = s.distance[i]!;
    if (d1 >= d) {
      const d0 = s.distance[i - 1]!;
      const t0 = s.time[i - 1]!;
      const t1 = s.time[i]!;
      return d1 === d0 ? t1 : t0 + ((d - d0) / (d1 - d0)) * (t1 - t0);
    }
  }
  return null;
}

function speedAt(s: Streams, i: number): number {
  const a = Math.max(0, i - SPEED_SPAN);
  const dt = s.time[i]! - s.time[a]!;
  return dt > 0 ? (s.distance[i]! - s.distance[a]!) / dt : 0;
}

function median(xs: number[]): number {
  const v = [...xs].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
}

/** Index of the first stream sample at or after `seconds` before `idx` (clamped to the start). */
function indexSecondsBefore(s: Streams, idx: number, seconds: number): number {
  let i = idx;
  while (i > 0 && s.time[idx]! - s.time[i - 1]! <= seconds) i--;
  return i;
}

function indexSecondsAfter(s: Streams, idx: number, seconds: number): number {
  let i = idx;
  while (i < s.time.length - 1 && s.time[i + 1]! - s.time[idx]! <= seconds) i++;
  return i;
}

/**
 * @param startIndex/endIndex  the lap's indices into the streams
 * @param target               the standard distance in metres (e.g. 400)
 */
export function calibrateRep(s: Streams, startIndex: number, endIndex: number, target: number): Calibration | null {
  const n = s.time.length;
  if (n < 10 || s.distance.length !== n || startIndex < 0 || endIndex >= n || endIndex <= startIndex) return null;

  // Effort speed = the middle of the lap, where the athlete is surely running the rep.
  const span = endIndex - startIndex;
  const mid: number[] = [];
  for (let i = startIndex + Math.floor(span * 0.2); i <= startIndex + Math.ceil(span * 0.8); i++) mid.push(speedAt(s, i));
  const threshold = 0.75 * median(mid);
  if (!(threshold > 0.5)) return null; // not actually moving

  // Edges: first fast sample reachable from before the lap starts, last fast sample to after it ends.
  const lo = indexSecondsBefore(s, startIndex, WINDOW_SECONDS);
  const hi = indexSecondsAfter(s, endIndex, WINDOW_SECONDS);
  let first = -1;
  for (let i = lo; i <= endIndex; i++) if (speedAt(s, i) >= threshold) { first = i; break; }
  let last = -1;
  for (let i = hi; i >= startIndex; i--) if (speedAt(s, i) >= threshold) { last = i; break; }
  if (first < 0 || last <= first) return null;

  // speedAt() looks back, so the effort began a few samples before the first fast reading.
  const effortStart = Math.max(0, first - SPEED_SPAN);
  const t0 = s.time[effortStart]!;
  const d0 = s.distance[effortStart]!;
  const t1 = s.time[last]!;
  const d1 = s.distance[last]!;
  const effortMeters = d1 - d0;
  if (effortMeters < target * 0.97) return null; // ran shorter than the rep: nothing to correct

  const reachEnd = timeAtDistance(s, d0 + target, effortStart);
  const reachStart = timeAtDistance(s, d1 - target, effortStart);
  if (reachEnd === null || reachStart === null) return null;

  const startAnchored = reachEnd - t0;
  const endAnchored = t1 - reachStart;
  return {
    seconds: (startAnchored + endAnchored) / 2,
    confidence: Math.abs(startAnchored - endAnchored) <= 1 ? 'high' : 'low',
    startAnchored,
    endAnchored,
    effortMeters,
  };
}

// ── Applying it to a whole activity ─────────────────────────────────────────────

const CANDIDATE_TOLERANCE = 0.15; // a lap this close to a standard distance may be a late/early press
const MIN_OFF = 0.015; // closer than this the lap is fine as is
const MAX_STD_METERS = 1700; // track reps; a mile+ is pace work and the lap button is rarely the problem
const MAX_TIME_CHANGE = 0.15; // never move a rep's time by more than this

/** The standard distance a lap was probably meant to be, if it's visibly off and worth checking. */
function intendedDistance(lap: StravaLap) {
  const meters = lap.distance ?? 0;
  const time = lap.elapsed_time ?? 0;
  if (lap.start_index === undefined || lap.end_index === undefined || meters <= 0 || time < 15) return null;
  const std = nearestStandardDistance(meters, CANDIDATE_TOLERANCE);
  if (!std || std.m > MAX_STD_METERS || Math.abs(meters - std.m) / std.m < MIN_OFF) return null;
  // A lap of exactly 45s/1:30/2:00… is a timed effort, not a distance rep that happens to be near one.
  if (time >= 45 && time % 15 === 0) return null;
  return std;
}

export const needsCalibration = (laps: StravaLap[]) => laps.some((l) => intendedDistance(l) !== null);

/**
 * Returns the laps with each visibly-sloppy standard-distance rep restated as exactly that distance
 * in its stream-derived time. Only high-confidence results that move the time by ≤15% are applied;
 * everything else is returned untouched. Never mutates its input.
 */
export function calibrateLaps(laps: StravaLap[], streams: Streams): StravaLap[] {
  return laps.map((lap) => {
    const std = intendedDistance(lap);
    if (!std) return lap;
    const c = calibrateRep(streams, lap.start_index!, lap.end_index!, std.m);
    const time = lap.elapsed_time ?? 0;
    if (!c || c.confidence !== 'high' || Math.abs(c.seconds - time) / time > MAX_TIME_CHANGE) return lap;
    const seconds = Math.round(c.seconds);
    return { ...lap, distance: std.m, elapsed_time: seconds, moving_time: seconds };
  });
}
