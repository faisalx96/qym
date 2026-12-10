/**
 * Smooth swaps (polish round 2): a skeleton that gives way to its data, and one page that gives way to the next, cross
 * fade over --arrive-fade instead of cutting. The browser's view transition snapshots the old frame and dissolves it into
 * the new one, so every loading frame in the app gets the same dissolve without a wrapper of its own.
 *
 * A swap only fades when it can do so without getting in the way: never while the user types in a field, never under
 * reduced motion, never in a hidden tab, and never on top of a fade that is still running (an update during a running
 * fade shows at once in its new layer).
 */
import { notifyManager } from '@tanstack/react-query';
import { flushSync } from 'react-dom';
import { bonesMounted } from '@/ui/Skeleton/Bone';

type ViewTransitionLike = { finished: Promise<unknown> };
type DocWithTransitions = Document & {
  startViewTransition?: (update: () => void) => ViewTransitionLike;
  activeViewTransition?: unknown;
};

let running = false;
/** A page fade started by the router (it calls the browser itself): arrivals do not start a second one on top. */
let pageFadeUntil = 0;
const PAGE_FADE_GUARD_MS = 350;
let pageFadeTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * While a page change fades, <html data-fade="page"> names the content region (base.css), so only the page fades
 * through and the sidebar and topbar hold still. The name is not kept on: a named region is a stacking context.
 */
function markPageFade(): void {
  const root = document.documentElement;
  root.setAttribute('data-fade', 'page');
  clearTimeout(pageFadeTimer);
  pageFadeTimer = setTimeout(() => root.removeAttribute('data-fade'), PAGE_FADE_GUARD_MS + 200);
}

function editing(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return (
    el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
  );
}

/** True when a swap now may cross fade. */
export function canCrossfade(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as DocWithTransitions;
  if (typeof doc.startViewTransition !== 'function') return false;
  if (running || doc.activeViewTransition || doc.hidden || Date.now() < pageFadeUntil) return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  return !editing(document.activeElement);
}

/** Runs `update` (a React state change) inside a cross fade when it may, else at once. */
export function crossfade(update: () => void): void {
  if (!canCrossfade()) {
    update();
    return;
  }
  running = true;
  try {
    const t = (document as DocWithTransitions).startViewTransition!(() => flushSync(update));
    t.finished.then(
      () => (running = false),
      () => (running = false),
    );
  } catch {
    running = false;
    update();
  }
}

/**
 * Query results that land while bones are on screen fade in: the bones dissolve into the data. A result that lands
 * with no bones on screen (a refetch, a live tick) renders at once as before.
 */
export function installArrivalCrossfade(): void {
  notifyManager.setBatchNotifyFunction((fn) => {
    if (bonesMounted() > 0) crossfade(fn);
    else fn();
  });
}

function pathOf(to: unknown, from: string): string | null {
  let p: unknown = to;
  if (to && typeof to === 'object') p = (to as { pathname?: unknown }).pathname;
  if (p === undefined || p === '') return from;
  if (typeof p !== 'string') return null;
  if (p.startsWith('?') || p.startsWith('#')) return from;
  if (p.startsWith('/')) return p.replace(/[?#][\s\S]*$/, '');
  // A relative target, resolved against the current URL: close enough to tell a page change from a stay.
  try {
    return new URL(p, `http://x${from.endsWith('/') ? from : from + '/'}`).pathname;
  } catch {
    return null;
  }
}

/**
 * True when a navigation to `to` (a path inside the app, as the router takes it) should cross fade: it goes to another
 * page. A change of the search or hash only (a filter, a tab kept in the query, a typed search) stays instant.
 * `currentPathname` is the browser's, with the app's basename.
 */
export function isPageChange(to: unknown, currentPathname: string, basename = ''): boolean {
  const base = basename.replace(/\/$/, '');
  const from =
    base && currentPathname.startsWith(base) ? currentPathname.slice(base.length) || '/' : currentPathname;
  const target = pathOf(to, from);
  if (target === null) return false;
  const strip = (p: string) => (p.length > 1 ? p.replace(/\/$/, '') : p);
  return strip(target) !== strip(from);
}

interface NavigatingRouter {
  navigate: (...args: never[]) => Promise<void>;
}

/** Page changes made through the router (links, navigate()) cross fade from the old page to the new one. */
export function crossfadePageChanges<R extends NavigatingRouter>(router: R, basename = ''): R {
  const navigate = router.navigate.bind(router) as (
    to: unknown,
    opts?: Record<string, unknown>,
  ) => Promise<void>;
  (router as { navigate: unknown }).navigate = (to: unknown, opts?: Record<string, unknown>) => {
    if (
      typeof to !== 'number' &&
      opts?.viewTransition === undefined &&
      isPageChange(to, window.location.pathname, basename) &&
      canCrossfade()
    ) {
      pageFadeUntil = Date.now() + PAGE_FADE_GUARD_MS;
      markPageFade();
      return navigate(to, { ...opts, viewTransition: true });
    }
    return navigate(to, opts);
  };
  return router;
}
