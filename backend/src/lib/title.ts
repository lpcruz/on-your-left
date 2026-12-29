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
import { classifyLaps, formatDuration, GAP_MIN_GRADE, METERS_PER_MILE } from './splits.ts';
import type { Lap, StravaLap } from '../types.ts';

/** A work lap plus what the title builder needs to group it. */
interface Entry extends Lap {
  key: string;
  label: string;
  /** Seconds spent recovering since the previous work lap; null for the first. */
  gapBefore: number | null;
}

const MAX_TITLE = 60;
const TEMPO_MIN_SECONDS = 480; // a single non-standard lap this long reads as a tempo

// Strava's auto-generated names ("Morning Run", "Evening Trail Run") and a bare "Workout".
const GENERIC_TITLE = /^((early |late )?(morning|lunch|afternoon|evening|night) (trail )?run|(trail )?run|workout)$/i;

/** True when the title was never written by a human, so it's safe to replace. */
export function isGenericTitle(name: string | null | undefined): boolean {
  const n = (name ?? '').trim();
  return n === '' || GENERIC_TITLE.test(n);
}

/** "400m" → "400", "1 mi" → "1mi", "5k" → "5k" */
function shortDistance(label: string): string {
  return label.replace(/ /g, '').replace(/m$/, '');
}

/** Rounded to 5s: 28→"30s", 180→"3min", 90→"1:30". */
function shortDuration(seconds: number): string {
  const r = Math.round(seconds / 5) * 5;
  if (r < 60) return `${r}s`;
  if (r % 60 === 0) return `${r / 60}min`;
  return formatDuration(r);
}

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function tempoLabel(lap: Lap): string {
  const mins = Math.round(lap.seconds / 60);
  if (Math.abs(lap.seconds - mins * 60) <= 15) return `${mins}min tempo`;
  return `${(lap.meters / METERS_PER_MILE).toFixed(1)}mi tempo`;
}

/**
 * The recovery between timed efforts, when it's clearly a planned "off": at least two recoveries,
 * all within 15% of the median, and the median is a round time (within 3s of a 15s mark, 20s+).
 * `recoveries` are the seconds of rest before each effort after the first.
 */
function plannedOff(recoveries: number[]): string | null {
  if (recoveries.length < 2) return null;
  const med = median(recoveries);
  const grid = Math.round(med / 15) * 15;
  if (med < 20 || grid === 0 || Math.abs(med - grid) > 3) return null;
  if (recoveries.some((r) => Math.abs(r - med) / med > 0.15)) return null;
  return shortDuration(grid);
}

const recoveriesBefore = (laps: Entry[]) => laps.slice(1).map((e) => e.gapBefore ?? 0);

/** Mostly-uphill laps: the same ones whose pace is shown grade-adjusted ("GAP") in the description. */
const isHill = (e: Lap) => e.grade >= GAP_MIN_GRADE;
const mostlyHills = (laps: Lap[]) => laps.filter(isHill).length > laps.length / 2;

/** Consecutive same-key laps → "4x400", "1x800", "6x30s", "20min tempo"; "4x40s hills" when uphill. */
function groupLabels(entries: Entry[]): string[] {
  const groups: { key: string; laps: Entry[] }[] = [];
  for (const e of entries) {
    const prev = groups[groups.length - 1];
    if (prev && prev.key === e.key) prev.laps.push(e);
    else groups.push({ key: e.key, laps: [e] });
  }
  return groups.map((g) => {
    const first = g.laps[0]!;
    if (g.laps.length === 1 && !first.std && first.seconds >= TEMPO_MIN_SECONDS) return tempoLabel(first);
    const off = !first.std && first.seconds < TEMPO_MIN_SECONDS ? plannedOff(recoveriesBefore(g.laps)) : null;
    return `${g.laps.length}x${first.label}${mostlyHills(g.laps) ? ' hills' : ''}${off ? ` on/${off} off` : ''}`;
  });
}

/**
 * A run of 4+ consecutive timed efforts (no standard distance, not a tempo) with more than one
 * distinct duration is a fartlek, not a pile of unrelated reps: name it by its durations in order,
 * "fartlek 1:30-1:45-2x2min-1:45-1:30".
 */
