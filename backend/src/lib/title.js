/**
 * Build a short workout title from Strava laps, e.g.
 *
 *   3(4x400)          3 sets of 4×400m
 *   4x400             straight reps
 *   2x200, 1x800      mixed / ladder
 *   20min tempo       one long time-based lap
 *   6x30s             hill sprints / timed reps
 *
 * Best effort: returns null when there's nothing sensible to say, and the
 * caller leaves the title alone.
 */
import { classifyLaps, formatDuration, METERS_PER_MILE } from './splits.js';

const MAX_TITLE = 60;
const TEMPO_MIN_SECONDS = 480; // a single non-standard lap this long reads as a tempo

// Strava's auto-generated names ("Morning Run", "Evening Trail Run") and a bare "Workout".
const GENERIC_TITLE = /^((early |late )?(morning|lunch|afternoon|evening|night) (trail )?run|(trail )?run|workout)$/i;

/** True when the title was never written by a human, so it's safe to replace. */
export function isGenericTitle(name) {
  const n = (name ?? '').trim();
  return n === '' || GENERIC_TITLE.test(n);
}

/** "400m" → "400", "1 mi" → "1mi", "5k" → "5k" */
function shortDistance(label) {
  return label.replace(/ /g, '').replace(/m$/, '');
}

/** Rounded to 5s: 28→"30s", 180→"3min", 90→"1:30". */
function shortDuration(seconds) {
  const r = Math.round(seconds / 5) * 5;
  if (r < 60) return `${r}s`;
  if (r % 60 === 0) return `${r / 60}min`;
  return formatDuration(r);
}

function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function tempoLabel(lap) {
  const mins = Math.round(lap.seconds / 60);
  if (Math.abs(lap.seconds - mins * 60) <= 15) return `${mins}min tempo`;
  return `${(lap.meters / METERS_PER_MILE).toFixed(1)}mi tempo`;
}

/** Consecutive same-key laps → "4x400", "1x800", "6x30s", "20min tempo". */
function describeGroups(entries) {
  const groups = [];
  for (const e of entries) {
    const prev = groups[groups.length - 1];
    if (prev && prev.key === e.key) prev.laps.push(e);
    else groups.push({ key: e.key, laps: [e] });
  }
  return groups.map((g) => {
    const first = g.laps[0];
    if (g.laps.length === 1 && !first.std && first.seconds >= TEMPO_MIN_SECONDS) return tempoLabel(first);
    return `${g.laps.length}x${first.label}`;
  });
}

/** Back-to-back equal-distance laps, each about as fast or faster than the last → "7mi cutdown". */
function cutdownTitle(entries) {
  if (entries.length < 3 || !entries.every((e) => e.gapBefore === null || e.gapBefore === 0)) return null;
  const typical = median(entries.map((e) => e.meters));
  if (entries.some((e) => Math.abs(e.meters - typical) > typical * 0.05)) return null;
  const faster = entries.filter((e, i) => i > 0 && e.paceSecs < entries[i - 1].paceSecs).length;
  const steady = entries.every((e, i) => i === 0 || e.paceSecs <= entries[i - 1].paceSecs * 1.03);
  const first = entries[0].paceSecs, last = entries[entries.length - 1].paceSecs;
  if (!steady || faster < (entries.length - 1) * 0.6 || last > first * 0.95) return null;
  const miles = entries.reduce((a, e) => a + e.meters, 0) / METERS_PER_MILE;
  return `${Math.round(miles)}mi cutdown`;
}

export function buildWorkoutTitle(rawLaps) {
  const laps = classifyLaps(rawLaps ?? []);

  // Work laps, each with the time spent recovering since the previous work lap.
  const entries = [];
  let gap = 0;
  for (const lap of laps) {
    if (lap.role !== 'work') {
      gap += lap.seconds;
      continue;
    }
    entries.push({
      ...lap,
      key: lap.std ? `d${lap.std.label}` : `t${shortDuration(lap.seconds)}`,
      label: lap.std ? shortDistance(lap.std.label) : shortDuration(lap.seconds),
      gapBefore: entries.length ? gap : null,
    });
    gap = 0;
  }
  if (entries.length === 0) return null;

  const cutdown = cutdownTitle(entries);
  if (cutdown) return cutdown;

  // Sets: a recovery much longer than the usual one between reps starts a new set.
  let title = null;
  const gaps = entries.slice(1).map((e) => e.gapBefore);
  if (gaps.length >= 3) {
    const m = median(gaps);
    const sets = [[entries[0]]];
    for (const e of entries.slice(1)) {
      if (e.gapBefore > m * 1.8 && e.gapBefore - m >= 30) sets.push([e]);
      else sets[sets.length - 1].push(e);
    }
    if (sets.length >= 2) {
      const sigs = sets.map((set) => describeGroups(set).join(', '));
      if (sigs.every((x) => x === sigs[0])) title = `${sets.length}(${sigs[0]})`;
    }
  }

  title ??= describeGroups(entries).join(', ');
  return title.length > MAX_TITLE ? null : title;
}
