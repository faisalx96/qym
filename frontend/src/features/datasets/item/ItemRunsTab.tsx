/** Item → Runs tab: stat strip + sortable table of every run that evaluated this item. */
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useItemRuns, type Dataset, type DatasetVersion, type ItemRunRow } from '@/api/datasets';
import { runPath } from '@/app/routes';
import { keepInPlace } from '@/lib/keepInPlace';
import { tableLoading, useDelayedPending } from '@/lib/pending';
import {
  Bone,
  Button,
  DataTable,
  EmptyState,
  Icon,
  RelativeTime,
  ScoreValue,
  StatStrip,
  StatusCell,
  Text,
  type Column,
  type SortState,
} from '@/ui';
import { Preview } from '../detail/ItemsTab';
import { useCachedListItem } from '../lib/cachedItem';
import { formatLatency, previewValue } from '../lib/itemValue';
import { metricDir } from '../lib/metricDir';
import styles from './ItemRunsTab.module.css';

export function ItemRunsTab({
  slug,
  dataset,
  version,
  itemId,
  runCount,
}: {
  slug: string;
  dataset: Dataset;
  version: DatasetVersion;
  itemId: string;
  /** The item's run count (from the item): the skeleton draws that many rows and the footer counts them. */
  runCount?: number;
}) {
  const navigate = useNavigate();
  // The items list (usually cached: the user came from it) has this item's metric names; the pending strip and table
  // draw those cells and columns, so they keep their place when the runs arrive.
  const summary = useCachedListItem(slug, dataset.slug, version.version, itemId)?.result_summary;
  const query = useItemRuns(slug, dataset.slug, version.version, itemId);
  const showSkeleton = useDelayedPending(query.isPending);
  const [sort, setSort] = useState<SortState>({ key: 'date', direction: 'desc' });
  const [expandAll, setExpandAll] = useState(false);
  const metrics = useMemo(
    () => Object.keys(query.data?.aggregates.metrics ?? summary?.metrics ?? {}),
    [query.data, summary],
  );
  const rows = useMemo(() => {
    const list = [...(query.data?.runs ?? [])];
    const dir = sort.direction === 'asc' ? 1 : -1;
    const score = (r: ItemRunRow, m: string) =>
      r.scores.find((s) => s.metric_name === m)?.score_numeric ?? -Infinity;
    list.sort((a, b) => {
      switch (sort.key) {
        case 'name':
          return a.run_name.localeCompare(b.run_name) * dir;
        case 'model':
          return String(a.model ?? '').localeCompare(String(b.model ?? '')) * dir;
        case 'latency':
          return ((a.latency_ms ?? -1) - (b.latency_ms ?? -1)) * dir;
        case 'date':
          return (
            (Date.parse(a.completed_at ?? a.created_at) - Date.parse(b.completed_at ?? b.created_at)) * dir
          );
        default:
          if (sort.key.startsWith('metric:')) {
            const m = sort.key.slice(7);
            return (score(a, m) - score(b, m)) * dir;
          }
          return 0;
      }
    });
    return list;
  }, [query.data, sort]);

  const columns: Column<ItemRunRow>[] = [
    {
      id: 'name',
      header: 'Run name',
      sort: 'name',
      flex: true,
      minWidth: 200,
      pin: 'start',
      hideable: false,
      priority: 1,
      cell: (r) => (
        <Link
          to={`${runPath(slug, r.run_id)}?item=${encodeURIComponent(r.item_id)}`}
          className={styles.runLink}
          data-link="name"
          data-row-primary="" // cv4 E13
        >
          {r.run_name || r.external_run_id || r.run_id}
        </Link>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      type: 'status',
      width: 110,
      priority: 1,
      cell: (r) => <StatusCell status={r.status} />,
    },
    {
      id: 'date',
      header: 'Run date',
      type: 'date',
      sort: 'date',
      width: 130,
      priority: 2,
      cell: (r) => <RelativeTime iso={r.completed_at ?? r.created_at} />,
    },
    { id: 'model', header: 'Model', sort: 'model', width: 150, priority: 2, cell: (r) => r.model ?? '—' },
    {
      id: 'output',
      header: (
        <span className={styles.outputHead}>
          Output
          <Button
            variant="neutral"
            size="sm"
            onPress={(e) => keepInPlace(e.target, () => setExpandAll((v) => !v))}
          >
            {expandAll ? 'Collapse' : 'Expand'}
          </Button>
        </span>
      ),
      flex: true,
      minWidth: 220,
      wrap: expandAll ? undefined : 2,
      priority: 3,
      cell: (r) =>
        r.error ? (
          <Text as="span" variant="sm" tone="danger">
            {previewValue(r.error, 200)}
          </Text>
        ) : expandAll ? (
          <pre className={styles.outputFull}>{previewValue(r.output, 4000)}</pre>
        ) : (
          <Preview value={r.output} />
        ),
    },
    {
      id: 'latency',
      header: 'Latency',
      type: 'duration',
      sort: 'latency',
      width: 90,
      priority: 3,
      cell: (r) => formatLatency(r.latency_ms),
    },
    ...metrics.map((m): Column<ItemRunRow> => ({
      id: `metric:${m}`,
      header: m,
      group: 'Metrics',
      type: 'score',
      sort: `metric:${m}`,
      width: 130,
      align: 'center',
      priority: 2,
      cell: (r) => {
        const s = r.scores.find((x) => x.metric_name === m);
        return (
          <ScoreValue
            variant="plain"
            value={s?.score_numeric ?? null}
            direction={metricDir(r.metric_directions?.[m])}
            error={r.error ? 'task' : s && s.score_numeric === null ? 'metric' : null}
          />
        );
      },
    })),
    {
      id: 'trace',
      header: 'Trace',
      width: 80,
      cell: (r) =>
        r.trace_id || r.trace_url ? (
          <Link
            to={`${runPath(slug, r.run_id)}?item=${encodeURIComponent(r.item_id)}&trace=1`}
            className={styles.runLink}
            data-link="name"
          >
            Trace
          </Link>
        ) : (
          '—'
        ),
    },
  ];

  const agg = query.data?.aggregates;
  if (query.data && !query.data.runs.length)
    return <EmptyState compact title="No runs evaluated this item yet" />;
  // The item says it has no runs: the loaded tab is the empty state, so draw it at once instead of a table frame.
  if (query.isPending && runCount === 0)
    return <EmptyState compact title="No runs evaluated this item yet" />;
  const pendingRows = Math.max(1, runCount ?? 1);

  return (
    <div className={styles.wrap}>
      {/* The aggregates strip is one line at every count: its frame shows while the runs load (no push-down). */}
      <StatStrip
        aria-label="Run aggregates"
        variant="compact-header"
        items={
          agg
            ? [
                { label: 'Runs', value: agg.run_count, icon: <Icon name="chart" size={12} /> },
                {
                  label: 'Errors',
                  value: agg.error_count,
                  tone: agg.error_count ? 'danger' : undefined,
                  icon: <Icon name="warning" size={12} />,
                },
                {
                  label: 'Avg latency',
                  value: formatLatency(agg.avg_latency_ms),
                  icon: <Icon name="clock" size={12} />,
                },
                ...metrics.map((m) => ({
                  label: m,
                  icon: <Icon name="shield" size={12} />,
                  value: (
                    <ScoreValue
                      value={agg.metrics[m]?.avg ?? null}
                      direction={metricDir(agg.metric_directions?.[m])}
                    />
                  ),
                })),
              ]
            : [
                { label: 'Runs', value: runCount ?? <Bone w="2ch" />, icon: <Icon name="chart" size={12} /> },
                { label: 'Errors', value: <Bone w="2ch" />, icon: <Icon name="warning" size={12} /> },
                { label: 'Avg latency', value: <Bone w="5ch" />, icon: <Icon name="clock" size={12} /> },
                ...metrics.map((m) => ({
                  label: m,
                  icon: <Icon name="shield" size={12} />,
                  value: <Bone w="6ch" />,
                })),
              ]
        }
      />
      <DataTable<ItemRunRow>
        aria-label="Runs for this item"
        storageKey="datasets.item.runs.v4"
        groupBand={false}
        rows={rows}
        rowKey={(r) => r.run_id}
        sort={sort}
        onSortChange={(s) => s && setSort(s)}
        columns={columns}
        loading={tableLoading(query.isPending, showSkeleton)}
        skeletonRows={pendingRows}
        error={query.isError ? query.error : undefined}
        errorTitle="Couldn’t load runs of this item"
        onRetry={() => void query.refetch()}
        rowHref={(r) => `${runPath(slug, r.run_id)}?item=${encodeURIComponent(r.item_id)}`}
        onRowOpen={(r) => navigate(`${runPath(slug, r.run_id)}?item=${encodeURIComponent(r.item_id)}`)}
        density="regular"
      >
        <DataTable.Footer
          pagination={{
            total: query.isPending ? (runCount ?? 0) : rows.length,
            page: 1,
            pageSize: Math.max(1, query.isPending ? (runCount ?? 0) : rows.length),
            noun: 'runs',
            onPageChange: () => {},
          }}
        />
      </DataTable>
    </div>
  );
}
