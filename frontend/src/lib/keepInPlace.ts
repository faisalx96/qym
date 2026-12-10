/**
 * Keep an element where it is on screen across a layout change it causes (expand/collapse, a filter that
 * swaps a list, a tab that changes height): the reader's eye stays on the control they clicked, so the page
 * does not appear to jump. The element's viewport offset is read now; for `settleMs` after (long enough for the
 * Collapse transition and a cached query re-render) every frame scrolls its scroller by the drift. A wheel,
 * touch, pointer or key press ends the hold, as does the next call. Content that ends above the fold may still
 * clamp the offset at the bottom of the page; nothing can hold a position the page no longer has.
 */

const SETTLE_MS = 450;
const STOP_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

let stopActive: (() => void) | null = null;

/** End the hold in progress, if any. */
export function releaseHold(): void {
  stopActive?.();
}

/**
 * Put the shell scroller at the top for a page change (a new pathname, or a query-only swap of the whole view),
 * and end any hold: a tab, select or segmented control that started the navigation must not pull the new page
 * back down to the old offset.
 */
export function scrollShellToTop(
  scroller: HTMLElement | null = document.getElementById('shell-content'),
): void {
  releaseHold();
  if (scroller) scroller.scrollTop = 0;
}

function scrollsY(node: Element): boolean {
  const { overflowY } = getComputedStyle(node);
  return (overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight;
}

/**
 * The nearest scrollable ancestor of `el` (the shell scroller in the app), or the document scroller. An element
 * outside the shell scroller (a drawer or dialog in a portal) never falls back to the shell scroller: scrolling
 * the page behind it would not move it.
 */
export function scrollParentOf(el: Element | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node) {
    if (scrollsY(node)) return node;
    node = node.parentElement;
  }
  const shell = document.getElementById('shell-content');
  if (shell && el && shell.contains(el)) return shell;
  return document.scrollingElement as HTMLElement | null;
}

/**
 * Hold `anchor` at its current viewport position while `change` (if given) runs and the layout settles.
 * Call it in the event handler, before the state update: `keepInPlace(e.currentTarget, () => setOpen(!open))`.
 */
export function keepInPlace(
  anchor: Element | null | undefined,
  change?: () => void,
  settleMs = SETTLE_MS,
): void {
  if (!anchor || typeof window === 'undefined' || typeof requestAnimationFrame === 'undefined') {
    change?.();
    return;
  }
  stopActive?.();
  const top = anchor.getBoundingClientRect().top;
  change?.();
  let done = false;
  let frame = 0;
  let arm = 0;
  const stop = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(frame);
    window.clearTimeout(arm);
    STOP_EVENTS.forEach((t) => window.removeEventListener(t, stop));
    if (stopActive === stop) stopActive = null;
  };
  stopActive = stop;
  const end = performance.now() + settleMs;
  const tick = () => {
    if (done) return;
    // A detached anchor (its row was filtered away) has nothing to hold.
    if (anchor.isConnected) {
      const drift = anchor.getBoundingClientRect().top - top;
      // The scroller is found when it is needed: the change can make an inner pane start (or stop) scrolling.
      const scroller = Math.abs(drift) >= 1 ? scrollParentOf(anchor) : null;
      if (scroller) {
        const before = scroller.scrollTop;
        scroller.scrollTop = before + drift;
        const moved = scroller.scrollTop - before;
        // A fixed or stuck anchor does not move with that scroller: give the scroll back and end the hold,
        // or every frame would scroll the page by the same drift again.
        if (moved !== 0 && Math.abs(anchor.getBoundingClientRect().top - top - drift) < Math.abs(moved) / 2) {
          scroller.scrollTop = before;
          stop();
          return;
        }
      }
    }
    if (performance.now() < end) frame = requestAnimationFrame(tick);
    else stop();
  };
  // Listen once the event that called us has finished: a listener added while a keydown or pointerdown is still
  // bubbling would hear that same event at the window and end the hold at once.
  arm = window.setTimeout(() => {
    if (!done) STOP_EVENTS.forEach((t) => window.addEventListener(t, stop, { passive: true, once: true }));
  }, 0);
  frame = requestAnimationFrame(tick);
}
