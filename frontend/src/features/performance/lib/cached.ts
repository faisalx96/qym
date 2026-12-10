/**
 * Performance area: what the reads already in the cache know about a page before its own read answers, so the page's
 * loading frame can take the loaded shape (a run's row, the runner's state).
 */
import type { QueryClient } from '@tanstack/react-query';
import { performanceKeys, type PerformanceRunnerStatus } from '@/api/performance';
import type { MixedPerformanceRunRow } from '@/api/performancePlatform';

type Cached = {
  rows?: unknown;
  runs?: { rows?: unknown };
  runner?: PerformanceRunnerStatus | null;
  targets?: unknown;
};

function cachedReads(client: QueryClient, slug: string): Cached[] {
  return client
    .getQueriesData<Cached>({ queryKey: performanceKeys.all(slug) })
    .map(([, data]) => data)
    .filter((data): data is Cached => typeof data === 'object' && data !== null);
}

/** The run's row in a cached runs list (the home page's or a runs table page), or undefined. */
export function cachedRunRow(
  client: QueryClient,
  slug: string,
  runId: string,
): MixedPerformanceRunRow | undefined {
  for (const data of cachedReads(client, slug)) {
    const rows = Array.isArray(data.rows) ? data.rows : Array.isArray(data.runs?.rows) ? data.runs.rows : [];
    const row = (rows as MixedPerformanceRunRow[]).find((item) => item?.id === runId);
    if (row) return row;
  }
  return undefined;
}

/**
 * The runner's state as a cached read (the home page or the Runner page) last saw it: none registered, offline (the
 * pages then open with a "not connected" notice) or online. Undefined when no read in the cache says.
 */
export function cachedRunnerState(
  client: QueryClient,
  slug: string,
): 'none' | 'offline' | 'online' | undefined {
  for (const data of cachedReads(client, slug)) {
    if (data.runner === undefined) continue;
    return data.runner === null ? 'none' : data.runner.fresh ? 'online' : 'offline';
  }
  return undefined;
}

/** How many targets a cached read (the Targets page, the home page) lists, or undefined. */
export function cachedTargetCount(client: QueryClient, slug: string): number | undefined {
  for (const data of cachedReads(client, slug)) if (Array.isArray(data.targets)) return data.targets.length;
  return undefined;
}
