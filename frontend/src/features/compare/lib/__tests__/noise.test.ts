import { describe, expect, it } from 'vitest';
import { compareWithBaseline } from '../baseline';
import {
  bandOverScale,
  binomPmf,
  computeSweepNoise,
  normalCdf,
  pairedChange,
  passAtK,
  passHatK,
  type NoiseItem,
} from '../noise';

// Golden values: r27 (owner S6) one paired method; computed independently with scipy.stats.t (threshold 0.7).
const LEFT: Record<string, number[]> = {
  a: [1, 1, 0],
  b: [0, 0, 0],
  c: [1, 0, 1],
  d: [1, 1, 1],
  e: [0, 1, 0],
  f: [0.2, 0.9, 0.8],
};
const RIGHT: Record<string, number[]> = {
  a: [1, 1, 1],
  b: [1, 0, 0],
  c: [1, 1, 1],
  d: [0, 1, 1],
  e: [1, 1, 0],
  f: [0.9, 0.95, 0.9],
};
const items = (): NoiseItem[] =>
  Object.keys(LEFT).map((id) => ({
    leftScores: LEFT[id]!,
    rightScores: RIGHT[id]!,
    leftPasses: LEFT[id]!.map((v) => v >= 0.7),
    rightPasses: RIGHT[id]!.map((v) => v >= 0.7),
  }));

describe('noise model (r27 S6: paired, item by item)', () => {
  it('pairs each item: the band is the Student-t interval of the item changes', () => {
    const r = computeSweepNoise(items(), null);
    expect(r.passAtK!.delta).toBeCloseTo(0.16666666666666666, 9);
    expect(r.passAtK!.halfWidth).toBeCloseTo(0.4284303059393858, 6);
    expect(r.passAtK!.pValue).toBeCloseTo(0.3632174676491226, 5);
    expect(r.passHatK!.delta).toBeCloseTo(0.3333333333333333, 9);
    expect(r.passHatK!.halfWidth).toBeCloseTo(0.8568606118787716, 6);
    expect(r.avgAtK!.delta).toBeCloseTo(0.21388888888888888, 9);
    expect(r.avgAtK!.halfWidth).toBeCloseTo(0.28211773287093966, 6);
    expect(r.avgAtK!.pValue).toBeCloseTo(0.10882349978146287, 5);
    expect(r.consistency!.halfWidth).toBeCloseTo(0.687864539918671, 6);
    expect(r.consistency!.pValue).toBeCloseTo(0.6951922959317112, 5);
    expect(r.passAtK!.verdict).toBe('within_noise');
    expect(r.reliability).toBeNull();
  });

  it('honours report_k < samples', () => {
    const r = computeSweepNoise(items(), 2);
    expect(r.passAtK!.halfWidth).toBeCloseTo(0.29267361677372633, 6);
    expect(r.passHatK!.delta).toBeCloseTo(0.2777777777777778, 9);
    expect(r.passHatK!.halfWidth).toBeCloseTo(0.5604273088485113, 6);
  });

  it('gives no band with one item: one change has no spread', () => {
    const one: NoiseItem[] = [
      { leftPasses: [true], rightPasses: [false], leftScores: [1], rightScores: [0] },
    ];
    const r = computeSweepNoise(one, null);
    expect(r.avgAtK).toBeNull();
    expect(r.passAtK).toBeNull();
    // two items with one score per side do have a band now (the spread is across items)
    const two: NoiseItem[] = [
      ...one,
      { leftPasses: [false], rightPasses: [false], leftScores: [0], rightScores: [0] },
    ];
    expect(computeSweepNoise(two, null).avgAtK!.items).toBe(2);
  });

  it('applies the one "too few items" rule in Sweep: a band of the full scale or more has no verdict (r27 S6)', () => {
    const four: NoiseItem[] = [
      { leftPasses: [false], rightPasses: [true], leftScores: [0], rightScores: [1] },
      { leftPasses: [false], rightPasses: [true], leftScores: [0], rightScores: [1] },
      { leftPasses: [true], rightPasses: [false], leftScores: [1], rightScores: [0] },
      { leftPasses: [false], rightPasses: [false], leftScores: [0], rightScores: [0] },
    ];
    const avg = computeSweepNoise(four, null).avgAtK!;
    expect(2 * avg.halfWidth).toBeGreaterThanOrEqual(1);
    expect(avg.few).toBe(true);
    expect(avg.verdict).toBe('within_noise');
    // with no scale (Averages applies its own rule) the stat keeps its verdict and no flag
    expect(computeSweepNoise(four, null, 'maximize', null).avgAtK!.few).toBeUndefined();
    // 12 items of the pair fixture: a band under the scale is not flagged
    expect(computeSweepNoise(items(), null).avgAtK!.few).toBeUndefined();
  });

  it('Averages and Sweep give the same band for the same two runs (one helper)', () => {
    const left = new Map(Object.entries(LEFT).map(([id, v]) => [id, v[0]!]));
    const right = new Map(Object.entries(RIGHT).map(([id, v]) => [id, v[0]!]));
    const averages = compareWithBaseline(right, left, { direction: 'maximize' });
    const single: NoiseItem[] = Object.keys(LEFT).map((id) => ({
      leftScores: [LEFT[id]![0]!],
      rightScores: [RIGHT[id]![0]!],
      leftPasses: [LEFT[id]![0]! >= 0.7],
      rightPasses: [RIGHT[id]![0]! >= 0.7],
    }));
    const sweep = computeSweepNoise(single, 1);
    expect(sweep.avgAtK!.halfWidth).toBeCloseTo(averages.halfWidth!, 12);
    expect(sweep.avgAtK!.pValue).toBeCloseTo(averages.pValue!, 12);
    // two changes 0.5 and 0.1: mean 0.3, se 0.2, t(0.975, 1) = 12.7062
    expect(pairedChange([0.5, 0.1], 'maximize').halfWidth).toBeCloseTo(2.541241, 5);
  });

  it('a band is "too few items" when its interval is at least the scale, for every metric type', () => {
    // a 0-1 score: the scale is 1 (100 pts); ±0.5 makes an interval of 1
    expect(bandOverScale(0.5, 'score')).toBe(true);
    expect(bandOverScale(0.49, 'score')).toBe(false);
    expect(bandOverScale(0.6, 'boolean')).toBe(true);
    // a numeric metric: the scale is the spread of the compared item values
    expect(bandOverScale(3, 'numeric', 6)).toBe(true);
    expect(bandOverScale(3, 'numeric', 10)).toBe(false);
    // no spread known: the rule does not apply
    expect(bandOverScale(300, 'numeric', null)).toBe(false);
    expect(bandOverScale(300, 'numeric', 0)).toBe(false);
  });

  it('flags a change beyond the band as improved / regressed by direction', () => {
    const many: NoiseItem[] = Array.from({ length: 40 }, () => ({
      leftPasses: [false, false],
      rightPasses: [true, true],
      leftScores: [0.1, 0.2],
      rightScores: [0.9, 0.95],
    }));
    expect(computeSweepNoise(many, null, 'maximize').avgAtK!.verdict).toBe('improved');
    expect(computeSweepNoise(many, null, 'minimize').avgAtK!.verdict).toBe('regressed');
  });
});

