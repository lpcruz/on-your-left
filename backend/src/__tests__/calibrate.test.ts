import { describe, it, expect } from 'vitest';
import { calibrateLaps, calibrateRep, needsCalibration, timeAtDistance } from '../lib/calibrate.ts';
import type { Streams } from '../types.ts';

/** 1 Hz streams: jog at 3 m/s, then `distance` metres at `pace` m/s, then jog again. */
function session(effortMeters: number, pace: number, jogBefore = 20, jogAfter = 40): Streams & { effortStart: number; effortEnd: number } {
  const time: number[] = [];
  const distance: number[] = [];
  let d = 0;
  let t = 0;
  const push = () => { time.push(t); distance.push(d); };
  push();
  for (let i = 0; i < jogBefore; i++) { t++; d += 3; push(); }
  const effortStart = time.length - 1;
  const effortSeconds = effortMeters / pace;
  const steps = Math.ceil(effortSeconds);
  for (let i = 0; i < steps; i++) { t++; d += Math.min(pace, effortMeters - (d - distance[effortStart]!)); push(); }
  const effortEnd = time.length - 1;
  for (let i = 0; i < jogAfter; i++) { t++; d += 3; push(); }
  return { time, distance, effortStart, effortEnd };
}

describe('timeAtDistance', () => {
  it('interpolates between samples', () => {
    const s = { time: [0, 1, 2], distance: [0, 10, 30] };
    expect(timeAtDistance(s, 5)).toBe(0.5);
    expect(timeAtDistance(s, 20)).toBe(1.5);
    expect(timeAtDistance(s, 99)).toBeNull();
  });
});

describe('calibrateRep', () => {
  // 400m at 6 m/s is 66.7s; the athlete hits lap late/early around it
  const s = session(400, 6);

  it('a perfectly lapped rep comes back ~true', () => {
    const c = calibrateRep(s, s.effortStart, s.effortEnd, 400)!;
    expect(c.confidence).toBe('high');
    expect(c.seconds).toBeGreaterThan(65.7);
    expect(c.seconds).toBeLessThan(67.7);
  });

  it('lap hit 5s late: lap covers only ~370m, but the true 400m time is recovered', () => {
    const lateStart = s.effortStart + 5; // missed the first 30m
    const lapMeters = s.distance[s.effortEnd]! - s.distance[lateStart]!;
    expect(lapMeters).toBeLessThan(375); // the raw lap really is short
    const c = calibrateRep(s, lateStart, s.effortEnd + 3, 400)!;
    expect(c.confidence).toBe('high');
    expect(Math.abs(c.seconds - 400 / 6)).toBeLessThan(1.5);
  });

  it('lap ended 6s late (lap covers a jog past the line): still ~true', () => {
    const c = calibrateRep(s, s.effortStart, s.effortEnd + 6, 400)!;
    expect(Math.abs(c.seconds - 400 / 6)).toBeLessThan(1.5);
  });

  it('works when the lap was hit both early and late', () => {
    const c = calibrateRep(s, s.effortStart + 4, s.effortEnd + 5, 400)!;
    expect(Math.abs(c.seconds - 400 / 6)).toBeLessThan(1.5);
  });

  it('returns null when the effort was genuinely shorter than the rep', () => {
    const short = session(350, 6);
    expect(calibrateRep(short, short.effortStart, short.effortEnd, 400)).toBeNull();
  });

  it('steady pace over a too-long effort is still trustworthy (both anchors agree)', () => {
    const long = session(450, 6);
    const c = calibrateRep(long, long.effortStart, long.effortEnd, 400)!;
    expect(c.confidence).toBe('high');
    expect(Math.abs(c.seconds - 400 / 6)).toBeLessThan(1.5);
    expect(c.effortMeters).toBeGreaterThan(440);
  });

  it('flags low confidence when pace changes over the extra distance (we cannot tell which edge was sloppy)', () => {
    // 50m at 5 m/s, then 400m at 6 m/s: timing the first 400m (68.3s) vs the last 400m (66.7s) disagree
    const time: number[] = [];
    const distance: number[] = [];
    let t = 0;
    let d = 0;
    const push = () => { time.push(t); distance.push(d); };
    push();
    for (let i = 0; i < 20; i++) { t++; d += 3; push(); }
    const start = time.length - 1;
    for (let i = 0; i < 10; i++) { t++; d += 5; push(); }
    for (let i = 0; i < 67; i++) { t++; d += 6; push(); }
    const end = time.length - 1;
    for (let i = 0; i < 40; i++) { t++; d += 3; push(); }
    const c = calibrateRep({ time, distance }, start, end, 400)!;
    expect(c.confidence).toBe('low');
    expect(c.startAnchored).toBeGreaterThan(c.endAnchored + 1);
  });

  it('rejects empty, mismatched or stationary data', () => {
    expect(calibrateRep({ time: [], distance: [] }, 0, 1, 400)).toBeNull();
    const still = { time: Array.from({ length: 60 }, (_, i) => i), distance: Array(60).fill(0) };
    expect(calibrateRep(still, 10, 50, 400)).toBeNull();
  });
});

describe('calibrateLaps', () => {
  const s = session(400, 6);
  const trueTime = Math.round(400 / 6);
  const lateStart = s.effortStart + 5;
  const sloppy = { distance: s.distance[s.effortEnd + 3]! - s.distance[lateStart]!, elapsed_time: s.effortEnd + 3 - lateStart, moving_time: s.effortEnd + 3 - lateStart, start_index: lateStart, end_index: s.effortEnd + 3 };

  it('restates a late-lapped rep as exactly the standard distance in its true time', () => {
    expect(needsCalibration([sloppy])).toBe(true);
    const [fixed] = calibrateLaps([sloppy], s);
    expect(fixed!.distance).toBe(400);
    expect(Math.abs(fixed!.elapsed_time! - trueTime)).toBeLessThanOrEqual(1);
    expect(sloppy.distance).toBeLessThan(400); // input untouched
  });

  it('leaves well-lapped reps, timed efforts, long laps and laps without indices alone', () => {
    const good = { distance: 400, elapsed_time: 67, moving_time: 67, start_index: s.effortStart, end_index: s.effortEnd };
    expect(needsCalibration([good])).toBe(false);
    expect(needsCalibration([{ ...sloppy, elapsed_time: 90 }])).toBe(false);
    expect(needsCalibration([{ ...sloppy, distance: 1500, elapsed_time: 400 }])).toBe(false);
    expect(needsCalibration([{ ...sloppy, start_index: undefined }])).toBe(false);
    expect(calibrateLaps([good], s)).toEqual([good]);
  });

  it('keeps the lap as is when the correction is large or confidence is low', () => {
    const wrong = { ...sloppy, elapsed_time: 30 }; // claims 30s; the stream says ~67s
    expect(calibrateLaps([wrong], s)).toEqual([wrong]);
  });
});
