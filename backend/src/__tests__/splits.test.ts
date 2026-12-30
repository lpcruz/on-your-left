import { signatureLine } from '../lib/signature.ts';
import { describe, it, expect } from 'vitest';
import { buildWorkoutTitle as title } from '../lib/title.ts';
import {
  buildSplitsBlock, formatSplit, formatChange, paceFlags, gradeAdjustedSeconds, paceLabel, classifyLaps, formatDuration, formatPace,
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
    expect(text).toBe('72, 71, 73, 72, 70, 69');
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
    expect(text).toBe('70, 2:30, 2:28');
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
    expect(text).toBe('60 @ 6:11/mi, 62 @ 6:10/mi');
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
  it('formatSplit uses bare seconds under 90, m:ss from 1:30', () => {
    expect([36, 59.6, 60, 67, 84, 89.4, 89.6, 90, 113, 1200].map(formatSplit))
      .toEqual(['36', '60', '60', '67', '84', '89', '1:30', '1:30', '1:53', '20:00']);
  });
  it('mixed distances and paces collapse to one comma-separated list of times', () => {
    const text = buildSplitsBlock([
      lap(200, 36), lap(210, 35), lap(600, 113), lap(600, 111), lap(400, 74), lap(400, 74), lap(400, 75),
    ]);
    expect(text).toBe('36, 35, 1:53, 1:51, 74, 74, 75');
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
    const text = buildSplitsBlock([lap(MI * 0.55, 165), lap(402, 72), lap(MI * 0.45, 130)])!;
    expect(text.split(', ')).toHaveLength(3);
    expect(text.split(', ').every((x) => x.includes('@'))).toBe(true);
  });
  it('a track workout with one stray non-standard lap stays times-only', () => {
    const text = buildSplitsBlock([lap(400, 72), lap(400, 71), lap(400, 73), lap(437, 80), lap(400, 72)])!;
    expect(text).toBe('72, 71, 73, 80, 72');
  });
  it('paceFlags: lone laps join their neighbours, but a real tempo never does', () => {
    const L = (std: boolean, seconds = 70) => ({ std: std ? { m: 400, label: '400m' } : null, seconds }) as never;
    const f = (...laps: unknown[]) => paceFlags(laps as never);
    expect(f(L(true), L(true), L(false), L(true), L(true))).toEqual([false, false, false, false, false]); // stray in a set
    expect(f(L(false), L(true), L(false))).toEqual([true, true, true]); // near-400 lap inside pace work → pace
    expect(f(L(true), L(true), L(true), L(false))).toEqual([false, false, false, false]); // stray at the end
    expect(f(L(true), L(true), L(false, 1200), L(true), L(true))).toEqual([false, false, true, false, false]); // tempo stays
    expect(f(L(true), L(false), L(false), L(false))).toEqual([true, true, true, true]); // lone rep before hill sprints
    expect(f(L(false, 1200))).toEqual([true]); // single-lap workout
    expect(f(L(true))).toEqual([false]);
  });
  it('mixes styles in one activity: track reps, then a tempo, then hill sprints', () => {
    const hill = (s: number) => lap(s * 4.1, s);
    const rec = lap(100, 120); // slow jog between efforts → recovery, excluded
    const text = buildSplitsBlock([
      lap(400, 72), rec, lap(400, 71), rec, lap(400, 73), rec, lap(400, 72), rec,
      lap(MI * 3.04, 1200), rec,
      hill(30), rec, hill(29), rec, hill(31),
    ])!;
    const parts = text.split(', ');
    expect(parts.slice(0, 4)).toEqual(['72', '71', '73', '72']); // track: times only
    expect(parts[4]).toBe('20:00 @ 6:35/mi'); // tempo keeps pace
    expect(parts.slice(5).every((x) => /^\d+ @ \d:\d\d\/mi$/.test(x))).toBe(true); // hill sprints
    expect(parts).toHaveLength(8);
  });
  it('lines with pace are recognised on re-run (no duplicate lines, no update loop)', () => {
    const line = '30 @ 5:10/mi, 29 @ 5:12/mi';
    const once = mergeIntoDescription('hi', line);
    expect(mergeIntoDescription(once, line)).toBe(once);
    expect(mergeIntoDescription(`hi\n30 @ 5:00/mi\nbye`, line)).toBe(`hi\n${line}\nbye`);
  });
});

