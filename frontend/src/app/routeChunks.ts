/**
 * One loader per lazy route module (nav polish). The router's lazy pages, the link-intent preload and the idle preload
 * all call these, so a module is fetched once and a page whose module has arrived renders in the same frame as the
 * click (no Suspense fallback at all).
 */
import { parseRoute } from '@/features/shell/chrome/nav';
import { appBase } from '@/lib/runtime';
import { loader, type Loader } from '@/lib/once';
import { loadBookmarkGroupPage } from '@/features/bookmarks/chunks';
import { loadDatasetComparePage, loadDatasetDetailPage } from '@/features/datasets/chunks';
import { loadExperimentDetailPage, loadLaunchPage } from '@/features/experiments/lazy';
import { loadFactoryDetailPage } from '@/features/factory/chunks';
import { connectionAllowsPrefetch, loadRunDetailPage } from './prefetch';

export const CHUNKS = {
  login: loader(() => import('@/features/shell/login/LoginPage')),
  profile: loader(() => import('@/features/shell/profile/ProfilePage')),
  settings: loader(() => import('@/features/shell/settings/ProjectSettingsPage')),
  overview: loader(() => import('@/features/runs-list/OverviewPage')),
  charts: loader(() => import('@/features/runs-list/ChartsPage')),
  runDetail: loadRunDetailPage,
  compare: loader(() => import('@/features/compare/ComparePage')),
  analysis: loader(() => import('@/features/analyzer/AnalyzerPage')),
  datasets: loader(() => import('@/features/datasets/DatasetsRoutes')),
  reviews: loader(() => import('@/features/reviews/ReviewsPage')),
  trash: loader(() => import('@/features/trash/TrashPage')),
  bookmarks: loader(() => import('@/features/bookmarks/BookmarkRoutes')),
  factory: loader(() => import('@/features/factory/FactoryRoutes')),
  admin: loader(() => import('@/features/admin/AdminPage')),
  docs: loader(() => import('@/features/docs/DocsPage')),
  experiments: loader(() => import('@/features/experiments/ExperimentsRoutes')),
  queue: loader(() => import('@/features/experiments/queue/QueuePage')),
  environments: loader(() => import('@/features/environments/EnvironmentsRoutes')),
  feedback: loader(() => import('@/features/feedback/FeedbackRoutes')),
  live: loader(() => import('@/features/live/LiveRoutes')),
  performance: loader(() => import('@/features/performance/PerformanceRoutes')),
  vizAgent: loader(() => import('@/features/viz-agent/VizAgentHomePage')),
  vizNew: loader(() => import('@/features/viz-agent/VizNewRunPage')),
  vizEnvironments: loader(() => import('@/features/viz-agent/VizEnvironmentsPage')),
  vizSettings: loader(() => import('@/features/viz-agent/VizSettingsPage')),
  vizRun: loader(() => import('@/features/viz-agent/VizRunPage')),
  vizQuestion: loader(() => import('@/features/viz-agent/VizQuestionPage')),
  vizCompare: loader(() => import('@/features/viz-agent/VizComparePage')),
  vizCompareQuestion: loader(() => import('@/features/viz-agent/VizCompareQuestionPage')),
} satisfies Record<string, Loader<unknown>>;

type ChunkId = keyof typeof CHUNKS;

/** The shell's route id (parseRoute().page) → the module its page lives in. Pages in the entry chunk have none. */
const BY_PAGE: Record<string, ChunkId> = {
  login: 'login',
  profile: 'profile',
  settings: 'settings',
  overview: 'overview',
  charts: 'charts',
  'run-detail': 'runDetail',
  compare: 'compare',
  analysis: 'analysis',
  analyzer: 'analysis',
  datasets: 'datasets',
  reviews: 'reviews',
  trash: 'trash',
  bookmarks: 'bookmarks',
  factory: 'factory',
  admin: 'admin',
  docs: 'docs',
  experiments: 'experiments',
  'experiments-queue': 'queue',
  environments: 'environments',
  feedback: 'feedback',
  live: 'live',
  'live-turns': 'live',
  'live-worker': 'live',
  'live-turn': 'live',
  performance: 'performance',
  'performance-new': 'performance',
  'performance-run': 'performance',
  'performance-runner': 'performance',
  'performance-targets': 'performance',
  'viz-agent': 'vizAgent',
  'viz-new': 'vizNew',
  'viz-environments': 'vizEnvironments',
  'viz-settings': 'vizSettings',
  'viz-run': 'vizRun',
  'viz-question': 'vizQuestion',
  'viz-compare': 'vizCompare',
  'viz-compare-question': 'vizCompareQuestion',
};

