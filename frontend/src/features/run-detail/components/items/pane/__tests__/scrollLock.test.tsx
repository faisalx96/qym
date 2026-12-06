/** The scroll lock of the Output row: shown only when it can act, kept in this browser, and the boxes follow one another. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OutputRow } from '../blocks';
import { SCROLL_LOCK_KEY } from '../scrollSync';

// a frame queue that the test runs by hand
let frames = new Map<number, FrameRequestCallback>();
let nextFrame = 1;
async function runFrames() {
  await act(async () => {
    // the mutation observers report first (a microtask), then the frames queued so far run (a frame may ask for the next)
    await Promise.resolve();
    const now = frames;
    frames = new Map();
    now.forEach((f) => f(0));
  });
}

// jsdom does not scroll: each box keeps its own offset, clamped to its range like a browser, and a real move queues
// a scroll event as a browser does (it fires later, not inside the write)
type Box = HTMLDivElement & { max: number };
let pending: HTMLElement[] = [];
function fakeScroll(el: HTMLDivElement, max: number) {
  const pos = { top: 0, left: 0 };
  const prop = (k: 'top' | 'left') => ({
    configurable: true,
    get: () => pos[k],
    set: (v: number) => {
      const to = Math.max(0, Math.min(max, v));
      if (to === pos[k]) return;
      pos[k] = to;
      pending.push(el);
    },
  });
  Object.defineProperty(el, 'scrollTop', prop('top'));
  Object.defineProperty(el, 'scrollLeft', prop('left'));
  (el as Box).max = max;
}
function firePending() {
  const now = pending;
  pending = [];
  now.forEach((el) => fireEvent.scroll(el));
}
/** The reader scrolls one box. */
function scrollBy(el: HTMLElement, top: number, left = 0) {
  el.scrollTop = top;
  el.scrollLeft = left;
  firePending();
}

function boxes(n: number, scrolls = true) {
  return Array.from({ length: n }, (_, i) => (
    <div
      key={i}
      data-testid={`box-${i}`}
      data-cap="output"
      data-scrolls={scrolls ? '' : undefined}
      ref={(el) => {
        if (el && !Object.getOwnPropertyDescriptor(el, 'scrollTop')) fakeScroll(el, i === 2 ? 80 : 500);
      }}
    />
  ));
}

const box = (i: number) => screen.getByTestId(`box-${i}`);
const lockButton = () => screen.queryByRole('button', { name: /lock scroll|scroll locked/i });

