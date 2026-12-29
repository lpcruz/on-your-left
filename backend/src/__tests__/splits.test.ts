import { describe, it, expect } from 'vitest';
import {
  buildSplitsBlock, formatSplit, isTrackWorkout, classifyLaps, formatDuration, formatPace,
  isWorkoutRun, matchStandardDistance, mergeIntoDescription,
} from '../lib/splits.ts';

const MI = 1609.344;
const lap = (distance: number, elapsed_time: number, moving_time = elapsed_time) => ({ distance, elapsed_time, moving_time });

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
    expect(matchStandardDistance(395)?.label).toBe('400m');
    expect(matchStandardDistance(1609)?.label).toBe('1 mi');
    expect(matchStandardDistance(1598)?.label).toBe('1600m');
    expect(matchStandardDistance(450)).toBeNull();
  });
});

describe('interval workout', () => {
  const text = buildSplitsBlock(intervals());
  it('has no emoji or label and is one line of times grouped by distance', () => {
    expect(text).toBe('1:12, 1:11, 1:13, 1:12, 1:10, 1:09');
    expect(text).not.toContain('\n');
    expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
  });
  it('leaves out warm-up, cool-down and recovery laps', () => {
    expect(text).not.toMatch(/200m|8:00|9:20|rec|rest/);
  });
});

describe('ladder', () => {
  it('separates groups with |', () => {
    const text = buildSplitsBlock([lap(400, 70), lap(200, 90), lap(800, 150), lap(200, 90), lap(800, 148), lap(200, 90), lap(MI, 560)]);
    expect(text).toBe('1:10, 2:30, 2:28');
    expect(text).not.toContain('|');
  });
});

describe('time-based tempo', () => {
  it('shows time @ average mile pace', () => {
    expect(buildSplitsBlock([lap(MI * 1.5, 720), lap(MI * 3.04, 1200), lap(MI, 600)])).toBe('20:00 @ 6:35/mi');
  });
  it('works when warm-up/cool-down were recorded separately (single lap)', () => {
    expect(buildSplitsBlock([lap(MI * 3.04, 1200)])).toBe('20:00 @ 6:35/mi');
  });
  it('still reads as time-based when distance lands near a standard (5k)', () => {
    expect(buildSplitsBlock([lap(MI, 560), lap(5000, 1200), lap(MI, 600)])).toBe('20:00 @ 6:26/mi');
  });
});

describe('fartlek / hill sprints at non-standard distances', () => {
  it('lists each lap as time @ pace', () => {
    const text = buildSplitsBlock([lap(MI, 600), lap(260, 60), lap(300, 150), lap(270, 62), lap(300, 150), lap(MI, 620)]);
    expect(text).toBe('1:00 @ 6:11/mi, 1:02 @ 6:10/mi');
  });
});

describe('edge cases', () => {
  it('returns null when there are no usable laps', () => {
    expect(buildSplitsBlock(undefined)).toBeNull();
    expect(buildSplitsBlock([lap(0, 0)])).toBeNull();
  });
  it('treats similar-pace laps as all work', () => {
    const laps = classifyLaps([lap(MI, 420), lap(MI, 425), lap(MI, 418), lap(MI, 430)]);
    expect(laps.every((l) => l.role === 'work')).toBe(true);
  });
  it('stays under the length cap and ends cleanly', () => {
    const text = buildSplitsBlock(Array.from({ length: 800 }, () => lap(400, 70)));
    expect(text?.length).toBeDefined();
    expect(text!.length).toBeLessThanOrEqual(1810);
    expect(text!.endsWith(' …')).toBe(true);
  });
});

describe('flat splits line', () => {
  it('formatSplit uses bare seconds under a minute, m:ss after', () => {
    expect([formatSplit(36), formatSplit(59.6), formatSplit(60), formatSplit(113), formatSplit(1200)])
      .toEqual(['36', '1:00', '1:00', '1:53', '20:00']);
  });
  it('mixed distances and paces collapse to one comma-separated list of times', () => {
    const text = buildSplitsBlock([
      lap(200, 36), lap(210, 35), lap(600, 113), lap(600, 111), lap(400, 74), lap(400, 74), lap(400, 75),
    ]);
    expect(text).toBe('36, 35, 1:53, 1:51, 1:14, 1:14, 1:15');
    expect(text).not.toMatch(/[|@]|\d+m\b/); // a track session: times only
  });
});

