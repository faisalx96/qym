import { liveTurnsCsvUrl, parseLiveFilters, useLiveTurns, type LiveMetricSpec } from '@/api/live';
import { useProjectContext } from '@/features/shell/ProjectContext';
import { useDocumentTitle } from '@/features/shell/hooks';
import { fullWidth } from '@/features/shell/layout';
import { useSearchParamsState } from '@/lib/url-state';
import { INERT, TableSkeleton, type SkeletonColumn } from '@/features/shell/skeletons/parts';
import { Bone, ErrorState, Icon, LinkButton, PageHeader } from '@/ui';
import { SourceControl } from './components/SourceControl';
import { TurnFilters } from './components/TurnFilters';
import { TurnsTable, scoreHeader } from './components/TurnsTable';
import { useCachedOverview, useLiveOverview } from './lib/overview';
import { filterChips, listedScoreColumns } from './lib/filters';
import styles from './turns.module.css';

export function LiveTurnsPage({ slug, source }: { slug: string; source: string }) {
  const { project } = useProjectContext();
  useDocumentTitle(`Turns · Live · ${project.name}`);
  const { params } = useSearchParamsState();
  const filters = { ...parseLiveFilters(params), page_size: 50 };
  const turns = useLiveTurns(slug, filters, source);
  const overview = useLiveOverview(slug, { source, day: filters.day });
  const pending = turns.isPending || overview.isPending;
  const cached = useCachedOverview(slug, source);
  const error = turns.isError ? turns.error : overview.isError ? overview.error : null;
  const dateChips = filterChips({ day: filters.day, from: filters.from, to: filters.to }, undefined, []);
  const dayLabel = dateChips.find((chip) => chip.key === 'day')?.label;
  const rangeLabel = dateChips.find((chip) => chip.key === 'from')?.label;
  const description = turns.data ? (
    dayLabel && overview.data ? (
      `${turns.data.total} turns on ${dayLabel}`
    ) : (
      `${turns.data.total} turns${rangeLabel ? ` · ${rangeLabel}` : ''}`
    )
  ) : pending ? (
    <Bone w="18ch" />
  ) : undefined;

  return (
    <div className={`${fullWidth} ${styles.page}`}>
      <div data-live-block="header">
        <PageHeader
          title="Turns"
          description={description}
          meta={[<SourceControl key="source" slug={slug} source={source} status={overview.data?.status} />]}
          actions={
            <LinkButton
              variant="accent"
              href={liveTurnsCsvUrl(slug, filters, source)}
              download
              icon={<Icon name="download" size={12} />}
              data-live-block="export"
            >
              Export CSV
            </LinkButton>
          }
        />
      </div>
      {error ? (
        <ErrorState
          error={error}
          title="Couldn’t load live turns"
          onRetry={() => {
            void turns.refetch();
            void overview.refetch();
          }}
        />
      ) : pending ? (
        <TurnsLoading scoreHeaders={scoreHeaders(cached?.specs)} />
      ) : turns.data && overview.data ? (
        <>
          <TurnFilters
            zone={overview.data.status.day_key_timezone}
            filters={filters}
            facets={turns.data.facets}
            specs={overview.data.specs}
            dayCount={overview.data.day.in_qym}
            days={overview.data.days.rows}
          />
          <TurnsTable
            zone={overview.data.status.day_key_timezone}
            slug={slug}
            source={source}
            filters={filters}
            data={turns.data}
            specs={overview.data.specs}
            refreshing={turns.isFetching}
          />
        </>
      ) : null}
    </div>
  );
}

/** The score columns' headers of the turns table (its first three listed metrics), or the usual three. */
function scoreHeaders(specs: LiveMetricSpec[] | undefined): string[] {
  return specs ? listedScoreColumns(specs).slice(0, 3).map(scoreHeader) : ['Success', 'Judge A', 'Judge B'];
}

/** The filters row and the turns table header with bone rows, while the turns and the day load. */
function TurnsLoading({ scoreHeaders: scores }: { scoreHeaders: string[] }) {
  const columns: SkeletonColumn[] = [
    { header: '', width: 36 },
    { header: 'Time', width: 120 },
    { header: 'Question', flex: true },
    { header: 'Diagnosis', width: 220 },
    ...scores.map((header) => ({ header, width: 88, type: 'number' as const })),
    { header: 'Latency', width: 88, type: 'number' },
    { header: 'Problems', width: 220 },
    { header: 'Turn', width: 64, type: 'number' },
  ];
  return (
    <>
      <div className={styles.filterBlock} {...INERT}>
        <div className={styles.filters}>
          <div className={styles.filterControls}>
            <Bone control w={260} />
            <Bone control w={96} />
            <Bone control w={96} />
          </div>
          {[44, 76, 104, 96, 96, 96, 112, 96, 124, 104, 136, 120, 116, 104, 96].map((w, i) => (
            <Bone key={i} control w={w} />
          ))}
        </div>
      </div>
      <div data-live-block="turns-table">
        <TableSkeleton label="Loading live turns" columns={columns} rows={10} density="comfortable" />
      </div>
    </>
  );
}

/** The turns page before the live sources are known: the real header and the loading table. */
export function LiveTurnsSkeleton() {
  return (
    <div className={`${fullWidth} ${styles.page}`}>
      <div data-live-block="header">
        <PageHeader
          title="Turns"
          description={<Bone w="18ch" />}
          meta={[<Bone key="source" w="20ch" />]}
          actions={
            <div {...INERT}>
              <LinkButton variant="accent" href="#" icon={<Icon name="download" size={12} />}>
                Export CSV
              </LinkButton>
            </div>
          }
        />
      </div>
      <TurnsLoading scoreHeaders={scoreHeaders(undefined)} />
    </div>
  );
}