describe('combined sessions: work vs recovery', () => {
  it('keeps a tempo that is slower than the track reps, but drops warm-up, jogs and cool-down', () => {
    const text = buildSplitsBlock([
      lap(MI * 2, 1080),                                   // warm-up, 9:00/mi
      lap(400, 72), lap(200, 90), lap(400, 71), lap(200, 90), lap(400, 73), lap(200, 90), // 3x400, jog 200s
      lap(MI * 3.04, 1200), lap(400, 150),                 // 20:00 tempo (6:35/mi), walk
      lap(MI, 560),                                        // 9:20 cool-down... slower than the tempo
    ]);
    expect(text).toBe('72, 71, 73, 20:00 @ 6:35/mi');
  });
  it('does not mistake a jog between walks for an effort', () => {
    const text = buildSplitsBlock([lap(400, 72), lap(200, 180), lap(200, 100), lap(200, 180), lap(400, 72), lap(400, 72)]);
    expect(text).toBe('72, 72, 72');
  });
});

describe('real session: 4x40s hill sprints at mile effort, then a cool-down', () => {
  // Laps from an actual Strava activity (distance derived from time / pace).
  const rows: [number, string][] = [
    [230, '8:53'], [41, '5:36'], [80, '9:58'], [40, '5:56'], [78, '10:13'],
    [43, '6:09'], [82, '11:52'], [41, '5:59'], [155, '19:13'], [601, '9:09'],
  ];
  const real = rows.map(([t, p]) => {
    const [m, s] = p.split(':').map(Number);
    return lap(((t / (m! * 60 + s!)) * MI), t);
  });
  it('keeps the four sprints with their pace and drops warm-up, downhill jogs, walk and cool-down', () => {
    expect(buildSplitsBlock(real)).toBe('41 @ 5:36/mi, 40 @ 5:56/mi, 43 @ 6:09/mi, 41 @ 5:59/mi');
  });
  it('a sprint that happens to cover 200m is still a timed rep, not a distance rep', () => {
    const roles = classifyLaps(real).filter((l) => l.role === 'work');
    expect(roles).toHaveLength(4);
    expect(roles.every((l) => l.std === null)).toBe(true);
  });
  it('the final sprint still counts when the watch stopped without a cool-down lap', () => {
    expect(buildSplitsBlock(real.slice(0, 8))?.split(', ')).toHaveLength(4);
  });
  it('a 400m set keeps its distance reps even with a stray lap', () => {
    expect(buildSplitsBlock([lap(400, 72), lap(400, 71), lap(400, 73), lap(437, 78), lap(400, 72)]))
      .toBe('72, 71, 73, 78, 72');
  });
});

describe('grade-adjusted pace (GAP)', () => {
  const secs = (p: string) => { const [m, s] = p.split(':').map(Number); return m! * 60 + s!; };

  it('Strava\'s own GAP for the four hill reps implies a believable 4-8% grade under our model', () => {
    // [raw pace, Strava GAP] from a real activity
    for (const [raw, gap] of [['5:36', '4:06'], ['5:56', '4:35'], ['6:09', '4:37'], ['5:59', '4:30']] as const) {
      let lo = 0, hi = 0.25;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (gradeAdjustedSeconds(secs(raw), mid)! > secs(gap)) lo = mid; else hi = mid;
      }
      expect(lo).toBeGreaterThan(0.04);
      expect(lo).toBeLessThan(0.08);
    }
  });
  it('a ~6% climb at 5:36/mi comes out near Strava\'s 4:06 GAP', () => {
    const gap = gradeAdjustedSeconds(secs('5:36'), 0.06)!;
    expect(Math.abs(gap - secs('4:06'))).toBeLessThan(8);
  });
  it('leaves flat and rolling laps alone, and never makes a climb slower', () => {
    expect(gradeAdjustedSeconds(336, 0)).toBeNull();
    expect(gradeAdjustedSeconds(336, 0.02)).toBeNull();
    for (const g of [0.03, 0.06, 0.1, 0.2, 0.6]) expect(gradeAdjustedSeconds(336, g)!).toBeLessThan(336);
  });
  it('labels adjusted paces "GAP" and leaves the rest as raw pace', () => {
    expect(paceLabel({ paceSeconds: 41, meters: 196, grade: 0 })).toBe('5:37/mi'); // 41s over 196m
    expect(paceLabel({ paceSeconds: 41, meters: 196, grade: 12 / 196 })).toMatch(/^\d:\d\d\/mi GAP$/);
  });
  it('hill sprints with elevation gain show GAP; without it they show raw pace', () => {
    const hills = (gain: number) => [30, 29, 31].flatMap((t, i) => [
      { distance: t * 4.1, elapsed_time: t, moving_time: t, total_elevation_gain: gain },
      ...(i < 2 ? [lap(100, 120)] : []),
    ]);
    const withGain = buildSplitsBlock(hills(8))!;
    expect(withGain.split(', ')).toHaveLength(3);
    expect(withGain.split(', ').every((x) => / @ \d:\d\d\/mi GAP$/.test(x))).toBe(true);
    expect(buildSplitsBlock(hills(0))).not.toContain('GAP');
  });
  it('a line with GAP is recognised on re-run (no duplicate, no update loop)', () => {
    const line = '41 @ 4:06/mi GAP, 40 @ 4:35/mi GAP';
    const once = mergeIntoDescription('hi', line);
    expect(mergeIntoDescription(once, line)).toBe(once);
    expect(mergeIntoDescription('hi\n41 @ 5:36/mi, 40 @ 5:56/mi\nbye', line)).toBe(`hi\n${line}\nbye`);
  });
});

