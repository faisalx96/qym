/**
 * Route-chunk preloading for the shell (nav polish): a pointer or focus on any in-app link starts the module of the page
 * it opens, and once the first page has settled the sidebar pages' modules load in idle time. A page whose module has
 * arrived renders in the click's frame (see lazyPage), so moving between pages shows no route skeleton at all.
 */
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { appPathOf, preloadChunksWhenIdle, preloadPath } from '@/app/routeChunks';

export function useRoutePreload(enabled: boolean): void {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let last: Element | null = null;
    const onIntent = (e: Event) => {
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (!(a instanceof HTMLAnchorElement) || a === last) return;
      last = a;
      const path = appPathOf(a);
      if (path) preloadPath(path);
    };
    const opts = { capture: true, passive: true } as const;
    document.addEventListener('pointerover', onIntent, opts);
    document.addEventListener('pointerdown', onIntent, opts);
    document.addEventListener('focusin', onIntent, opts);
    preloadChunksWhenIdle(() => qc.isFetching() > 0);
    return () => {
      document.removeEventListener('pointerover', onIntent, opts);
      document.removeEventListener('pointerdown', onIntent, opts);
      document.removeEventListener('focusin', onIntent, opts);
    };
  }, [enabled, qc]);
}
