import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { holdView, useViewAnchorTracking, withoutHold } from '../viewAnchor';

const { keepInPlace } = vi.hoisted(() => ({
  keepInPlace: vi.fn((_anchor: Element | null | undefined, change?: () => void, _settleMs?: number) =>
    change?.(),
  ),
}));
vi.mock('@/lib/keepInPlace', () => ({ keepInPlace }));

function press(el: Element) {
  el.dispatchEvent(new Event('pointerdown', { bubbles: true }));
}

describe('view anchor: a view change holds the control the reader pressed', () => {
  let page: HTMLElement;
  let unmount: () => void;
  beforeEach(() => {
    page = document.createElement('main');
    page.id = 'shell-content';
    page.innerHTML = '<section data-report-section="overview"><button id="bar">bar</button></section>';
    document.body.append(page);
    ({ unmount } = renderHook(() => useViewAnchorTracking()));
    keepInPlace.mockClear();
  });
  afterEach(() => {
    unmount();
    page.remove();
    document.querySelectorAll('[data-portal]').forEach((n) => n.remove());
  });

  it('holds the pressed control while the change runs', () => {
    const bar = page.querySelector('#bar')!;
    press(bar);
    const change = vi.fn();
    holdView(change);
    expect(change).toHaveBeenCalledOnce();
    expect(keepInPlace).toHaveBeenCalledWith(bar, change, 800);
  });

  it('holds nothing when no press caused the change (a write from an effect)', () => {
    const change = vi.fn();
    holdView(change);
    expect(change).toHaveBeenCalledOnce();
    expect(keepInPlace).not.toHaveBeenCalled();
  });

  it('keeps the control that opened a popover when the press is in the popover', () => {
    const bar = page.querySelector('#bar')!;
    press(bar);
    const popover = document.createElement('div');
    popover.setAttribute('data-portal', '');
    popover.innerHTML = '<div role="option">Failed</div>';
    document.body.append(popover);
    press(popover.firstElementChild!);
    holdView(() => undefined);
    expect(keepInPlace.mock.calls[0]?.[0]).toBe(bar);
  });

  it('does not hold a write that scrolls by itself (withoutHold)', () => {
    press(page.querySelector('#bar')!);
    const change = vi.fn();
    withoutHold(() => holdView(change));
    expect(change).toHaveBeenCalledOnce();
    expect(keepInPlace).not.toHaveBeenCalled();
  });
});
