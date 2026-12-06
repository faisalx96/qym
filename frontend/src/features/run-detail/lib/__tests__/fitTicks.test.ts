/** r24 QA: the Step timings axis keeps only the labels that fit side by side in the plot column. */
import { describe, expect, it } from 'vitest';
import { fitTicks, stepsAxis, tickLabel, type StepStats } from '../latencyModel';

const stats = (p5: number, p95: number) => ({ p5, p95 }) as unknown as StepStats;
// The compare page's Q case: 100 ms to 5 s on a log axis ("100ms 300ms 1s 3s 5s").
const axis = stepsAxis([stats(100, 5000)], 'log');

const boxes = (ticks: number[], width: number) =>
  ticks.map((t, i) => {
    const w = tickLabel(t).length * 7;
    const at = (axis.x(t) / 100) * width;
    if (i === 0) return [at, at + w] as const;
    if (i === ticks.length - 1) return [at - w, at] as const;
    return [at - w / 2, at + w / 2] as const;
  });

describe('fitTicks', () => {
  it('keeps every tick when the plot is wide, and when it is not measured yet', () => {
    expect(axis.ticks.map(tickLabel)).toEqual(['100ms', '300ms', '1s', '3s', '5s']);
    expect(fitTicks(axis, 1200)).toEqual(axis.ticks);
    expect(fitTicks(axis, 0)).toEqual(axis.ticks);
  });

  it('drops the middle labels that would print over a neighbour, keeping both ends', () => {
    const kept = fitTicks(axis, 76);
    expect(kept[0]).toBe(axis.ticks[0]);
    expect(kept.length).toBeLessThan(axis.ticks.length);
    for (const width of [76, 120, 180, 240]) {
      const shown = fitTicks(axis, width);
      const b = boxes(shown, width);
      for (let i = 1; i < b.length; i++) expect(b[i]![0]).toBeGreaterThanOrEqual(b[i - 1]![1] + 8);
      // no label leaves the column
      expect(b[0]![0]).toBeGreaterThanOrEqual(0);
      expect(b[b.length - 1]![1]).toBeLessThanOrEqual(width + 0.001);
    }
  });

  it('at the plot minimum (200 px less the cell padding) the ends and at least one middle label fit', () => {
    const shown = fitTicks(axis, 180);
    expect(shown[0]).toBe(axis.ticks[0]);
    expect(shown[shown.length - 1]).toBe(axis.ticks[axis.ticks.length - 1]);
    expect(shown.length).toBeGreaterThanOrEqual(3);
  });

  it('a plot too narrow for both ends keeps the first label only', () => {
    expect(fitTicks(axis, 40)).toEqual([axis.ticks[0]]);
  });
});
