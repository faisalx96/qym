/**
 * Scroll lock of the outputs of an item pane (the run page's passes in view, the compare page's runs, the Sweep): with
 * the lock on, scrolling one output box scrolls every other box of the Output row to the same place. One choice for
 * every item pane, kept in this browser.
 *
 * The boxes are the capped bodies of the row (`[data-cap]`, blocks.tsx `CappedBody`): each output, and Expected when
 * it stands beside them (side-by-side layout: it is then in the same grid). They share the same pixel offset, clamped
 * by the browser to each box's own range, so the same line of two like texts stays level (as a diff viewer does):
 * the boxes of a row are equal columns, so a like text wraps alike, which a proportional offset would not respect.
 *
 * A value inside a box can scroll sideways on its own (a table wider than its column: the scroller of the embedded
 * `DataTable`). With the lock on these follow one another too: the n-th such scroller of a box moves the n-th of every
 * other box (outputs of one task have the same parts in the same order).
 */
import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import { readLocal, writeLocal } from '@/lib/storage';

/** One key for the run page and the compare page. */
export const SCROLL_LOCK_KEY = 'qym:pane-scroll-lock';

/** A scroll box of the group: the capped body of a block. */
export const SCROLL_BOX = '[data-cap]';
/** A box whose value is taller than its cap (blocks.tsx sets `data-scrolls` on it). */
const SCROLLING_BOX = '[data-cap][data-scrolls]';

const subs = new Set<() => void>();

function subscribe(f: () => void) {
  subs.add(f);
  // another tab of this browser changed it
  const onStorage = (e: StorageEvent) => {
    if (e.key === SCROLL_LOCK_KEY) f();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    subs.delete(f);
    window.removeEventListener('storage', onStorage);
  };
}

const readLock = () => readLocal(SCROLL_LOCK_KEY) === 'on';

/** Whether the outputs scroll together (off by default); the choice lasts in this browser. */
export function useScrollLockPref(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(subscribe, readLock, () => false);
  return [on, setScrollLock];
}

export function setScrollLock(on: boolean): void {
  writeLocal(SCROLL_LOCK_KEY, on ? 'on' : null);
  subs.forEach((f) => f());
}

/** Whether a part inside `box` is wider than its view and scrolls sideways (the scroller of a wide table). */
function scrollsSideways(box: HTMLElement): boolean {
  for (const el of Array.from(box.querySelectorAll<HTMLElement>('div'))) {
    if (el.scrollWidth <= el.clientWidth + 1) continue;
    const overflow = getComputedStyle(el).overflowX;
    if (overflow === 'auto' || overflow === 'scroll') return true;
  }
  return false;
}

/** How many boxes under `root` scroll (their value is taller than the cap, or a part of it scrolls sideways). */
export function useScrollingBoxes(root: RefObject<HTMLElement | null>): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const host = root.current;
    if (!host) return undefined;
    // a box scrolls when its value is taller than the cap, or when a part of it (a wide table) scrolls sideways
    const update = () =>
      setCount(
        Array.from(host.querySelectorAll<HTMLElement>(SCROLL_BOX)).filter(
          (box) => box.matches(SCROLLING_BOX) || scrollsSideways(box),
        ).length,
      );
    // a box appears (lazy body, a pass in view, the layout switch) or starts or stops scrolling
    const mo = new MutationObserver(update);
    mo.observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-scrolls'] });
    // the pane or the window changes width: a table starts or stops scrolling sideways
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    ro?.observe(host);
    const frame = requestAnimationFrame(update);
    return () => {
      mo.disconnect();
      ro?.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [root]);
  return count;
}

type Offset = { top: number; left: number };

/** The scrollers of `box` that are the same part as `like` (same element and class), in document order. */
function peersIn(box: HTMLElement, like: HTMLElement): HTMLElement[] {
  return Array.from(box.getElementsByTagName(like.tagName)).filter(
    (el): el is HTMLElement => el instanceof HTMLElement && el.className === like.className,
  );
}

