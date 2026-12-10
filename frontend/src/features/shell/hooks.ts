import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { KEYS, readLocal, writeLocal } from '@/lib/storage';

import { useOptionalProject } from './ProjectContext';
import { scrollShellToTop } from '@/lib/keepInPlace';

const TITLE_SUFFIX = 'قيِّم';

/** `document.title = "<title> · قيِّم"` while mounted. */
/**
 * C147: the tab title is '<entity or page> · <project> · قيِّم' (the project only on a project page). A caller may still
 * pass the project name in its title; it is taken out so it shows once, in its place.
 */
export function useDocumentTitle(title: string | null | undefined): void {
  const projectName = useOptionalProject()?.project.name ?? null;
  useEffect(() => {
    const previous = document.title;
    document.title = documentTitle(title, projectName);
    return () => {
      document.title = previous;
    };
  }, [title, projectName]);
}

export function documentTitle(title: string | null | undefined, projectName: string | null): string {
  const parts = (title ?? '')
    .split(' · ')
    .map((p) => p.trim())
    .filter((p) => p && p !== projectName);
  return [...parts, ...(projectName ? [projectName] : []), TITLE_SUFFIX].join(' · ');
}

export const COLLAPSE_BREAKPOINT = 1023;

/** Sidebar collapse persisted in localStorage['qym:sidebar-collapsed']; auto-collapse ≤1023px. */
export function useSidebarCollapsed(): [boolean, () => void, boolean] {
  const narrow = useMediaQuery(`(max-width: ${COLLAPSE_BREAKPOINT}px)`);
  const [stored, setStored] = useState(() => readLocal(KEYS.sidebarCollapsed) === '1');
  const collapsed = narrow || stored;
  const toggle = useCallback(() => {
    setStored((prev) => {
      const next = !prev;
      writeLocal(KEYS.sidebarCollapsed, next ? '1' : '0');
      return next;
    });
  }, []);
  return [collapsed, toggle, narrow];
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    const mql = window.matchMedia(query);
    const on = () => setMatches(mql.matches);
    on();
    mql.addEventListener('change', on);
    return () => mql.removeEventListener('change', on);
  }, [query]);
  return matches;
}

/**
 * Scroll restoration for the shell content scroller (window scrolling is
 * disabled; React Router's <ScrollRestoration> only handles window). Push →
 * top; Back/Forward → the offset saved for that history entry.
 */
export function useContentScrollRestoration(ref: React.RefObject<HTMLElement | null>): void {
  const location = useLocation();
  const navigationType = useNavigationType();
  const offsets = useRef(new Map<string, number>());
  const currentKey = useRef(location.key);
  const currentPath = useRef(location.pathname);
  const restoring = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Record the offset as the user scrolls: by the time a route change commits the
  // new page is already in the scroller, so reading scrollTop then is too late.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onScroll = () => {
      if (!restoring.current) offsets.current.set(currentKey.current, el.scrollTop);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [ref]);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      restoring.current = false;
    },
    [],
  );

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const previousKey = currentKey.current;
    const samePath = currentPath.current === location.pathname;
    currentKey.current = location.key;
    currentPath.current = location.pathname;
    // A navigation that only rewrites the query string (filters, tabs, ?item=), pushed or
    // replaced, is in-page state: keep the scroll, carry the entry's offset to its new key,
    // and let any in-flight Back restore finish.
    if (navigationType !== 'POP' && samePath) {
      offsets.current.set(location.key, offsets.current.get(previousKey) ?? el.scrollTop);
      return;
    }
    clearTimeout(timer.current);
    if (navigationType !== 'POP') {
      restoring.current = false;
      scrollShellToTop(el);
      return;
    }
    const saved = offsets.current.get(location.key) ?? 0;
    // Content may still be loading; retry for up to ~6 s until the offset holds.
    restoring.current = true;
    let tries = 0;
    const tick = () => {
      el.scrollTop = saved;
      if (Math.abs(el.scrollTop - saved) > 2 && tries++ < 40) timer.current = setTimeout(tick, 150);
      else restoring.current = false;
    };
    tick();
  }, [location.key, location.pathname, navigationType, ref]);
}

/** Last visited active project (used by /reviews, /compare, /run/*). */
export function rememberedProjectSlug(): string | null {
  return readLocal(KEYS.lastProjectSlug);
}
