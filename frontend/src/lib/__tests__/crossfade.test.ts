import { afterEach, describe, expect, it, vi } from 'vitest';
import { canCrossfade, crossfade, crossfadePageChanges, isPageChange } from '../crossfade';

describe('isPageChange', () => {
  it('fades a move to another page', () => {
    expect(isPageChange('/projects/p/charts', '/projects/p/overview')).toBe(true);
    expect(isPageChange({ pathname: '/projects/p/runs' }, '/projects/p/overview')).toBe(true);
    expect(isPageChange('../charts', '/projects/p/overview')).toBe(true);
  });

  it('keeps a search, hash or same-page change instant', () => {
    expect(isPageChange('?q=x', '/projects/p/runs')).toBe(false);
    expect(isPageChange('#top', '/projects/p/runs')).toBe(false);
    expect(isPageChange({ search: '?tab=2' }, '/projects/p/runs')).toBe(false);
    expect(isPageChange('/projects/p/runs?q=x', '/projects/p/runs/')).toBe(false);
  });

  it('compares inside the app basename', () => {
    expect(isPageChange('/projects/p/runs', '/qym/projects/p/runs', '/qym')).toBe(false);
    expect(isPageChange('/projects/p/charts', '/qym/projects/p/runs', '/qym/')).toBe(true);
  });
});

describe('crossfade', () => {
  afterEach(() => {
    delete (document as { startViewTransition?: unknown }).startViewTransition;
  });

  it('runs the update at once where the browser has no view transitions', () => {
    const update = vi.fn();
    expect(canCrossfade()).toBe(false);
    crossfade(update);
    expect(update).toHaveBeenCalledOnce();
  });

  it('wraps the update in a view transition, and never stacks a second one on a running fade', async () => {
    let finish!: () => void;
    const start = vi.fn((cb: () => void) => {
      cb();
      return { finished: new Promise<void>((r) => (finish = r)) };
    });
    (document as { startViewTransition?: unknown }).startViewTransition = start;
    const first = vi.fn();
    const second = vi.fn();
    crossfade(first);
    crossfade(second);
    expect(start).toHaveBeenCalledOnce();
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(canCrossfade()).toBe(true);
  });

  it('does not fade while the user types in a field', () => {
    (document as { startViewTransition?: unknown }).startViewTransition = vi.fn();
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    expect(canCrossfade()).toBe(false);
    input.remove();
  });
});

describe('crossfadePageChanges', () => {
  afterEach(() => {
    delete (document as { startViewTransition?: unknown }).startViewTransition;
  });

  it('asks the router for a view transition on a page change only', async () => {
    (document as { startViewTransition?: unknown }).startViewTransition = vi.fn();
    window.history.replaceState(null, '', '/projects/p/runs');
    const navigate = vi.fn(async () => {});
    const router = crossfadePageChanges({ navigate } as { navigate: (...a: never[]) => Promise<void> });
    const go = router.navigate as unknown as (to: unknown, opts?: object) => Promise<void>;
    await go('?q=1');
    expect(navigate).toHaveBeenLastCalledWith('?q=1', undefined);
    await go('/projects/p/charts', { replace: true });
    expect(navigate).toHaveBeenLastCalledWith('/projects/p/charts', { replace: true, viewTransition: true });
    await go(-1);
    expect(navigate).toHaveBeenLastCalledWith(-1, undefined);
  });
});
