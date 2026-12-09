import { lazy, Suspense, useState, type ComponentType, type ReactNode } from 'react';
import { RouteSkeleton } from '@/features/shell/skeletons/RouteSkeleton';
import { loader as makeLoader, type Loader } from '@/lib/once';

/**
 * A route element whose module is fetched on first visit, so heavy pages (the launch form with
 * react-hook-form and zod, the environments editors) stay out of the entry chunk. A failed
 * chunk fetch throws into the route's errorElement.
 *
 * Nav polish: while the module loads, the page's own route skeleton shows (the same frame the auth and project gates
 * draw), never a generic one. Once the module has arrived (an earlier visit, a hover on a link, the idle preload) the
 * page renders in the click's frame: `React.lazy` would suspend once more on every new mount and flash the fallback.
 */
type Props = Record<string, unknown>;
type PropsOf<T> = T extends ComponentType<infer P> ? P : never;

export function lazyPage<M extends Record<string, unknown>, K extends keyof M>(
  load: Loader<M> | (() => Promise<M>),
  name: K,
  /** The page's own frame while its chunk loads (default: the route skeleton of the current URL). */
  fallback?: ReactNode,
): ComponentType<PropsOf<M[K]>> {
  const get: Loader<M> = 'value' in load ? load : makeLoader(load);
  const Lazy = lazy(() => get().then((m) => ({ default: m[name] as ComponentType<Props> })));
  function LazyPage(props: Props) {
    // Decided once per mount: swapping the lazy wrapper for the page later would remount the page.
    const [Loaded] = useState(() => (get.value ? (get.value[name] as ComponentType<Props>) : null));
    return (
      <Suspense fallback={fallback ?? <RouteSkeleton />}>
        {Loaded ? <Loaded {...props} /> : <Lazy {...props} />}
      </Suspense>
    );
  }
  return LazyPage as ComponentType<PropsOf<M[K]>>;
}
