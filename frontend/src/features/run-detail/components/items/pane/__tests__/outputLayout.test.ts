/** The outputs fill their section with no empty slot: balanced rows, and the count a row holds from the width. */
import { describe, expect, it } from 'vitest';
import { balancedRows, perRowFor, splitRows } from '../outputLayout';

describe('balancedRows', () => {
  it('cuts 5, 6 and 7 columns into rows that differ by one at most, never one alone (owner, 2 Dec)', () => {
    // six fit on a line (the wide drawer): 7 is 4 + 3, not 6 + 1
    expect(balancedRows(7, 6)).toEqual([4, 3]);
    expect(balancedRows(6, 6)).toEqual([6]);
    expect(balancedRows(5, 6)).toEqual([5]);
    // four fit
    expect(balancedRows(7, 4)).toEqual([4, 3]);
    expect(balancedRows(6, 4)).toEqual([3, 3]);
    expect(balancedRows(5, 4)).toEqual([3, 2]);
    // three fit
    expect(balancedRows(7, 3)).toEqual([3, 2, 2]);
    expect(balancedRows(6, 3)).toEqual([3, 3]);
    expect(balancedRows(5, 3)).toEqual([3, 2]);
    // five fit (Expected beside takes the sixth)
    expect(balancedRows(6, 5)).toEqual([3, 3]);
    expect(balancedRows(7, 5)).toEqual([4, 3]);
  });

  it('keeps every column, one a row at the narrowest; an unknown width is one row', () => {
    for (let n = 1; n <= 12; n++)
      for (let per = 1; per <= 8; per++) {
        const rows = balancedRows(n, per);
        expect(rows.reduce((a, b) => a + b, 0)).toBe(n);
        expect(Math.max(...rows) - Math.min(...rows)).toBeLessThanOrEqual(1);
        expect(Math.max(...rows)).toBeLessThanOrEqual(per);
      }
    expect(balancedRows(3, 1)).toEqual([1, 1, 1]);
    expect(balancedRows(7, Number.POSITIVE_INFINITY)).toEqual([7]);
    expect(balancedRows(0, 4)).toEqual([]);
  });

  it('splitRows keeps the order of the columns', () => {
    expect(splitRows(['a', 'b', 'c', 'd', 'e', 'f', 'g'], 6)).toEqual([
      ['a', 'b', 'c', 'd'],
      ['e', 'f', 'g'],
    ]);
  });
});

describe('perRowFor', () => {
  it('fits columns of 280px and their 8px gaps in the measured width; at least one; unknown is no limit', () => {
    // the wide drawer (about 1580px less its padding)
    expect(perRowFor(1540)).toBe(5);
    expect(perRowFor(1040)).toBe(3);
    expect(perRowFor(568)).toBe(2);
    expect(perRowFor(567)).toBe(1);
    expect(perRowFor(200)).toBe(1);
    expect(perRowFor(null)).toBe(Number.POSITIVE_INFINITY);
    expect(perRowFor(600, 240, 8)).toBe(2);
  });
});
