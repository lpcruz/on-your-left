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

  it('timed reps (hill sprints) → 6x30s, plus the recovery when it is a clear plan', () => {
    const laps = [lap(MI, 600), ...[0, 1, 2, 3, 4, 5].flatMap((i) => [lap(260, 29 + (i % 3)), lap(300, 150)]).slice(0, -1), lap(MI, 620)];
    expect(title(laps)).toBe('6x30s on/2:30 off');
    // a jog back down that varies (78-82s) is not a plan: title stays plain
    const jogs = [80, 78, 82, 79, 81];
    const loose = [...[0, 1, 2, 3, 4, 5].flatMap((i) => [lap(260, 29 + (i % 3)), ...(i < 5 ? [lap(jogs[i]! * 2.5, jogs[i]!)] : [])])];
    expect(title(loose)).toBe('6x30s');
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

describe('on/off structure', () => {
  const run = (t: number) => ({ distance: t * 3.9, elapsed_time: t, moving_time: t }); // ~6:50/mi effort
  const off = (t: number) => ({ distance: t * 2.5, elapsed_time: t, moving_time: t }); // ~10:45/mi recovery
  it('6 x 2min on, 2min off', () => {
    expect(title([run(120), off(120), run(120), off(120), run(120), off(120), run(120), off(120), run(120), off(120), run(120)]))
      .toBe('6x2min on/2min off');
  });
  it('recoveries are read from the laps: 90s on / 60s off', () => {
    expect(title([run(90), off(60), run(90), off(60), run(90), off(60), run(90)])).toBe('4x1:30 on/1min off');
  });
  it('a pyramid with a steady recovery: fartlek ..., 1min off', () => {
    const f = [60, 120, 180, 120, 60].flatMap((t, i) => (i ? [off(60), run(t)] : [run(t)]));
    expect(title(f)).toBe('fartlek 1min-2min-3min-2min-1min, 1min off');
  });
  it('leaves it out when the recoveries are not a clear plan (uneven, or not round)', () => {
    expect(title([run(120), off(60), run(120), off(150), run(120), off(90), run(120)])).toBe('4x2min');
    expect(title([run(120), off(70), run(120), off(70), run(120), off(70), run(120)])).toBe('4x2min');
  });
  it('needs three efforts (two recoveries) before calling it a pattern', () => {
    expect(title([run(120), off(120), run(120)])).toBe('2x2min');
  });
  it('never applies to distance reps', () => {
    expect(title([lap(400, 72), off(120), lap(400, 71), off(120), lap(400, 73), off(120), lap(400, 72)])).toBe('4x400');
  });
});

describe('hills', () => {
  const jog = lap(110, 70);
  const hill = (t: number, gain = 8) => ({ ...lap(t * 4.1, t), total_elevation_gain: gain }); // ~6% grade
  it('4 sprints up a hill → 4x40s hills', () => {
    expect(title([40, 41, 40, 41].flatMap((t) => [hill(t), jog]))).toBe('4x40s hills');
  });
  it('the same laps without elevation gain stay plain', () => {
    expect(title([40, 41, 40, 41].flatMap((t) => [hill(t, 0), jog]))).toBe('4x40s');
  });
  it('only the climbing group is labelled when a session mixes flat and hill work', () => {
    const flat = [lap(400, 72), jog, lap(400, 71), jog, lap(400, 73), jog, lap(400, 72), jog];
    expect(title([...flat, ...[40, 41, 40, 41].flatMap((t) => [hill(t), jog])])).toBe('4x400, 4x40s hills');
  });
  it('rolling terrain (under 3% grade) is not hills', () => {
    expect(title([40, 41, 40, 41].flatMap((t) => [hill(t, 2), jog]))).toBe('4x40s');
  });
  it('a timed fartlek on hills is a hill fartlek', () => {
    const f = [60, 120, 180, 120, 60].flatMap((t) => [hill(t, 40), jog]);
    expect(title(f)).toBe('hill fartlek 1min-2min-3min-2min-1min');
  });
});

describe('fartlek', () => {
  const MIL = 1609.344;
  const jog = lap(110, 70);
  // Tempo, then a timed pyramid at ~5:50/mi. The 1:31s cover ~420m and the 1:45s ~480m, so some
  // land near 400m/500m by coincidence; the 2:00s (~540m) and the last 1:31 (~424m) don't.
  const session = () => [
    lap(1600, 540),
    lap(MIL * 3.308, 1201), jog,
    lap(418, 91), jog, lap(482, 105), jog, lap(542, 120), jog, lap(541, 120), jog, lap(481, 105), jog, lap(424, 91),
    lap(MIL, 600),
  ];
  it('names a timed pyramid a fartlek instead of 1x400, 1x500...', () => {
    expect(title(session())).toBe('20min tempo, fartlek 1:30-1:45-2x2min-1:45-1:30');
  });
  it('simple timed ladder: 1-2-3-2-1 min', () => {
    const f = [60, 120, 180, 120, 60].flatMap((t) => [lap(t * 3.9, t), jog]);
    expect(title(f)).toBe('fartlek 1min-2min-3min-2min-1min');
  });
  it('identical timed reps are still just NxTime, not a fartlek', () => {
    expect(title([60, 60, 60, 60].flatMap((t) => [lap(t * 3.9, t), jog]))).toBe('4x1min');
  });
  it('a track set with tidy times and accurate distances is not mistaken for a fartlek', () => {
    // 400 @ 90s, 600 @ 135s, 800 @ 180s, back down; distances within 1% of standard
    const t = [[400, 90], [602, 135], [799, 180], [801, 180], [601, 135], [401, 90]] as const;
    expect(title(t.flatMap(([d, s]) => [lap(d, s), jog]))).toBe('1x400, 1x600, 2x800, 1x600, 1x400');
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