describe('change from the previous rep', () => {
  it('formatChange: seconds under a minute, m:ss past it, arrows show the direction of the time', () => {
    expect([formatChange(1), formatChange(-2), formatChange(0), formatChange(59), formatChange(77), formatChange(-125)])
      .toEqual(['↑1s', '↓2s', '=', '↑59s', '↑1:17', '↓2:05']);
  });
  it('off by default; on, every rep after the first shows its change from the one before', () => {
    const laps = [lap(400, 72), lap(400, 74), lap(400, 73), lap(400, 73)];
    expect(buildSplitsBlock(laps)).toBe('72, 74, 73, 73');
    expect(buildSplitsBlock(laps, { showChanges: true })).toBe('72, 74 (↑2s), 73 (↓1s), 73 (=)');
  });
  it('sub-minute reps: "36, 37 (↑1s)"', () => {
    const hills = [30, 31, 29].flatMap((t, i) => [{ distance: t * 4.1, elapsed_time: t, moving_time: t }, ...(i < 2 ? [lap(100, 120)] : [])]);
    expect(buildSplitsBlock(hills, { showChanges: true })!.replace(/ @ \d:\d\d\/mi/g, '')).toBe('30, 31 (↑1s), 29 (↓2s)');
  });
  it('carries the change before the pace on pace work', () => {
    const t = [{ distance: 123, elapsed_time: 30, moving_time: 30 }, lap(100, 120), { distance: 127, elapsed_time: 31, moving_time: 31 }, lap(100, 120), { distance: 119, elapsed_time: 29, moving_time: 29 }];
    expect(buildSplitsBlock(t, { showChanges: true })).toMatch(/^30 @ \d:\d\d\/mi, 31 \(↑1s\) @ \d:\d\d\/mi, 29 \(↓2s\) @ \d:\d\d\/mi$/);
  });
  it('never compares unlike laps (a ladder, or a tempo after track reps)', () => {
    const ladder = buildSplitsBlock([lap(400, 72), lap(100, 120), lap(800, 150), lap(100, 120), lap(1200, 230)], { showChanges: true })!;
    expect(ladder).not.toMatch(/[↑↓=]/);
    const mixed = buildSplitsBlock([lap(400, 72), lap(100, 120), lap(400, 71), lap(100, 120), lap(MI * 3.04, 1200), lap(100, 150), lap(MI, 560)], { showChanges: true })!;
    expect(mixed.split(', ')[1]).toBe('71 (↓1s)');
    expect(mixed.split(', ')[2]).not.toMatch(/[↑↓=]/);
  });
  it('lines with changes are recognised on re-run (no duplicates, no update loop)', () => {
    const line = '36, 37 (↑1s), 1:53 (↑1:16), 35 (↓2s) @ 4:05/mi GAP, 36 (=)';
    const once = mergeIntoDescription('hi', line);
    expect(mergeIntoDescription(once, line)).toBe(once);
    expect(mergeIntoDescription('hi\n36, 37\nbye', line)).toBe(`hi\n${line}\nbye`);
  });
});

