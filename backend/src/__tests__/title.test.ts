import { describe, it, expect } from 'vitest';
import { buildWorkoutTitle as title, isGenericTitle } from '../lib/title.ts';

const MI = 1609.344;
const lap = (distance: number, elapsed_time: number) => ({ distance, elapsed_time, moving_time: elapsed_time });
const set = (n: number, rep = 400, t = 72) =>
  Array.from({ length: n }).flatMap(() => [lap(rep, t), lap(200, 90)]).slice(0, -1);

describe('buildWorkoutTitle', () => {
  it('straight reps → 8x400', () => {
    expect(title([lap(MI, 560), ...set(8), lap(MI, 560)])).toBe('8x400');
  });

  it('identical sets separated by longer recoveries → 3(4x400)', () => {
    const laps = [lap(MI * 2, 960), ...set(4), lap(200, 200), ...set(4), lap(200, 200), ...set(4), lap(MI, 560)];
    expect(title(laps)).toBe('3(4x400)');
  });

  it('mixed distances → 2x200, 1x800', () => {
    const laps = [lap(200, 35), lap(200, 90), lap(200, 35), lap(200, 90), lap(800, 150), lap(200, 90), lap(MI, 560)];
    expect(title(laps)).toBe('2x200, 1x800');
  });

  it('single long time-based lap → 20min tempo', () => {
    expect(title([lap(MI * 1.5, 720), lap(MI * 3.04, 1200), lap(MI, 600)])).toBe('20min tempo');
  });

  it('tempo recorded alone (warm-up/cool-down separate)', () => {
    expect(title([lap(MI * 3.04, 1200)])).toBe('20min tempo');
  });

  it('tempo from a manual lap press gets close-enough minutes', () => {
    expect(title([lap(MI * 3.3, 1207)])).toBe('20min tempo');
  });

  it('timed reps (hill sprints) → 6x30s', () => {
    const laps = [lap(MI, 600), ...[0, 1, 2, 3, 4, 5].flatMap((i) => [lap(260, 29 + (i % 3)), lap(300, 150)]).slice(0, -1), lap(MI, 620)];
    expect(title(laps)).toBe('6x30s');
  });

  it('mile repeats use mi', () => {
    expect(title([lap(MI, 330), lap(400, 120), lap(MI, 328), lap(400, 120), lap(MI, 331)])).toBe('3x1mi');
  });

  it('returns null with nothing usable, or when too long', () => {
    expect(title(undefined)).toBeNull();
    expect(title([lap(0, 0)])).toBeNull();
    const messy = Array.from({ length: 40 }, (_, i) => lap(100 + ((i * 53) % 700), 20 + ((i * 97) % 300)));
    expect(title(messy)).toBeNull();
  });
});

describe('stray slivers', () => {
  it('5 x mile with a 2-second leftover lap → 5x1mi, not "5x1mi, 1x0s"', () => {
    const rep = (s: number) => [lap(MI, s), lap(400, 170)];
    const laps = [lap(MI * 2, 1080), ...[367, 369, 371, 369].flatMap(rep), lap(MI, 357), lap(14, 2)];
    expect(title(laps)).toBe('5x1mi');
  });
});

describe('timed reps', () => {
  const MIL = 1609.344;
  it('real hill session (41s, 40s, 43s, 41s reps; one lands on 196m) → 4x40s, cool-down ignored', () => {
    const rows: [number, string][] = [
      [230, '8:53'], [41, '5:36'], [80, '9:58'], [40, '5:56'], [78, '10:13'],
      [43, '6:09'], [82, '11:52'], [41, '5:59'], [155, '19:13'], [601, '9:09'],
    ];
    const laps = rows.map(([t, p]) => { const [m, s] = p.split(':').map(Number); return lap((t / (m! * 60 + s!)) * MIL, t); });
    expect(title(laps)).toBe('4x40s');
  });
});

describe('cutdown title', () => {
  const miles = (paces: number[]) => paces.map((t) => lap(MI, t));
  it('7 faster miles → 7mi cutdown', () => {
    expect(title(miles([480, 450, 425, 405, 385, 370, 360]))).toBe('7mi cutdown');
  });
  it('ignores the GPS remainder lap', () => {
    expect(title([...miles([450, 420, 390, 375]), lap(30, 10)])).toBe('4mi cutdown');
  });
  it('even splits are not a cutdown', () => {
    expect(title(miles([420, 421, 419, 420]))).toBe('4x1mi');
  });
  it('mile repeats with recovery are not a cutdown', () => {
    expect(title([lap(MI, 330), lap(400, 120), lap(MI, 328), lap(400, 120), lap(MI, 320)])).toBe('3x1mi');
  });
});

describe('isGenericTitle', () => {
  it.each(['Morning Run', 'Lunch Run', 'Evening Trail Run', 'Afternoon Run', 'Night Run', 'Workout', '', null])(
    'treats %j as generic', (n) => expect(isGenericTitle(n)).toBe(true));
  it.each(['Tuesday track', 'Workout at the track', 'Boston long run', '3(4x400)'])(
    'treats %j as human-written', (n) => expect(isGenericTitle(n)).toBe(false));
});
