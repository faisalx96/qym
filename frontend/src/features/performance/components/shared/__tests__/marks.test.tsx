import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axisScale, labelIndices } from '../axis';
import { LineLegend } from '../LineChart';
import { Quantity } from '../marks';

describe('Quantity', () => {
  it('writes a unit in words after a space by default: "30 of 60 users"', () => {
    const { container } = render(<Quantity value={30} unit="of 60 users" />);
    expect(container.textContent).toBe('30 of 60 users');
    expect(container.querySelector('[data-tight]')).toBeNull();
  });

  it('`tight` sets a unit glyph on the number with no gap, in the quiet unit type (C2: "48.0s")', () => {
    const { container } = render(<Quantity value="48.0" unit="s" tight />);
    expect(container.textContent).toBe('48.0s');
    const unit = container.querySelector('[data-tight]');
    expect(unit?.textContent).toBe('s');
  });
});

it('omits a series with no values from the legend and keeps a measured zero', () => {
  const legend = render(
    <LineLegend
      series={[
        { name: 'p95', values: [null, 0] },
        { name: 'p99', values: [null, null] },
      ]}
    />,
  );
  expect(legend.getByText('p95')).toBeVisible();
  expect(legend.queryByText('p99')).toBeNull();
});

describe('performance axes', () => {
  it('uses real, evenly spaced integer user ticks and keeps points at their own positions', () => {
    for (const levels of [
      [1],
      [5, 15],
      [5, 10, 15],
      [10, 60],
      Array.from({ length: 12 }, (_, i) => (i + 1) * 10),
      [200],
    ]) {
      const { max, ticks } = axisScale(levels, 0, true);
      expect(max).toBeGreaterThan(Math.max(...levels));
      expect(max).toBeCloseTo(Math.max(...levels) * 1.15);
      expect(ticks.at(-1)).toBeLessThanOrEqual(Math.max(...levels));
      expect(ticks[0]).toBe(0);
      expect(ticks.length).toBeGreaterThan(1);
      expect(ticks.length).toBeLessThanOrEqual(5);
      expect(ticks.every((tick, i) => Number.isInteger(tick) && tick === ticks[1]! * i && tick <= max)).toBe(
        true,
      );
      const indices = labelIndices(levels.map(String), 240);
      expect(indices.has(0)).toBe(true);
      expect(indices.has(levels.length - 1)).toBe(true);
      if (levels.length === 12) expect(indices.size).toBeLessThan(12);
    }
  });
  it('scales to the larger of the observations and limit, including fractional and empty series', () => {
    for (const peak of [0.05, 5, 100, 900]) {
      const { max, ticks } = axisScale([peak], 0);
      expect(max).toBeCloseTo(peak * 1.15);
      expect(new Set(ticks).size).toBe(ticks.length);
      expect(ticks.length).toBeGreaterThan(2);
      ticks.forEach((tick, i) => expect(tick).toBeCloseTo(i * ticks[1]!, 8));
    }
    expect(axisScale([3], 5).max).toBeCloseTo(5.75);
    for (const values of [[], [null], [0, 0]]) expect(axisScale(values).max).toBe(1);
  });
});
