import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { liveOverviewQueryOptions, type LiveOverview } from '@/api/live';

type OverviewOptions = Parameters<typeof liveOverviewQueryOptions>[1];

/** Keep day/window changes steady, without showing another source's numbers. */
export function useLiveOverview(slug: string, options: OverviewOptions) {
  return useQuery({
    ...liveOverviewQueryOptions(slug, options),
    placeholderData: (previous, query) =>
      (query?.queryKey[4] as OverviewOptions | undefined)?.source === options.source
        ? keepPreviousData(previous)
        : undefined,
  });
}

/** The most recently loaded overview for this source supplies first-load row counts. */
export function useCachedOverview(slug: string, source: string) {
  const client = useQueryClient();
  const queries = client.getQueryCache().findAll({ queryKey: ['project', slug, 'live', 'overview'] });
  const latest = queries
    .filter(
      (query) => (query.queryKey[4] as OverviewOptions | undefined)?.source === source && query.state.data,
    )
    .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)[0];
  return latest?.state.data as LiveOverview | undefined;
}
