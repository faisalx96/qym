import { afterEach, describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { hintedRows, readLastCount, useRememberCount, writeLastCount } from '../lastCount';
import { KEYS } from '../storage';

afterEach(() => localStorage.clear());

describe('last-count hints', () => {
  it('reads back what was written, per list and scope', () => {
    writeLastCount('runs', 'demo', 6);
    expect(readLastCount('runs', 'demo')).toBe(6);
    expect(readLastCount('runs', 'other')).toBeNull();
    expect(readLastCount('approved', 'demo')).toBeNull();
  });

  it('keeps zero, and ignores bad values and a missing scope', () => {
    writeLastCount('live', 'demo', 0);
    expect(readLastCount('live', 'demo')).toBe(0);
    writeLastCount('live', 'demo', -1);
    writeLastCount('live', 'demo', 2.5);
    expect(readLastCount('live', 'demo')).toBe(0);
    writeLastCount('live', undefined, 3);
    expect(readLastCount('live', undefined)).toBeNull();
    localStorage.setItem(KEYS.lastCount('live', 'bad'), 'x');
    expect(readLastCount('live', 'bad')).toBeNull();
  });

  it('caps the skeleton rows at the page size and falls back when unknown', () => {
    expect(hintedRows(6, 50, 3)).toBe(6);
    expect(hintedRows(400, 50, 3)).toBe(50);
    expect(hintedRows(null, 50, 3)).toBe(3);
    expect(hintedRows(0, 50, 3)).toBe(0);
  });

  it('remembers a count once it is known', () => {
    const { rerender } = renderHook(
      ({ n }: { n: number | undefined }) => useRememberCount('recent', 'demo', n),
      {
        initialProps: { n: undefined as number | undefined },
      },
    );
    expect(readLastCount('recent', 'demo')).toBeNull();
    rerender({ n: 4 });
    expect(readLastCount('recent', 'demo')).toBe(4);
  });
});
