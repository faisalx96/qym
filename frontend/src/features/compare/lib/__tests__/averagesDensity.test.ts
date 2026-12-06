import { describe, expect, it } from 'vitest';
import { averagesDensity, lineTableWidth, MEASURE_MIN_WIDTH, measureMinWidth } from '../averagesDensity';

describe('averagesDensity (r28: the Scores table turns compact before it scrolls)', () => {
  it('is single-line with no stored single-line width (it fits, or no ResizeObserver as in jsdom)', () => {
    expect(averagesDensity(null, null)).toBe('line');
    expect(averagesDensity(1018, null)).toBe('line');
    expect(averagesDensity(null, 1243)).toBe('line');
    expect(averagesDensity(0, 1243)).toBe('line');
  });

  it('is compact while the scroller is narrower than the single-line width, single-line from that width up', () => {
    // J5: the single-line table needs 1243 px (1018 px scroller at a 1280 viewport, 1274 at 1536)
    expect(averagesDensity(1018, 1243)).toBe('compact');
    expect(averagesDensity(1178, 1243)).toBe('compact');
    expect(averagesDensity(1242, 1243)).toBe('compact');
    expect(averagesDensity(1243, 1243)).toBe('line');
    expect(averagesDensity(1274, 1243)).toBe('line');
  });

  it('decides from the stored width only, so the same widths always give the same layout', () => {
    for (const host of [900, 1100, 1242, 1243, 1500])
      expect(averagesDensity(host, 1243)).toBe(averagesDensity(host, 1243));
  });
});

describe('lineTableWidth', () => {
  it('adds the drawn width of a fixed column and the floor of a flexible one', () => {
    const cols = [
      { width: 207 }, // run
      { width: 311, floor: 300 }, // a metric with 'too few items'
      { width: 259, floor: 246 }, // a metric with two count buttons
      { width: 186, floor: 176 }, // Avg latency
      { width: 155, floor: null }, // Median latency
      { width: 84 },
      { width: 75 },
    ];
    expect(lineTableWidth(cols)).toBe(1243);
  });

  it('rounds a fractional width up', () => {
    expect(lineTableWidth([{ width: 100.2 }, { width: 50.1 }])).toBe(151);
  });
});

describe('measureMinWidth', () => {
  it('asks for less room in the compact layout than on one line, for every kind of column', () => {
    for (const kind of ['few', 'both', 'one', 'latency'] as const)
      expect(measureMinWidth(kind, 'compact')).toBeLessThan(measureMinWidth(kind, 'line'));
  });

  it("keeps the single-line widths, and 'too few items' is the widest in both layouts", () => {
    expect(MEASURE_MIN_WIDTH.line).toEqual({ few: 300, both: 246, one: 224, latency: 176 });
    expect(measureMinWidth('few', 'compact')).toBeGreaterThan(measureMinWidth('both', 'compact'));
  });
});
