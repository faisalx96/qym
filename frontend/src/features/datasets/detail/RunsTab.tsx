/** Dataset → Runs tab (brief 07 §2.9): runs evaluated on the active version. */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DATASET_RUNS_PAGE, useDatasetRuns, type DatasetRunRow, type DatasetVersion } from '@/api/datasets';
import { runPath } from '@/app/routes';
import { tableLoading, useDelayedPending } from '@/lib/pending';
import { DataTable, EmptyState, RelativeTime, ScoreValue, StatusCell, Text, type Column } from '@/ui';
import { formatLatency } from '../lib/itemValue';
import { RunOnVersionLink, SdkLine } from './RunOnVersion';
import { metricDir } from '../lib/metricDir';

export function RunsTab({
  slug,
  datasetRef,
  datasetName,
  version,
  canLaunch,
}: {
  slug: string;
  datasetRef: string;
  datasetName: string;
  version: DatasetVersion | null;
  /** The project has an active environment and the reader may launch: a published version offers a run (C130). */
  canLaunch: boolean;
}) {
  // The page belongs to one version: another version starts at page 1 (a stale offset showed an empty page).
  const versionKey = version?.version ?? null;
  const [paging, setPaging] = useState<{ version: string | null; page: number }>({
    version: versionKey,
    page: 1,
  });
  const page = paging.version === versionKey ? paging.page : 1;
  const setPage = (p: number) => setPaging({ version: versionKey, page: p });
  const query = useDatasetRuns(slug, datasetRef, versionKey, (page - 1) * DATASET_RUNS_PAGE);
  const showSkeleton = useDelayedPending(query.isPending);
  const navigate = useNavigate();
  const runs = query.data?.runs ?? [];
  // The version counts its runs: while the page loads, the skeleton draws that many rows (up to the page size) and the
  // footer counts them; a version with no runs shows its empty state at once.
  const knownTotal = version?.run_count ?? null;
  const knownEmpty = query.isPending && knownTotal === 0;
  const total = query.data?.total ?? knownTotal ?? 0;
  const pendingRows =
    knownTotal === null
      ? undefined
      : Math.max(1, Math.min(DATASET_RUNS_PAGE, knownTotal - (page - 1) * DATASET_RUNS_PAGE));
  const metrics = query.data?.metric_names ?? [];
  const columns: Column<DatasetRunRow>[] = [
    {
      id: 'name',
      header: 'Run name',
      flex: true,
      minWidth: 220,
      pin: 'start',
      hideable: false,
      priority: 1,
      cell: (r) => (
        // cv4 E13: the run name turns green while its row is hovered or focused
        <Text as="span" variant="md" weight={600} data-row-primary="">
          {r.run_name || r.external_run_id || r.id}
        </Text>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      type: 'status',
      width: 120,
      priority: 1,
      cell: (r) => <StatusCell status={r.status} />,
    },
    {
      id: 'date',
      header: 'Run date',
      type: 'date',
      width: 130,
      priority: 2,
      cell: (r) => <RelativeTime iso={r.completed_at ?? r.started_at} />,
    },
    { id: 'model', header: 'Model', width: 160, priority: 2, cell: (r) => r.model ?? '—' },
    {
      id: 'version',
      header: 'Version',
      type: 'id',
      width: 90,
      priority: 3,
      cell: (r) => r.version_label ?? '—',
    },
    {
      id: 'latency',
      header: 'Latency',
      type: 'duration',
      width: 90,
      priority: 3,
      cell: (r) => formatLatency(r.avg_latency_ms),
    },
    ...metrics.map((m): Column<DatasetRunRow> => ({
      id: `metric:${m}`,
      header: m,
      group: 'Metrics',
      type: 'score',
      width: 130,
      align: 'center',
      priority: 2,
      cell: (r) => (
        <ScoreValue
          variant="plain"
          value={r.metric_averages?.[m] ?? null}
          direction={metricDir(r.metric_directions?.[m])}
        />
      ),
    })),
  ];
  return (
    <div data-dataset-runs>
      <DataTable<DatasetRunRow>
        aria-label="Runs on this dataset"
        storageKey="datasets.runs.v3"
        groupBand={false}
        rows={runs}
        rowKey={(r) => r.id}
        rowHref={(r) => runPath(slug, r.id)}
        onRowOpen={(r) => navigate(runPath(slug, r.id))}
        columns={columns}
        loading={knownEmpty ? false : tableLoading(query.isPending, showSkeleton)}
        skeletonRows={pendingRows}
        error={query.isError ? query.error : undefined}
        errorTitle="Couldn’t load runs on this dataset"
        onRetry={() => void query.refetch()}
        empty={
          query.data || knownEmpty ? (
            <EmptyState
              title={version ? `No runs on ${version.version} yet` : 'No runs yet'}
              body={
                canLaunch && version?.status === 'published' ? (
                  'Run an experiment on this version, or point the SDK at the dataset.'
                ) : (
                  <>
                    Point the SDK at this dataset to see runs here:{' '}
                    <SdkLine slug={slug} datasetRef={datasetRef} />
                  </>
                )
              }
              action={
                canLaunch && version?.status === 'published' ? (
                  <RunOnVersionLink slug={slug} datasetName={datasetName} version={version.version} />
                ) : undefined
              }
            />
          ) : undefined
        }
      >
        <DataTable.Footer
          pagination={
            query.data || knownTotal !== null
              ? { total, page, pageSize: DATASET_RUNS_PAGE, noun: 'runs', onPageChange: setPage }
              : undefined
          }
        />
      </DataTable>
    </div>
  );
}