/**
 * While `enabled`, a scroll of one box under `root` (wheel, touchpad, scrollbar drag, keyboard: any scroll) moves every
 * other box there to the same offset, vertically and sideways. One capturing passive listener on the root serves
 * every box, also one that appears later; a box that joins a group already scrolled takes its place. The hook only
 * writes `scrollTop` / `scrollLeft` (no React state), once per frame; the scroll event that its own write causes is
 * recognised by its value and ignored, so two boxes never drive each other (no loop, no jitter).
 */
export function useScrollSync(root: RefObject<HTMLElement | null>, enabled: boolean): void {
  useEffect(() => {
    const host = root.current;
    if (!enabled || !host) return undefined;
    // the offsets this hook wrote whose scroll event has not come yet
    const echoes = new WeakMap<Element, Offset>();
    const known = new WeakSet<Element>();
    const boxes = () => Array.from(host.querySelectorAll<HTMLElement>(SCROLL_BOX));
    boxes().forEach((b) => known.add(b));
    let last: Offset | null = null;
    let source: HTMLElement | null = null;
    // a scroller inside a box (a wide table) that the reader moved sideways
    let inner: HTMLElement | null = null;
    let frame = 0;

    const moveTo = (box: HTMLElement, to: Offset) => {
      const before = { top: box.scrollTop, left: box.scrollLeft };
      // the browser clamps the offset to the box's own range
      if (Math.abs(before.top - to.top) >= 1) box.scrollTop = to.top;
      if (Math.abs(before.left - to.left) >= 1) box.scrollLeft = to.left;
      const after = { top: box.scrollTop, left: box.scrollLeft };
      // only a real move fires a scroll event; remember it so that event is not taken for the reader's scroll
      if (after.top !== before.top || after.left !== before.left) echoes.set(box, after);
    };

    const flushInner = () => {
      const from = inner;
      inner = null;
      const home = from?.isConnected ? from.closest<HTMLElement>(SCROLL_BOX) : null;
      if (!from || !home) return;
      const at = peersIn(home, from).indexOf(from);
      for (const box of boxes()) {
        const peer = box === home ? undefined : peersIn(box, from)[at];
        // sideways only: each keeps its own vertical place
        if (peer) moveTo(peer, { top: peer.scrollTop, left: from.scrollLeft });
      }
    };

    const flush = () => {
      frame = 0;
      flushInner();
      const from = source;
      source = null;
      if (!from?.isConnected) return;
      last = { top: from.scrollTop, left: from.scrollLeft };
      for (const box of boxes()) if (box !== from) moveTo(box, last);
    };

    const onScroll = (e: Event) => {
      const box = e.target;
      if (!(box instanceof HTMLElement)) return;
      const own = box.matches(SCROLL_BOX);
      if (!own && !box.closest(SCROLL_BOX)) return;
      const echo = echoes.get(box);
      if (echo) {
        echoes.delete(box);
        if (Math.abs(box.scrollTop - echo.top) < 1 && Math.abs(box.scrollLeft - echo.left) < 1) return;
      }
      if (own) source = box;
      else inner = box;
      if (!frame) frame = requestAnimationFrame(flush);
    };

    // a box that appears joins the group; when the group was scrolled it takes the group's place
    const mo = new MutationObserver(() => {
      const all = boxes();
      const fresh = all.filter((b) => !known.has(b));
      if (!fresh.length) return;
      const grouped = all.some((b) => known.has(b));
      fresh.forEach((b) => known.add(b));
      const to = last;
      if (!to || !grouped) return;
      requestAnimationFrame(() => fresh.forEach((b) => b.isConnected && moveTo(b, to)));
    });
    mo.observe(host, { subtree: true, childList: true });

    // scroll does not bubble: one capturing listener on the root hears every box under it
    host.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      host.removeEventListener('scroll', onScroll, { capture: true });
      mo.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [root, enabled]);
}