function fartlekLabel(run: Entry[]): string {
  const parts: string[] = [];
  for (let i = 0; i < run.length; ) {
    let j = i;
    while (j + 1 < run.length && run[j + 1]!.key === run[i]!.key) j++;
    parts.push(`${j > i ? `${j - i + 1}x` : ''}${run[i]!.label}`);
    i = j + 1;
  }
  const off = plannedOff(recoveriesBefore(run));
  return `${mostlyHills(run) ? 'hill ' : ''}fartlek ${parts.join('-')}${off ? `, ${off} off` : ''}`;
}

const isTimedEffort = (e: Entry) => !e.std && e.seconds < TEMPO_MIN_SECONDS;

function describeGroups(entries: Entry[]): string[] {
  const out: string[] = [];
  let plain: Entry[] = [];
  const flush = () => { if (plain.length) out.push(...groupLabels(plain)); plain = []; };
  for (let i = 0; i < entries.length; ) {
    if (!isTimedEffort(entries[i]!)) { plain.push(entries[i]!); i++; continue; }
    let j = i;
    while (j < entries.length && isTimedEffort(entries[j]!)) j++;
    const run = entries.slice(i, j);
    if (run.length >= 4 && new Set(run.map((e) => e.key)).size >= 2) { flush(); out.push(fartlekLabel(run)); }
    else plain.push(...run);
    i = j;
  }
  flush();
  return out;
}

/** Back-to-back equal-distance laps, each about as fast or faster than the last → "7mi cutdown". */
function cutdownTitle(entries: Entry[]): string | null {
  if (entries.length < 3 || !entries.every((e) => e.gapBefore === null || e.gapBefore === 0)) return null;
  const typical = median(entries.map((e) => e.meters));
  if (entries.some((e) => Math.abs(e.meters - typical) > typical * 0.05)) return null;
  const faster = entries.filter((e, i) => i > 0 && e.paceSecs < entries[i - 1]!.paceSecs).length;
  const steady = entries.every((e, i) => i === 0 || e.paceSecs <= entries[i - 1]!.paceSecs * 1.03);
  const first = entries[0]!.paceSecs, last = entries[entries.length - 1]!.paceSecs;
  if (!steady || faster < (entries.length - 1) * 0.6 || last > first * 0.95) return null;
  const miles = entries.reduce((a, e) => a + e.meters, 0) / METERS_PER_MILE;
  return `${Math.round(miles)}mi cutdown`;
}

export function buildWorkoutTitle(rawLaps: StravaLap[] | null | undefined): string | null {
  const laps = classifyLaps(rawLaps ?? []);

  // Work laps, each with the time spent recovering since the previous work lap.
  const entries: Entry[] = [];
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

  // Timed reps (hill sprints...) vary by a second or two: 41s, 40s, 43s, 41s is one "4x40s", not
  // three groups from 5-second rounding. Give each run of similar times one shared duration.
  for (let i = 0; i < entries.length; ) {
    let j = i;
    let lo = entries[i]!.seconds;
    let hi = lo;
    while (!entries[i]!.std && j + 1 < entries.length && !entries[j + 1]!.std) {
      const s = entries[j + 1]!.seconds;
      if (Math.max(hi, s) / Math.min(lo, s) > 1.12) break;
      lo = Math.min(lo, s);
      hi = Math.max(hi, s);
      j++;
    }
    if (!entries[i]!.std) {
      const mean = entries.slice(i, j + 1).reduce((a, e) => a + e.seconds, 0) / (j - i + 1);
      for (let k = i; k <= j; k++) {
        entries[k]!.key = `t${shortDuration(mean)}`;
        entries[k]!.label = shortDuration(mean);
      }
    }
    i = j + 1;
  }

  const cutdown = cutdownTitle(entries);
  if (cutdown) return cutdown;

  // Sets: a recovery much longer than the usual one between reps starts a new set.
  let title: string | null = null;
  const gaps = entries.slice(1).map((e) => e.gapBefore ?? 0);
  if (gaps.length >= 3) {
    const m = median(gaps);
    const sets: Entry[][] = [[entries[0]!]];
    for (const e of entries.slice(1)) {
      const g = e.gapBefore ?? 0;
      if (g > m * 1.8 && g - m >= 30) sets.push([e]);
      else sets[sets.length - 1]!.push(e);
    }
    if (sets.length >= 2) {
      const sigs = sets.map((set) => describeGroups(set).join(', '));
      if (sigs.every((x) => x === sigs[0])) title = `${sets.length}(${sigs[0]})`;
    }
  }

  title ??= describeGroups(entries).join(', ');
  return title.length > MAX_TITLE ? null : title;
}