beforeEach(() => {
  localStorage.clear();
  frames = new Map();
  pending = [];
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => {
    const id = nextFrame++;
    frames.set(id, f);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
});
afterEach(() => vi.unstubAllGlobals());

describe('the scroll lock of the Output row', () => {
  it('is hidden with one output; with two it shows, even when the boxes do not scroll (owner, 2 Dec)', async () => {
    const { unmount } = render(<OutputRow count={1}>{boxes(1)}</OutputRow>);
    await runFrames();
    expect(lockButton()).toBeNull();
    unmount();
    // short outputs: nothing scrolls, but the control stays in its place and can be pressed (a lasting choice)
    render(<OutputRow count={2}>{boxes(2, false)}</OutputRow>);
    await runFrames();
    expect(lockButton()).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(lockButton()!);
    expect(lockButton()).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem(SCROLL_LOCK_KEY)).toBe('on');
  });

  it('is off at first, toggles with aria-pressed, and the choice lasts in this browser', async () => {
    const { unmount } = render(<OutputRow count={2}>{boxes(2)}</OutputRow>);
    await runFrames();
    const btn = lockButton()!;
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    expect(btn).toHaveTextContent('Lock scroll');
    fireEvent.click(btn);
    expect(lockButton()).toHaveAttribute('aria-pressed', 'true');
    expect(lockButton()).toHaveTextContent('Scroll locked');
    expect(localStorage.getItem(SCROLL_LOCK_KEY)).toBe('on');
    unmount();
    render(<OutputRow count={2}>{boxes(2)}</OutputRow>);
    await runFrames();
    expect(lockButton()).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(lockButton()!);
    expect(lockButton()).toHaveAttribute('aria-pressed', 'false');
    expect(localStorage.getItem(SCROLL_LOCK_KEY)).toBeNull();
  });

  it('locked, a scroll of one box moves the others to the same offset, both ways, clamped to each box', async () => {
    localStorage.setItem(SCROLL_LOCK_KEY, 'on');
    render(<OutputRow count={3}>{boxes(3)}</OutputRow>);
    await runFrames();
    scrollBy(box(0), 120, 30);
    await runFrames();
    expect([box(1).scrollTop, box(1).scrollLeft]).toEqual([120, 30]);
    // box 2 scrolls 80px at most
    expect([box(2).scrollTop, box(2).scrollLeft]).toEqual([80, 30]);
  });

  it('locked, a table that scrolls sideways inside one box moves the same table of the other boxes', async () => {
    localStorage.setItem(SCROLL_LOCK_KEY, 'on');
    const inner = (name: string) => (
      <div
        className="tbl"
        data-testid={name}
        ref={(el) => {
          if (el && !Object.getOwnPropertyDescriptor(el, 'scrollTop')) fakeScroll(el, 300);
        }}
      />
    );
    render(
      <OutputRow count={2}>
        {[0, 1].map((i) => (
          <div key={i} data-cap="output" data-scrolls="" data-testid={`cap-${i}`}>
            {inner(`first-${i}`)}
            {inner(`second-${i}`)}
          </div>
        ))}
      </OutputRow>,
    );
    await runFrames();
    scrollBy(screen.getByTestId('second-0'), 0, 140);
    await runFrames();
    // the second table of the other box follows; the first tables and the boxes stay
    expect(screen.getByTestId('second-1').scrollLeft).toBe(140);
    expect(screen.getByTestId('first-1').scrollLeft).toBe(0);
    expect(screen.getByTestId('cap-1').scrollLeft).toBe(0);
    // the scroll event of the lock's own move does not drive the group again
    firePending();
    await runFrames();
    expect(pending).toHaveLength(0);
    expect(screen.getByTestId('second-0').scrollLeft).toBe(140);
  });

  it('locked, the boxes of every band and line scroll together (the sides of a cohort compare)', async () => {
    localStorage.setItem(SCROLL_LOCK_KEY, 'on');
    const all = boxes(4);
    render(
      <OutputRow
        count={4}
        groups={[
          { key: 'A', label: 'Side A', head: 'Side A', outputs: all.slice(0, 2) },
          { key: 'B', label: 'Side B', head: 'Side B', outputs: all.slice(2) },
        ]}
      />,
    );
    await runFrames();
    expect(screen.getAllByRole('group', { name: /^Side [AB]$/ })).toHaveLength(2);
    // a box of side A drives the boxes of side B (box 2 stops at its 80px)
    scrollBy(box(1), 150);
    await runFrames();
    expect([box(0).scrollTop, box(2).scrollTop, box(3).scrollTop]).toEqual([150, 80, 150]);
    // and a box of side B drives side A
    scrollBy(box(3), 40);
    await runFrames();
    expect([box(0).scrollTop, box(1).scrollTop, box(2).scrollTop]).toEqual([40, 40, 40]);
  });

  it('unlocked, the other boxes stay where they are', async () => {
    render(<OutputRow count={3}>{boxes(3)}</OutputRow>);
    await runFrames();
    scrollBy(box(0), 120, 30);
    await runFrames();
    expect([box(1).scrollTop, box(1).scrollLeft]).toEqual([0, 0]);
    expect([box(2).scrollTop, box(2).scrollLeft]).toEqual([0, 0]);
  });

  it('does not loop: the scroll events of its own moves do not drive the group again', async () => {
    localStorage.setItem(SCROLL_LOCK_KEY, 'on');
    render(<OutputRow count={3}>{boxes(3)}</OutputRow>);
    await runFrames();
    scrollBy(box(0), 200);
    await runFrames();
    // the browser now fires the scroll events of the two boxes the lock moved
    expect(pending).toHaveLength(2);
    firePending();
    // nothing is asked of the next frame, and the reader's box keeps its place (box 2 stopped at 80 does not pull it)
    expect(frames.size).toBe(0);
    expect(box(0).scrollTop).toBe(200);
    // the reader then scrolls another box: that one drives
    scrollBy(box(1), 50);
    await runFrames();
    expect(box(0).scrollTop).toBe(50);
    expect(box(2).scrollTop).toBe(50);
  });

  it('a box that appears later joins the group at its place', async () => {
    localStorage.setItem(SCROLL_LOCK_KEY, 'on');
    const { rerender } = render(<OutputRow count={2}>{boxes(2)}</OutputRow>);
    await runFrames();
    scrollBy(box(0), 150);
    await runFrames();
    rerender(<OutputRow count={3}>{boxes(3)}</OutputRow>);
    await runFrames();
    await runFrames();
    expect(box(2).scrollTop).toBe(80);
    expect(box(1).scrollTop).toBe(150);
  });
});