describe('estimators', () => {
  it('pass@k and pass^k unbiased forms', () => {
    expect(passAtK(3, 1, 3)).toBeCloseTo(1);
    expect(passAtK(3, 0, 2)).toBeCloseTo(0);
    expect(passAtK(4, 1, 2)).toBeCloseTo(0.5);
    expect(passHatK(3, 3, 3)).toBe(1);
    expect(passHatK(4, 2, 2)).toBeCloseTo(1 / 6);
    expect(passAtK(2, 1, 3)).toBeNull();
  });
  it('binomial pmf sums to 1 and normal cdf is symmetric', () => {
    expect(binomPmf(5, 0.3).reduce((s, v) => s + v, 0)).toBeCloseTo(1, 9);
    expect(binomPmf(3, 0)).toEqual([1, 0, 0, 0]);
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
    expect(normalCdf(-1.2) + normalCdf(1.2)).toBeCloseTo(1, 6);
  });
});

describe('changeGlyph (C161)', () => {
  it('marks a change beyond noise with its direction and one within noise with ≈', async () => {
    const { changeGlyph } = await import('../noise');
    expect(changeGlyph(0.17, true)).toBe('▲');
    expect(changeGlyph(-0.05, true)).toBe('▼');
    expect(changeGlyph(0.17, false)).toBe('≈');
    expect(changeGlyph(0, true)).toBe('≈');
  });

  it('changeMark (category cards and table): the direction beyond noise, no glyph within it or at zero', async () => {
    const { changeMark } = await import('../noise');
    expect(changeMark(0.5, true)).toBe('▲');
    expect(changeMark(-1, true)).toBe('▼');
    expect(changeMark(-1, false)).toBe('');
    expect(changeMark(0.667, false)).toBe('');
    expect(changeMark(0, true)).toBe('');
  });
});
