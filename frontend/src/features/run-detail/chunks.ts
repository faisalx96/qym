/**
 * The run page's lazy chunks, each loaded through one shared promise (see `once`): the page starts the Overview and
 * the Items table early, in step with the rows request, the Suspense boundaries that render them await the same
 * promise, and `preloadPanels` fetches the rest once the Overview has painted (no scroll needed).
 */
import { once } from '@/lib/once';

export const loadOverviewTab = once(() => import('./components/panels/OverviewTab'));
export const loadItemsSection = once(() => import('./components/ItemsSection'));
export const loadTraceHost = once(() => import('./components/TraceHost'));
export const loadRepeatTab = once(() => import('./components/panels/RepeatTab'));
export const loadLatencyTab = once(() => import('./components/panels/LatencyTab'));
export const loadDeepTab = once(() => import('./components/panels/DeepTab'));
export const loadCategoriesTab = once(() => import('./components/panels/CategoriesTab'));
export const loadErrorsTab = once(() => import('./components/panels/ErrorsTab'));
export const loadRootCauseTab = once(() => import('./components/panels/RootCauseTab'));
// The RCA runner block alone, for the empty Root cause section (a run with no analysis can still start one).
export const loadRcaPanel = once(() => import('./components/panels/RcaPanel'));

/**
 * The panel chunks other than the Overview and the Items table (those two go first and have their own calls), all at
 * once: on a slow link a one-after-the-other chain costs a round trip per chunk.
 */
export function preloadPanels({ rootCause = true }: { rootCause?: boolean } = {}): void {
  void Promise.all([
    loadCategoriesTab(),
    loadErrorsTab(),
    loadLatencyTab(),
    loadDeepTab(),
    loadRepeatTab(),
    // C086: the Root cause chunk only when the run has analyses (an empty section is one line and a button)
    rootCause ? loadRootCauseTab() : undefined,
    loadTraceHost(),
  ]).catch(() => undefined);
}
