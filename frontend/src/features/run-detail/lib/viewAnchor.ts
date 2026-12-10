/**
 * The run page holds the reader's place across a view change (a filter, the Show choice, a sort, a page of the
 * table, the sidebar opening): the scope bar comes in above the sections, the sidebar narrows them, every section
 * redraws with the filtered rows (a deferred render, so late on a large run), the table changes height. Without a
 * hold the page under the reader moves.
 *
 * The anchor is the control the reader pressed: a press inside the page is recorded here (capture phase, so a
 * widget that stops the event still counts). A press in a popover, a listbox or a menu (they render outside the
 * page) keeps the control that opened it. A control that does not move with the page (inside the stuck section nav
 * or the stuck filter bar) cannot be held: the first section still in view below the nav is held in its place.
 */
import { useEffect } from 'react';
import { keepInPlace } from '@/lib/keepInPlace';

/** A press this recent caused the change; an older one did not (a write from an effect holds nothing). */
const FRESH_MS = 2000;
/** Long enough for the deferred render of every section on a large run (DeferredRunData). */
export const VIEW_SETTLE_MS = 800;

let last: { el: Element; at: number } | null = null;
let installed = 0;
let suspended = 0;

function shell(): HTMLElement | null {
  return document.getElementById('shell-content');
}

function onPress(event: Event) {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const page = shell();
  if (page?.contains(target)) last = { el: target, at: performance.now() };
  // a popover or listbox of a control in the page: that control is still the one the reader works with
  else if (last) last = { el: last.el, at: performance.now() };
}

/** Records the presses of the page while the run page is mounted. */
export function useViewAnchorTracking(): void {
  useEffect(() => {
    if (installed++ === 0) {
      document.addEventListener('pointerdown', onPress, true);
      document.addEventListener('keydown', onPress, true);
    }
    return () => {
      if (--installed === 0) {
        document.removeEventListener('pointerdown', onPress, true);
        document.removeEventListener('keydown', onPress, true);
        last = null;
      }
    };
  }, []);
}

/** False for an element inside a fixed box or a stuck sticky box: scrolling the page does not move it. */
function movesWithPage(el: Element, page: HTMLElement): boolean {
  const pageTop = page.getBoundingClientRect().top;
  for (let node: Element | null = el; node && node !== page; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.position === 'fixed') return false;
    if (style.position === 'sticky' && page.scrollTop > 0) {
      const top = parseFloat(style.top);
      if (Number.isFinite(top) && Math.abs(node.getBoundingClientRect().top - pageTop - top) < 2)
        return false;
    }
  }
  return true;
}

/**
 * The block the reader is in: the innermost marked block (a report section, the items table) across the line under
 * the section nav, else the first one below that line. A notice that comes in above the items table (the Show filter
 * banner) then moves nothing: the table itself is held.
 */
function readingAnchor(page: HTMLElement): Element | null {
  const nav = page.querySelector('[data-run-nav]');
  const line = Math.max(page.getBoundingClientRect().top, nav?.getBoundingClientRect().bottom ?? 0) + 40;
  let across: Element | null = null;
  let below: Element | null = null;
  for (const block of Array.from(page.querySelectorAll('[data-report-section], [data-view-anchor]'))) {
    const rect = block.getBoundingClientRect();
    if (rect.top <= line && rect.bottom > line) across = block;
    else if (!below && rect.top > line) below = block;
  }
  return across ?? below;
}

/** The element to hold for a change the reader just caused, or null when no press caused it. */
export function viewAnchor(): Element | null {
  if (typeof document === 'undefined' || suspended) return null;
  const page = shell();
  if (!page || !last || performance.now() - last.at > FRESH_MS) return null;
  const { el } = last;
  if (el.isConnected && page.contains(el) && movesWithPage(el, page)) return el;
  return readingAnchor(page);
}

/** Run `change` (a view write, a layout toggle) with the reader's place held while the page settles. */
export function holdView(change: () => void, settleMs = VIEW_SETTLE_MS): void {
  const anchor = viewAnchor();
  if (anchor) keepInPlace(anchor, change, settleMs);
  else change();
}

/**
 * Run `change` with no hold: a write that comes with its own scroll (a deep link turns the table to the item's page,
 * then scrolls the item into view) must not be held back by the press that led to it.
 */
export function withoutHold(change: () => void): void {
  suspended++;
  try {
    change();
  } finally {
    suspended--;
  }
}