describe('track vs pace workouts', () => {
  const hill = (s: number) => lap(s * 4.1, s); // ~6:30/mi; 120-130m, nowhere near a standard rep distance
  it('hill sprints are pace-based: sub-minute times keep their pace', () => {
    const text = buildSplitsBlock([hill(30), lap(120, 100), hill(29), lap(120, 100), hill(31)]);
    expect(text).toMatch(/^30 @ \d:\d\d\/mi, 29 @ \d:\d\d\/mi, 31 @ \d:\d\d\/mi$/);
  });
  it('a fartlek lap that lands near 400m keeps its pace (decided per workout)', () => {
    const text = buildSplitsBlock([lap(MI * 0.6, 180), lap(402, 72), lap(MI * 0.45, 130)])!;
    expect(text.split(', ')).toHaveLength(3);
    expect(text.split(', ').every((x) => x.includes('@'))).toBe(true);
  });
  it('a track workout with one stray non-standard lap stays times-only', () => {
    const text = buildSplitsBlock([lap(400, 72), lap(400, 71), lap(400, 73), lap(437, 80), lap(400, 72)])!;
    expect(text).toBe('1:12, 1:11, 1:13, 1:20, 1:12');
  });
  it('isTrackWorkout needs a strict majority of standard distances', () => {
    const work = (stds: boolean[]) => stds.map((x) => ({ std: x ? { m: 400, label: '400m' } : null })) as never;
    expect(isTrackWorkout(work([true, true, false]))).toBe(true);
    expect(isTrackWorkout(work([true, false]))).toBe(false);
  });
  it('lines with pace are recognised on re-run (no duplicate lines, no update loop)', () => {
    const line = '30 @ 5:10/mi, 29 @ 5:12/mi';
    const once = mergeIntoDescription('hi', line);
    expect(mergeIntoDescription(once, line)).toBe(once);
    expect(mergeIntoDescription(`hi\n30 @ 5:00/mi\nbye`, line)).toBe(`hi\n${line}\nbye`);
  });
});

describe('mergeIntoDescription', () => {
  const line = '1:12, 1:11';
  it('appends after existing text', () => {
    expect(mergeIntoDescription('felt great', line)).toBe(`felt great\n\n${line}`);
  });
  it('uses just the line for an empty description', () => {
    expect(mergeIntoDescription(null, line)).toBe(line);
  });
  it('replaces a previous line in place, keeping user text on both sides', () => {
    const old = 'before\n1:20\nafter $& text';
    expect(mergeIntoDescription(old, line)).toBe(`before\n${line}\nafter $& text`);
  });
  it('replaces the old multi-line block from earlier versions', () => {
    const old = 'hi\n\n⏱ WORKOUT SPLITS\n1. 400m · 1:12\n— auto-posted by On Your Left\nbye';
    expect(mergeIntoDescription(old, line)).toBe(`hi\n\n${line}\nbye`);
  });
  it('only matches lines that are purely our numbers', () => {
    for (const mine of ['7:30, 7:15, 7:00', '36, 35, 1:53, 1:51', '36', '20:00', '1:12, 1:11 …',
      // lines written by earlier versions
      '20:00 @ 6:35/mi', '400m 1:10 | 800m 2:30, 2:28', '1:00 @ 6:11/mi, 1:02 @ 6:10/mi', '400m 1:12, 1:11 …']) {
      expect(mergeIntoDescription(`hi\n${mine}\nbye`, line)).toBe(`hi\n${line}\nbye`);
    }
    for (const theirs of ['Felt great, 7:30 pace', 'Ran 6:30 / mile', 'Splits: 7:30, 7:15', 'Hit 5k in 20:00!', 'rec 1:30', 'Week 12', '2024 plan', '36 reps of fun']) {
      expect(mergeIntoDescription(theirs, line)).toBe(`${theirs}\n\n${line}`);
    }
  });
  it('is idempotent', () => {
    const once = mergeIntoDescription('hi', line);
    expect(mergeIntoDescription(once, line)).toBe(once);
  });
});

describe('cutdown / progression', () => {
  const miles = (paces: number[]) => paces.map((t) => lap(MI, t));
  it('keeps every mile, including slow early ones (not treated as warm-up)', () => {
    expect(buildSplitsBlock(miles([480, 450, 425, 405, 385, 370, 360])))
      .toBe('8:00, 7:30, 7:05, 6:45, 6:25, 6:10, 6:00');
  });
  it('drops the tiny GPS remainder after the last autolap', () => {
    expect(buildSplitsBlock([...miles([450, 420, 390]), lap(30, 10)])).toBe('7:30, 7:00, 6:30');
  });
  it('still drops recoveries on equal-distance on/off intervals', () => {
    const laps = Array.from({ length: 8 }, (_, i) => (i % 2 ? lap(400, 120) : lap(400, 72)));
    expect(buildSplitsBlock(laps)).toBe('1:12, 1:12, 1:12, 1:12');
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
