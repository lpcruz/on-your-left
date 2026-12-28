import { describe, it, expect } from 'vitest';
import {
  buildSplitsBlock, classifyLaps, formatDuration, formatPace,
  isWorkoutRun, matchStandardDistance, mergeIntoDescription, START_MARKER, END_MARKER,
} from '../lib/splits.js';

const MI = 1609.344;
const lap = (distance, elapsed_time, moving_time = elapsed_time) => ({ distance, elapsed_time, moving_time });

// 2mi warm-up, 6×400 w/ jog recoveries, 1mi cool-down
const intervals = () => [
  lap(MI * 2, 960),
  ...[72, 71, 73, 72, 70, 69].flatMap((t, i) => [
    lap(401 + i, t),
    lap(200, 90),
  ]).slice(0, -1),
  lap(MI, 560),
];

describe('formatting', () => {
  it('formats durations', () => {
    expect(formatDuration(72)).toBe('1:12');
    expect(formatDuration(1200)).toBe('20:00');
    expect(formatDuration(3725)).toBe('1:02:05');
  });
  it('formats pace per mile', () => {
    expect(formatPace(72, 400)).toBe('4:50');
    expect(formatPace(1200, 3.04 * MI)).toBe('6:35');
    expect(formatPace(60, 0)).toBeNull();
  });
  it('matches standard distances within GPS tolerance', () => {
    expect(matchStandardDistance(395).label).toBe('400m');
    expect(matchStandardDistance(1609).label).toBe('1 mi');
    expect(matchStandardDistance(1598).label).toBe('1600m');
    expect(matchStandardDistance(450)).toBeNull();
  });
});

describe('interval workout', () => {
  const text = buildSplitsBlock(intervals());
  it('labels reps with distance and time', () => {
    expect(text).toContain('1. 400m · 1:12 (4:49/mi)');
    expect(text).toContain('6. 400m · 1:09');
  });
  it('labels warm-up, cool-down, rest', () => {
    expect(text).toContain('Warm-up: 16:00 · 2.00 mi · 8:00/mi');
    expect(text).toContain('Cool-down: 9:20');
    expect(text).toContain('↳ rest 1:30');
  });
  it('summarises repeated reps', () => {
    expect(text).toContain('6×400m: avg 1:11 · fastest 1:09 · slowest 1:13');
  });
  it('is wrapped in markers', () => {
    expect(text.startsWith(START_MARKER)).toBe(true);
    expect(text.endsWith(END_MARKER)).toBe(true);
  });
});

describe('time-based tempo', () => {
  it('shows time, distance and avg mile pace', () => {
    const text = buildSplitsBlock([lap(MI * 1.5, 720), lap(MI * 3.04, 1200), lap(MI, 600)]);
    expect(text).toContain('1. 20:00 · 3.04 mi · 6:35/mi');
    expect(text).toContain('Warm-up: 12:00');
    expect(text).toContain('Cool-down: 10:00');
    expect(text).not.toContain('×');
  });
});

describe('tempo that lands near a standard distance', () => {
  it('still reads as a time-based lap when duration is a whole number of minutes', () => {
    const text = buildSplitsBlock([lap(MI, 560), lap(5000, 1200), lap(MI, 600)]);
    expect(text).toContain('1. 20:00 · 3.11 mi · 6:26/mi');
  });
});

describe('hill sprints', () => {
  it('uses lap pace for non-standard distances', () => {
    const laps = [lap(MI, 600)];
    for (let i = 0; i < 6; i++) laps.push(lap(150 + i, 28), lap(300, 150));
    laps.push(lap(MI, 620));
    const text = buildSplitsBlock(laps);
    expect(text).toMatch(/1\. 150m · 0:28 \(\d:\d\d\/mi\)/);
  });
});

describe('edge cases', () => {
  it('returns null for <2 usable laps', () => {
    expect(buildSplitsBlock([lap(5000, 1500)])).toBeNull();
    expect(buildSplitsBlock(undefined)).toBeNull();
    expect(buildSplitsBlock([lap(0, 0), lap(400, 70)])).toBeNull();
  });
  it('does not label anything warm-up when all laps are similar pace', () => {
    const laps = classifyLaps([lap(MI, 420), lap(MI, 425), lap(MI, 418), lap(MI, 430)]);
    expect(laps.every((l) => l.role === 'work')).toBe(true);
  });
  it('stays under the length cap for huge lap counts', () => {
    const laps = Array.from({ length: 200 }, (_, i) => lap(i % 2 ? 200 : 400, i % 2 ? 90 : 70));
    expect(buildSplitsBlock(laps).length).toBeLessThanOrEqual(1900);
  });
});

describe('mergeIntoDescription', () => {
  const block = `${START_MARKER}\nnew\n${END_MARKER}`;
  it('appends after existing text', () => {
    expect(mergeIntoDescription('felt great', block)).toBe(`felt great\n\n${block}`);
  });
  it('uses just the block for empty description', () => {
    expect(mergeIntoDescription(null, block)).toBe(block);
  });
  it('replaces a previous block in place, keeping user text on both sides', () => {
    const old = `before\n\n${START_MARKER}\nold\n${END_MARKER}\n\nafter $& text`;
    expect(mergeIntoDescription(old, block)).toBe(`before\n\n${block}\n\nafter $& text`);
  });
  it('is idempotent', () => {
    const once = mergeIntoDescription('hi', block);
    expect(mergeIntoDescription(once, block)).toBe(once);
  });
});

describe('isWorkoutRun', () => {
  it('accepts Strava workout_type 3 runs', () => {
    expect(isWorkoutRun({ type: 'Run', workout_type: 3, name: 'Morning Run' })).toBe(true);
  });
  it('accepts "workout" in the title', () => {
    expect(isWorkoutRun({ sport_type: 'Run', workout_type: 0, name: 'Tuesday workout' })).toBe(true);
  });
  it('rejects plain runs, races, and non-runs', () => {
    expect(isWorkoutRun({ type: 'Run', workout_type: 0, name: 'Easy' })).toBe(false);
    expect(isWorkoutRun({ type: 'Run', workout_type: 1, name: 'Race' })).toBe(false);
    expect(isWorkoutRun({ type: 'Ride', workout_type: 3, name: 'Workout' })).toBe(false);
  });
});