/** The loaders of the page at an app path (no root-path prefix): its route module, then a nested lazy page if any. */
export function chunksForPath(pathname: string): Loader<unknown>[] {
  if (/^\/login\/?$/.test(pathname)) return [CHUNKS.login];
  const route = parseRoute(pathname);
  const id = BY_PAGE[route.page];
  if (!id) return [];
  const out: Loader<unknown>[] = [CHUNKS[id]];
  const rest = route.projectSlug ? pathname.replace(/^\/projects\/[^/]+\/?/, '').replace(/\/+$/, '') : '';
  const [area, sub] = rest.split('/');
  if (sub) {
    if (area === 'bookmarks') out.push(loadBookmarkGroupPage);
    else if (area === 'factory') out.push(loadFactoryDetailPage);
    else if (area === 'experiments' && sub === 'new') out.push(loadLaunchPage);
    else if (area === 'experiments' && sub !== 'queue') out.push(loadExperimentDetailPage);
    else if (area === 'datasets')
      out.push(rest.endsWith('/compare') ? loadDatasetComparePage : loadDatasetDetailPage);
  }
  return out;
}

/** Start fetching the modules of the page at `pathname` (an app path); a failed fetch is retried by the click. */
export function preloadPath(pathname: string): void {
  for (const load of chunksForPath(pathname)) void load().catch(() => undefined);
}

/** The app path of an in-app href, or null for another origin, another app or a download. */
export function appPathOf(anchor: HTMLAnchorElement): string | null {
  if (anchor.target && anchor.target !== '_self') return null;
  if (anchor.hasAttribute('download')) return null;
  let url: URL;
  try {
    url = new URL(anchor.href, window.location.href);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin) return null;
  const base = appBase().replace(/\/+$/, '');
  if (base && url.pathname !== base && !url.pathname.startsWith(`${base}/`)) return null;
  return url.pathname.slice(base.length) || '/';
}

/** The modules of the sidebar's pages, in sidebar order, then the run page and the help pages. */
export const IDLE_CHUNKS: ChunkId[] = [
  'overview',
  'charts',
  'runDetail',
  'experiments',
  'analysis',
  'bookmarks',
  'datasets',
  'reviews',
  'factory',
  'live',
  'performance',
  'vizAgent',
  'settings',
  'feedback',
  'docs',
  'compare',
];

function whenIdle(fn: () => void, timeout = 2000): void {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(fn, { timeout });
  else globalThis.setTimeout(fn, 300);
}

let idleStarted = false;
/**
 * After the first page has settled (no query fetching), fetch the sidebar pages' modules one at a time in idle
 * periods, so a later click renders its page at once. Paused while the app fetches data, so it never competes
 * with what the user is waiting for; off under Save-Data and on slow connections.
 */
export function preloadChunksWhenIdle(isBusy: () => boolean, startDelayMs = 1500): void {
  if (idleStarted || typeof window === 'undefined' || import.meta.env.MODE === 'test') return;
  if (!connectionAllowsPrefetch()) return;
  idleStarted = true;
  const queue = IDLE_CHUNKS.map((id) => CHUNKS[id] as Loader<unknown>);
  const step = () => {
    const next = queue.find((l) => l.value === undefined);
    if (!next) return;
    if (isBusy()) {
      globalThis.setTimeout(() => whenIdle(step), 400);
      return;
    }
    queue.splice(queue.indexOf(next), 1);
    void next()
      .catch(() => undefined)
      .finally(() => whenIdle(step));
  };
  globalThis.setTimeout(() => whenIdle(step), startDelayMs);
}

/** Test hook. */
export function resetIdlePreload(): void {
  idleStarted = false;
}
