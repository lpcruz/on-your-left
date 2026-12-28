/**
 * Turn Strava laps into a coach-readable splits block.
 *
 * Pure functions only — no I/O — so the formatting rules are easy to test.
 *
 * Rules:
 *  - A lap whose distance is ~a standard rep distance (200m, 400m, 1k, mile…)
 *    is shown as that rep with its time:       "400m · 1:12 (4:50/mi)"
 *  - Any other lap (time-based tempo, hill sprint, fartlek surge…) is shown
 *    with time, distance and average mile pace: "20:00 · 3.04 mi · 6:35/mi"
 *  - Slow laps around the work are labelled warm-up / rest / cool-down.
 *
 * Note: Strava's API only exposes whole seconds for lap times.
 */

export const METERS_PER_MILE = 1609.344;

export const START_MARKER = '⏱ WORKOUT SPLITS';
export const END_MARKER = '— auto-posted by On Your Left';

// Strava's description limit isn't documented; stay comfortably under 2000.
const MAX_BLOCK_CHARS = 1800;

const STANDARD_DISTANCES = [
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

export function formatDuration(totalSeconds) {
  const s = Math.round(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** Seconds → "m:ss" pace per mile, or null when there's no distance. */
export function formatPace(seconds, meters) {
  if (!meters || meters <= 0 || !seconds) return null;
  return formatDuration(seconds / (meters / METERS_PER_MILE));
}

export function formatMiles(meters) {
  return `${(meters / METERS_PER_MILE).toFixed(2)} mi`;
}

// ── Classification ──────────────────────────────────────────────────────────

/** Nearest standard rep distance if the lap is within GPS-noise tolerance. */
export function matchStandardDistance(meters) {
  let best = null;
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

function isTimeBasedLap(seconds) {
  return seconds >= 480 && seconds % 60 === 0;
}

function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Normalise raw Strava laps and tag each as work / warmup / rest / cooldown.
 * Laps >20% slower than the typical "work" pace are treated as non-work:
 * a leading run is warm-up, a trailing run is cool-down, the rest are recoveries.
 */
export function classifyLaps(rawLaps) {
  const laps = rawLaps
    .filter((l) => (l.distance ?? 0) > 0 && (l.elapsed_time ?? 0) > 0)
    .map((l) => {
      const seconds = l.elapsed_time;
      const paceSecs = (l.moving_time || l.elapsed_time) / (l.distance / METERS_PER_MILE);
      return {
        seconds,
        meters: l.distance,
        paceSecs,
        paceSeconds: l.moving_time || l.elapsed_time,
        // Whole-minute laps of 8+ min are time-based (e.g. "20 min tempo"), not
        // distance reps — even if the distance happens to land near a 5k.
        std: isTimeBasedLap(seconds) ? null : matchStandardDistance(l.distance),
        role: 'work',
      };
    });

  if (laps.length < 3) return laps;

  const fastestCount = Math.max(1, Math.floor(laps.length / 3));
  const workPace = median(
    [...laps].sort((a, b) => a.paceSecs - b.paceSecs).slice(0, fastestCount).map((l) => l.paceSecs)
  );
  const isSlow = (l) => l.paceSecs > workPace * 1.2;

  if (laps.every(isSlow)) return laps; // can't tell what's work

  let first = 0;
  while (first < laps.length && isSlow(laps[first])) first++;
  let last = laps.length - 1;
  while (last >= 0 && isSlow(laps[last])) last--;

  laps.forEach((l, i) => {
    if (!isSlow(l)) return;
    l.role = i < first ? 'warmup' : i > last ? 'cooldown' : 'rest';
  });
  return laps;
}

// ── Rendering ───────────────────────────────────────────────────────────────

function workLine(n, lap) {
  const pace = formatPace(lap.paceSeconds, lap.meters);
  if (lap.std) {
    return `${n}. ${lap.std.label} · ${formatDuration(lap.seconds)}${pace ? ` (${pace}/mi)` : ''}`;
  }
  return `${n}. ${formatDuration(lap.seconds)} · ${formatMiles(lap.meters)}${pace ? ` · ${pace}/mi` : ''}`;
}

function easyLine(prefix, lap) {
  const pace = formatPace(lap.paceSeconds, lap.meters);
  return `${prefix} ${formatDuration(lap.seconds)} · ${formatMiles(lap.meters)}${pace ? ` · ${pace}/mi` : ''}`;
}

/** "8×400m: avg 1:12 · fastest 1:11 · slowest 1:14" for repeated standard reps. */
function repSummaries(workLaps) {
  const groups = new Map();
  for (const lap of workLaps) {
    if (!lap.std) continue;
    if (!groups.has(lap.std.label)) groups.set(lap.std.label, []);
    groups.get(lap.std.label).push(lap.seconds);
  }
  const out = [];
  for (const [label, times] of groups) {
    if (times.length < 2) continue;
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    out.push(
      `${times.length}×${label}: avg ${formatDuration(avg)} · fastest ${formatDuration(Math.min(...times))} · slowest ${formatDuration(Math.max(...times))}`
    );
  }
  return out;
}

/**
 * Build the splits block from Strava laps. Returns null if there's nothing
 * worth writing (fewer than two usable laps).
 */
export function buildSplitsBlock(rawLaps) {
  const laps = classifyLaps(rawLaps ?? []);
  if (laps.length < 2) return null;

  const render = (includeRests) => {
    const lines = [START_MARKER];
    let n = 0;
    for (const lap of laps) {
      if (lap.role === 'work') lines.push(workLine(++n, lap));
      else if (lap.role === 'warmup') lines.push(easyLine('Warm-up:', lap));
      else if (lap.role === 'cooldown') lines.push(easyLine('Cool-down:', lap));
      else if (includeRests) lines.push(easyLine('   ↳ rest', lap));
    }
    const summaries = repSummaries(laps.filter((l) => l.role === 'work'));
    if (summaries.length) lines.push('', ...summaries);
    lines.push(END_MARKER);
    return lines.join('\n');
  };

  let text = render(true);
  if (text.length > MAX_BLOCK_CHARS) text = render(false);
  if (text.length > MAX_BLOCK_CHARS) {
    text = text.slice(0, MAX_BLOCK_CHARS - END_MARKER.length - 3).trimEnd() + `\n…\n${END_MARKER}`;
  }
  return text;
}

// ── Description merging ─────────────────────────────────────────────────────

const BLOCK_RE = new RegExp(
  `${START_MARKER}[\\s\\S]*?${END_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`
);

/** Replace our previous block in an existing description, or append a new one. */
export function mergeIntoDescription(existing, block) {
  const current = existing ?? '';
  if (BLOCK_RE.test(current)) return current.replace(BLOCK_RE, () => block);
  return current.trim() ? `${current.trimEnd()}\n\n${block}` : block;
}

// ── Activity detection ──────────────────────────────────────────────────────

const RUN_TYPES = ['Run', 'TrailRun'];

/** Strava workout_type 3 = "Workout" on runs; also accept "workout" in the title. */
export function isWorkoutRun(activity) {
  const type = activity.sport_type ?? activity.type;
  if (!RUN_TYPES.includes(type)) return false;
  return activity.workout_type === 3 || /\bworkout\b/i.test(activity.name ?? '');
}
