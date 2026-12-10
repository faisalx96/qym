import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useKeptData } from './keptData';

describe('useKeptData', () => {
  it('keeps the last data while a new key loads, and drops it once keep is off', () => {
    const { result, rerender } = renderHook(({ data, keep }) => useKeptData(data, keep), {
      initialProps: { data: 'a' as string | undefined, keep: true },
    });
    expect(result.current).toEqual({ data: 'a', placeholder: false });
    rerender({ data: undefined, keep: true });
    expect(result.current).toEqual({ data: 'a', placeholder: true });
    rerender({ data: 'b', keep: true });
    expect(result.current).toEqual({ data: 'b', placeholder: false });
    rerender({ data: undefined, keep: false });
    expect(result.current).toEqual({ data: undefined, placeholder: false });
    rerender({ data: undefined, keep: true });
    expect(result.current).toEqual({ data: undefined, placeholder: false });
  });
});