describe('stray slivers (GPS remainder / double lap press)', () => {
  // 5 x mile: warm-up, five 6:0x miles with jogs, cool-down, then a 2-second sliver when the watch stopped
  const fiveMiles = [lap(MI * 2, 1080), ...[367, 369, 371, 369, 357].flatMap((t) => [lap(MI, t), lap(400, 170)]), lap(MI, 560)];
  it('ignores a 2-second leftover lap after the last rep', () => {
    const withSliver = [...fiveMiles.slice(0, 11), lap(14, 2)]; // ends on the 5th mile, then the sliver
    expect(buildSplitsBlock(withSliver)).toBe('6:07, 6:09, 6:11, 6:09, 5:57');
  });
  it('ignores one anywhere, including a double press between reps', () => {
    const laps = [lap(MI, 367), lap(3, 1), lap(MI, 369), lap(400, 170), lap(MI, 371)];
    expect(buildSplitsBlock(laps)).toBe('6:07, 6:09, 6:11');
  });
  it('still counts genuinely short efforts (100m sprint, 12s)', () => {
    expect(buildSplitsBlock([lap(100, 13), lap(300, 120), lap(100, 12), lap(300, 120), lap(100, 13)])).toBe('13, 12, 13');
  });
  it('a lone sliver leaves nothing to report', () => {
    expect(buildSplitsBlock([lap(14, 2)])).toBeNull();
  });
});

describe('GPS-sloppy distances: 2x200, 1x800, 4x300', () => {
  // Distances as a watch really reads them: first 200 starts late (a long 214m), 300s read ~310m
  const session = () => [
    lap(1609, 480),                                   // warm-up
    lap(214, 36), lap(150, 90), lap(201, 37), lap(150, 90),
    lap(812, 148), lap(150, 120),
    lap(294, 53), lap(150, 90), lap(310, 53), lap(150, 90), lap(310, 53), lap(150, 90), lap(310, 53),
    lap(MI, 640),                                     // cool-down
  ];
  it('treats all of them as track reps: times only, no pace', () => {
    expect(buildSplitsBlock(session())).toBe('36, 37, 2:28, 53, 53, 53, 53');
  });
  it('titles it like the athlete would', () => {
    expect(title(session())).toBe('2x200, 1x800, 4x300');
  });
  it('300m reps read as 310m or 294m still match 300m', () => {
    expect(matchStandardDistance(310)?.label).toBe('300m');
    expect(matchStandardDistance(294)?.label).toBe('300m');
    expect(matchStandardDistance(450)).toBeNull();
  });
  it('does not pull a hill-sprint set onto a standard distance', () => {
    const hill = (s: number, d: number) => lap(d, s);
    const text = buildSplitsBlock([hill(41, 196), lap(215, 80), hill(40, 181), lap(205, 78), hill(43, 188), lap(185, 82), hill(41, 184)])!;
    expect(text.split(', ').every((x) => x.includes('@'))).toBe(true);
  });
});

describe('fartlek: timed efforts that land near standard distances', () => {
  const jog = lap(110, 70);
  const pyramid = [lap(418, 91), jog, lap(482, 105), jog, lap(542, 120), jog, lap(541, 120), jog, lap(481, 105), jog, lap(424, 91)];
  it('every effort shows pace (none are treated as 400m / 500m reps)', () => {
    const text = buildSplitsBlock([lap(1600, 540), lap(MI * 3.308, 1201), jog, ...pyramid, lap(MI, 600)])!;
    const parts = text.split(', ');
    expect(parts).toHaveLength(7);
    expect(parts.every((x) => x.includes(' @ '))).toBe(true);
    expect(parts[0]).toMatch(/^20:01 @ 6:03\/mi/);
  });
  it('classifyLaps clears the distance on the whole run', () => {
    const work = classifyLaps(pyramid).filter((l) => l.role === 'work');
    expect(work).toHaveLength(6);
    expect(work.every((l) => l.std === null)).toBe(true);
  });
  it('same-time reps (4x300 in 60s) stay distance reps: one distinct time is not a fartlek', () => {
    const text = buildSplitsBlock([lap(310, 60), jog, lap(309, 60), jog, lap(311, 61), jog, lap(310, 60)])!;
    expect(text).toBe('60, 60, 61, 60');
  });
});

