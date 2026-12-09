import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useLastCount } from '../lastCount';
import { KEYS } from '../storage';

describe('useLastCount', () => {
  beforeEach(() => localStorage.clear());

  it('is null before any load, then remembers the loaded count per list and project', () => {
    const first = renderHook(({ count }) => useLastCount('deleted', 'p1', count), {
      initialProps: { count: undefined as number | undefined },
    });
    expect(first.result.current).toBeNull();
    first.rerender({ count: 3 });
    expect(first.result.current).toBe(3);
    first.unmount();

    expect(renderHook(() => useLastCount('deleted', 'p1', undefined)).result.current).toBe(3);
    expect(renderHook(() => useLastCount('deleted', 'p2', undefined)).result.current).toBeNull();
  });

  it('ignores a stored value that is not a count', () => {
    localStorage.setItem(KEYS.listLastCount('deleted', 'p1'), '"x"');
    expect(renderHook(() => useLastCount('deleted', 'p1', undefined)).result.current).toBeNull();
  });
});
