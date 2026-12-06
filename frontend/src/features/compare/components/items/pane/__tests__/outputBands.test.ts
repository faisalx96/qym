/** The bands of the outputs of a compare item: one per cohort side, else one per run of several passes, else none. */
import { describe, expect, it } from 'vitest';
import { bandLabel, outputBands, type BandColumn } from '../outputBands';

const col = (i: number, base: string, pass: number | null = null): BandColumn => ({
  i,
  run: {
    ref: pass ? `${base}::pass${pass}` : base,
    base,
    label: pass ? `${base} · pass ${pass}` : base,
  },
});
const sides = {
  left: ['a', 'b', 'c'],
  right: ['d', 'e', 'f'],
  leftLabel: 'side-one',
  rightLabel: 'side-two',
};

describe('outputBands', () => {
  it('a cohort compare: side A then side B, each with its own columns in order', () => {
    const cols = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => col(i, id));
    const bands = outputBands(cols, sides)!;
    expect(bands.map((b) => [b.key, b.letter, b.name, b.cols.map((c) => c.i)])).toEqual([
      ['A', 'A', 'side-one', [0, 1, 2]],
      ['B', 'B', 'side-two', [3, 4, 5]],
    ]);
    expect(bands.map(bandLabel)).toEqual(['Side A: side-one', 'Side B: side-two']);
  });

  it('a side matches the passes of its runs (the cohort names the run, the column a pass of it)', () => {
    const cols = [col(0, 'a', 1), col(1, 'a', 2), col(2, 'd', 1), col(3, 'd', 2)];
    expect(outputBands(cols, sides)!.map((b) => b.cols.length)).toEqual([2, 2]);
  });

  it('no cohort: one band per run of several passes, named without the pass', () => {
    const cols = [
      col(0, 'x', 1),
      col(1, 'x', 2),
      col(2, 'x', 3),
      col(3, 'y', 1),
      col(4, 'y', 2),
      col(5, 'y', 3),
    ];
    const bands = outputBands(cols, null)!;
    expect(bands.map((b) => [b.kind, b.name, b.cols.length])).toEqual([
      ['run', 'x', 3],
      ['run', 'y', 3],
    ]);
  });

  it('no bands when every column is its own run, or all are passes of one run, or a side is one run each', () => {
    expect(outputBands([col(0, 'x'), col(1, 'y'), col(2, 'z')], null)).toBeNull();
    expect(outputBands([col(0, 'x', 1), col(1, 'x', 4)], null)).toBeNull();
    expect(outputBands([col(0, 'a'), col(1, 'd')], sides)).toBeNull();
  });
});