describe('mergeIntoDescription', () => {
  const line = '72, 71';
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
      '20:00 @ 6:35/mi', '400m 1:10 | 800m 2:30, 2:28', '1:00 @ 6:11/mi, 1:02 @ 6:10/mi', '400m 1:12, 1:11 …', '72, 71 …', '84, 1:30, 67 (↑3s)']) {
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
    expect(buildSplitsBlock(laps)).toBe('72, 72, 72, 72');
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

describe('signature line', () => {
  const sig = 'find your pahina - https://app.example.com/?ref=strava';
  const line = '72, 71';
  const gap = '\n\n\n';

  it('is the very last thing, after a gap of blank lines', () => {
    expect(mergeIntoDescription('felt good', line, sig)).toBe(`felt good\n\n${line}${gap}${sig}`);
    expect(mergeIntoDescription('', line, sig)).toBe(`${line}${gap}${sig}`);
  });

  it('stays last when the athlete wrote more text after the splits', () => {
    expect(mergeIntoDescription(`${line}\n\nsee you out there`, '70, 71', sig)).toBe(`70, 71\n\nsee you out there${gap}${sig}`);
  });

  it('moves to the end if the athlete added text below an old signature', () => {
    const edited = `${line}${gap}${sig}\n\nP.S. rain!`;
    expect(mergeIntoDescription(edited, line, sig)).toBe(`${line}\n\nP.S. rain!${gap}${sig}`);
  });

  it('is idempotent: merging our own output changes nothing (no webhook echo loop)', () => {
    const once = mergeIntoDescription('felt good', line, sig);
    expect(mergeIntoDescription(once, line, sig)).toBe(once);
  });

  it('is removed, with its blank lines, when the toggle goes off', () => {
    const on = mergeIntoDescription('felt good\n\nsee you out there', line, sig);
    expect(mergeIntoDescription(on, line)).toBe(mergeIntoDescription('felt good\n\nsee you out there', line));
    expect(mergeIntoDescription(on, line)).not.toContain('Project Pahina');
    expect(mergeIntoDescription(on, line).endsWith('\n')).toBe(false);
  });

  it('replaces a signature carrying a different address', () => {
    const added = mergeIntoDescription(`felt good\n\n${line}`, line, sig);
    const moved = mergeIntoDescription(added, '70, 71', 'find your pahina - https://new.example.org/?ref=strava');
    expect(moved).toBe(`felt good\n\n70, 71${gap}find your pahina - https://new.example.org/?ref=strava`);
  });

  it('works on the older formats too', () => {
    expect(mergeIntoDescription('hi\n1:12, 1:11', line, sig)).toBe(`hi\n${line}${gap}${sig}`);
  });
});

describe('signatureLine', () => {
  it('is the app address tagged with ?ref=strava, and only for https', () => {
    expect(signatureLine('https://pahina.herokuapp.com')).toBe('find your pahina - https://pahina.herokuapp.com/?ref=strava');
    expect(signatureLine('https://pahina.herokuapp.com/#x')).toBe('find your pahina - https://pahina.herokuapp.com/?ref=strava');
    expect(signatureLine('http://localhost:5173')).toBeNull();
    expect(signatureLine('nonsense')).toBeNull();
    expect(signatureLine('')).toBeNull();
  });
});

describe('whole-minute timed reps that land on a standard distance', () => {
  // ~1000m in 4:00 is 6:26/mi: a steady runner's 4 minutes keeps landing on the same distance
  const set = (work: [number, number][]) => [
    lap(MI, 600), // warm-up
    ...work.flatMap(([m, s], i) => [lap(m, s), ...(i < work.length - 1 ? [lap(250, 120)] : [])]),
    lap(MI, 620), // cool-down
  ];

  it('4:00 reps show pace even though they all cover ~1000m', () => {
    const laps = set([[1002, 240], [998, 240], [1005, 241], [1001, 239], [999, 240]]);
    const text = buildSplitsBlock(laps)!;
    expect(text.split(', ')).toHaveLength(5);
    expect(text.split(', ').every((t) => t.includes(' @ '))).toBe(true);
    expect(title(laps)).toBe('5x4min on/2min off');
  });

  it('with change arrows on, the reps carry pace (not just 4:00, 4:00 (=))', () => {
    const laps = set([[1002, 240], [998, 240], [1005, 241], [1001, 239], [999, 240]]);
    const parts = buildSplitsBlock(laps, { showChanges: true })!.split(', ');
    expect(parts[0]).toMatch(/^4:00 @ \d:\d\d\/mi$/);
    expect(parts[1]).toMatch(/^4:00 \(=\) @ \d:\d\d\/mi$/);
  });

  it('1000m reps with ordinary, uneven times are still times only', () => {
    const laps = set([[1002, 210], [998, 208], [1005, 211], [1001, 209]]);
    const text = buildSplitsBlock(laps)!;
    expect(text).not.toContain('@');
    expect(title(laps)).toBe('4x1000');
  });

  it('a set of 1:00 quarters is not mistaken for timed minutes', () => {
    const laps = set([[400, 60], [401, 60], [399, 61], [400, 59]]);
    expect(buildSplitsBlock(laps)).not.toContain('@');
  });
});
