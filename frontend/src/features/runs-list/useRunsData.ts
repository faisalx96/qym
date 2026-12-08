/** Runs data for one view: filters → overview (facets, metrics, KPIs) + page + pinned rows, live cadence, revision sync. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOverview, useRunsPage, type RunsBody } from '@/api/dashboard';
import type { RunRow, RunsPage } from '@/api/dashboardTypes';
import { collatedColumn, collation, DEFAULT_SORT } from '@/lib/runs-order';
import { KEYS, readJson, writeJson } from '@/lib/storage';
import { buildColumns, sortColumnVisible } from './columns';
import { useRefetchOnVisible, useRunsCadence } from './polling';
import { DEFAULT_VIEW, filterKey, PAGE_SIZE, viewToFilters, type RunsView } from './urlState';

export function useRunsData(
  slug: string,
  view: RunsView,
  visibleKeys: Set<string> | null,
  pinnedIds: string[],
  pageSize: number = PAGE_SIZE,
  hidden: Set<string> | null = null,
  /** Restrict every request to these runs (a bookmark group's page); undefined is the whole project. */
  runIds?: readonly string[],
) {
  const key = filterKey(view);
  const runIdsKey = runIds ? JSON.stringify(runIds) : null;
  const filters = useMemo(() => {
    const base = viewToFilters({ ...DEFAULT_VIEW, ...JSON.parse(key) } as RunsView);
    return runIdsKey ? { ...base, run_ids: JSON.parse(runIdsKey) as string[] } : base;
  }, [key, runIdsKey]);

  const overviewQ = useOverview(slug, filters);
  const overview = overviewQ.data;
  // Skeleton redesign: until the overview lands, the table takes the columns it last loaded with for this project, so
  // its skeleton has the loaded column set and order (not the no-metrics order, which moved every column on arrival).
  const last = useMemo(() => (overview ? null : readLastColumns(slug)), [overview, slug]);

  // Metrics/trace columns come from the overview; a hidden sort column falls back to time-desc. The score columns are the
  // metrics of the filtered runs (`metrics`), not of the whole project (`all_metrics`): a filter that leaves one dataset
  // drops the scores none of its runs has (round 10).
  const metrics = overview ? (overview.metrics ?? overview.all_metrics) : last?.metrics;
  const traceWithData = useMemo(
    () =>
      new Set<string>(
        (overview ? overview.has_trace_stats : last?.trace)
          ? ['avg_tokens', 'avg_llm_calls', 'avg_tool_calls', 'tool_success_rate']
          : [],
      ),
    [overview, last?.trace],
  );
  // C028: a metric the SDK declares as primary leads the scores; C223: Experiment and Version hide by default when no
  // run in the filtered scope has one (an experiment run is an official run; a version is a git commit).
  const specs = overview?.metric_specs;
  const mainMetric = useMemo(
    () =>
      overview
        ? ((metrics ?? []).find((m) => specs?.[m]?.primary === true) ?? null)
        : (last?.mainMetric ?? null),
    [overview, metrics, specs, last?.mainMetric],
  );
  const hasOfficial = overview
    ? (overview.facets?.origins ?? []).includes('official')
    : (last?.experiment ?? true);
  const hasVersion = overview
    ? (overview.sort_values?.git_commits ?? []).some(Boolean)
    : (last?.version ?? true);
  useEffect(() => {
    if (!overview) return;
    writeJson(KEYS.runsLastColumns(slug), {
      metrics: metrics ?? [],
      mainMetric,
      trace: Boolean(overview.has_trace_stats),
      experiment: hasOfficial,
      version: hasVersion,
    } satisfies LastColumns);
  }, [overview, slug, metrics, mainMetric, hasOfficial, hasVersion]);
  const columnOptions = useMemo(
    () => ({ mainMetric, withData: { experiment: hasOfficial, version: hasVersion } }),
    [mainMetric, hasOfficial, hasVersion],
  );
  const columnSet = useMemo(
    () => buildColumns(metrics ?? [], traceWithData, visibleKeys, hidden, columnOptions),
    [metrics, traceWithData, visibleKeys, hidden, columnOptions],
  );
  // What the table hides until the user chooses: the legacy session set, else trace stats, Experiment and Version
  // without data.
  const defaultHidden = useMemo(() => {
    const set = buildColumns(metrics ?? [], traceWithData, visibleKeys, null, columnOptions);
    const shown = new Set(set.visible.map((c) => c.id));
    return new Set(set.all.filter((c) => !shown.has(c.id)).map((c) => c.id));
  }, [metrics, traceWithData, visibleKeys, columnOptions]);
  // A metric/trace sort waits for the overview (the column set is empty until it lands): no flash of time-desc.
  const needsColumns = /^(metric-|trace-)/.test(view.sort);
  const columnsKnown = !needsColumns || Boolean(overview);
  const sort = !columnsKnown || sortColumnVisible(view.sort, columnSet.visible) ? view.sort : DEFAULT_SORT;

  const column = collatedColumn(sort);
  const order = column
    ? collation(sort, overview?.sort_values?.[column as keyof NonNullable<typeof overview>['sort_values']])
    : null;
  const ready = (!column || Boolean(overview)) && columnsKnown;

  const body: RunsBody = {
    project_slug: slug,
    filters,
    sort,
    limit: pageSize,
    offset: (view.page - 1) * pageSize,
    ids: [],
    include_overview: false,
    collation: order,
  };
  const cadence = useRef<number | false>(60_000);
  const runsQ = useRunsPage(body, { enabled: ready, refetchInterval: () => cadence.current });
  // A failed page request keeps the last rows that did load (dimmed, under the stale banner)
  // instead of replacing the table with an error.
  const bodyKey = JSON.stringify(body);
  const [good, setGood] = useState<{ key: string; filters: string; data: RunsPage; at: number } | null>(null);
  if (runsQ.data && !runsQ.isPlaceholderData && good?.data !== runsQ.data)
    setGood({
      key: bodyKey,
      filters: `${key}\u0002${runIdsKey ?? ''}`,
      data: runsQ.data,
      at: runsQ.dataUpdatedAt,
    });
  const failed = runsQ.isError;
  const data = runsQ.data ?? (failed ? good?.data : undefined);
  /** The request that failed asked for a different view than the rows on screen. */
  const viewNotApplied = failed && Boolean(good) && good!.key !== bodyKey;
  const refetch = runsQ.refetch;
  const onAnnounce = useCallback(() => void refetch(), [refetch]);
  const interval = useRunsCadence(
    { rows: data?.rows ?? [], freshness: data?.freshness, hasActiveRuns: overview?.has_active_runs },
    onAnnounce,
  );
  useEffect(() => {
    cadence.current = interval;
  }, [interval]);
  useRefetchOnVisible(onAnnounce);

  // The overview (facets, KPIs, metric list) is refetched only when the catalog revision moved.
  const rev = data?.catalog_revision ?? data?.revision;
  const overviewRev = overview?.catalog_revision ?? overview?.revision;
  const requestedRev = useRef<unknown>(undefined);
  const refetchOverview = overviewQ.refetch;
  useEffect(() => {
    if (rev === undefined || overviewRev === undefined || rev === overviewRev || requestedRev.current === rev)
      return;
    requestedRev.current = rev;
    void refetchOverview();
  }, [rev, overviewRev, refetchOverview]);

  // Off-page selected runs (Compare / Delete need their rows): one `ids` round trip, ≤100.
  const pageIds = useMemo(() => new Set((data?.rows ?? []).map((r) => r.run_id)), [data?.rows]);
  const offPage = useMemo(
    () =>
      pinnedIds
        .filter((id) => !pageIds.has(id))
        .slice(0, 100)
        .sort(),
    [pinnedIds, pageIds],
  );
  const pinnedQ = useRunsPage(
    { project_slug: slug, filters: {}, sort: DEFAULT_SORT, limit: 1, offset: 0, ids: offPage },
    { enabled: offPage.length > 0 && Boolean(data), keepPrevious: false },
  );
  const pinnedRows: RunRow[] = useMemo(() => pinnedQ.data?.pinned_rows ?? [], [pinnedQ.data]);

  return {
    filters,
    overviewQ,
    overview,
    runsQ,
    data,
    rows: data?.rows ?? [],
    total: data?.total_runs ?? 0,
    projectTotal: data?.total_count ?? overview?.total_count ?? 0,
    columnSet,
    defaultHidden,
    sort,
    pinnedRows,
    pinnedReady: offPage.length === 0 || pinnedQ.isSuccess,
    offPageCount: offPage.length,
    refetch,
    viewNotApplied,
    /** The filters of the rows on screen (not of a request still in flight): the table fits its columns again when
     *  this changes. */
    shownFilters: good?.filters,
    updatedAt: runsQ.dataUpdatedAt
      ? new Date(runsQ.dataUpdatedAt)
      : failed && good
        ? new Date(good.at)
        : null,
  };
}

export interface LastColumns {
  metrics: string[];
  mainMetric: string | null;
  trace: boolean;
  experiment: boolean;
  version: boolean;
}

export function readLastColumns(slug: string): LastColumns | null {
  const v = readJson<LastColumns | null>(KEYS.runsLastColumns(slug), null);
  return v && Array.isArray(v.metrics) ? v : null;
}
