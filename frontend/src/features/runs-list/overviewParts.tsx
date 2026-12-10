/**
 * The Overview page's panels (Card, Part, the runs lists) and their loading frames. They live outside the lazy page
 * chunk so the route skeleton (shown before the account, the project or the chunk has loaded) draws the same boxes as
 * the loaded page (skeleton redesign).
 */
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { PendingCorrection, RunRow } from '@/api/dashboardTypes';
import {
  Bone,
  DataTable,
  EmptyState,
  ErrorState,
  Flag,
  Icon,
  PageHeader,
  RunName,
  RunStatusBadge,
  SegmentedControl,
  SkeletonFrame,
  StatStrip,
  TaskTag,
  Text,
  Card as UiCard,
  type Column,
  type IconName,
} from '@/ui';
import { constrained } from '@/features/shell/layout';
import { projectPath, runPath } from '@/app/routes';
import { formatRelative } from '@/lib/format';
import { hintedRows, readLastCount } from '@/lib/lastCount';
import { textDirAttrs } from '@/lib/text';
import { ModelCell, Mono, OwnerCell, StatusCell } from './cells';
import { pendingIssue } from './pendingReview';
import { isActiveRun } from './polling';
import styles from './OverviewPage.module.css';
import trendStyles from './TrendChart.module.css';

type QueryLike = {
  isError: boolean;
  isPending: boolean;
  error: unknown;
  refetch: () => unknown;
  data?: unknown;
};

const noop = () => undefined;

export const ORIGIN_OPTIONS = [
  { value: 'all' as const, label: 'All' },
  { value: 'official' as const, label: 'Official' },
  { value: 'local' as const, label: 'Local' },
];
export const DAYS_OPTIONS = [
  { value: '7' as const, label: '7d' },
  { value: '30' as const, label: '30d' },
  { value: '90' as const, label: '90d' },
];

type KpiKey = 'runs' | 'execution_success' | 'runs_with_errors' | 'models' | 'items';
export const KPI_ICON: Record<KpiKey, IconName> = {
  runs: 'chart',
  execution_success: 'check',
  runs_with_errors: 'warning',
  models: 'feedback',
  items: 'list',
};

const KPI_NAMES: [KpiKey, string][] = [
  ['runs', 'Runs'],
  ['execution_success', 'Execution success'],
  ['runs_with_errors', 'Runs with errors'],
  ['models', 'Models'],
  ['items', 'Items'],
];

/** The KPI strip with its five labels, their icons and bone values; only Runs has a sub line ("N approved"). */
export function KpiStripSkeleton() {
  return (
    <StatStrip
      aria-label="Project KPIs"
      aria-busy="true"
      items={KPI_NAMES.map(([key, label]) => ({
        key,
        label,
        value: <Bone w="5ch" />,
        icon: <Icon name={KPI_ICON[key]} />,
        sub: key === 'runs' ? <Bone w="10ch" /> : undefined,
        help: 'Loading',
      }))}
    />
  );
}

/** Last-count hint names of the Overview parts (lib/lastCount.ts). */
export const OVERVIEW_COUNT = {
  trend: (days: string) => `overview-trend-${days}d`,
  live: 'overview-live',
  recent: 'overview-recent',
  pending: 'overview-pending',
  approved: 'overview-approved',
} as const;

/**
 * What each Overview part showed the last time it loaded in this project: the rows of each list (capped at the limit
 * the part asks for) and whether the Trend was its empty state. An unknown project draws the common case.
 */
export function overviewHints(slug: string, days = '7') {
  return {
    trendEmpty: readLastCount(OVERVIEW_COUNT.trend(days), slug) === 0,
    live: hintedRows(readLastCount(OVERVIEW_COUNT.live, slug), 8, 0),
    recent: Math.max(1, hintedRows(readLastCount(OVERVIEW_COUNT.recent, slug), 5, 5)),
    pending: hintedRows(readLastCount(OVERVIEW_COUNT.pending, slug), 6, 0),
    approved: hintedRows(readLastCount(OVERVIEW_COUNT.approved, slug), 5, 0),
  };
}

/** A compact EmptyState with bones for its title and line: the loaded empty part's own box. */
export function EmptySkeleton() {
  return <EmptyState compact title={<Bone w="16ch" />} body={<Bone w="44ch" />} />;
}

/** A runs list part while it loads: `rows` bone rows under the real header, or the empty state's box at zero. */
export function RunsListSkeleton({
  slug,
  kind,
  label,
  rows,
}: {
  slug: string;
  kind: 'live' | 'recent' | 'approved';
  label: string;
  rows: number;
}) {
  if (rows === 0) return <EmptySkeleton />;
  return <RunsList slug={slug} rows={[]} kind={kind} label={label} loading skeletonRows={rows} />;
}

/**
 * The trend body: the headline value, the change and the summary line, then the chart's own height. `empty`: the
 * last load of this range had no finished runs, so the frame is the empty state's box.
 */
export function TrendSkeleton({ empty = false }: { empty?: boolean }) {
  if (empty) return <EmptySkeleton />;
  return (
    <>
      <div className={styles.trendHead}>
        <Text variant="xl" as="div" mono className={styles.trendValue}>
          <Bone w="6ch" />
        </Text>
        <Text variant="sm" as="span">
          <Bone w="18ch" />
        </Text>
        <Text variant="sm" as="span">
          <Bone w="30ch" />
        </Text>
      </div>
      <figure className={trendStyles.figure}>
        <Text variant="sm" as="div" className={trendStyles.panelLabel}>
          <Bone w="16ch" />
        </Text>
        <Bone block w="100%" h={258} />
        <figcaption className={trendStyles.caption}>
          <Text variant="sm" tone="muted" as="span">
            Focus the chart and use ← → to read each day.
          </Text>
        </figcaption>
      </figure>
    </>
  );
}

/** Pending reviews: the list's rows (id, finding and input preview). */
export function ReviewsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <ul className={styles.reviews}>
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className={styles.review}>
          <Text variant="sm" as="span" mono>
            <Bone w="4ch" />
          </Text>
          <span className={styles.reviewBody}>
            <Text variant="sm" as="span">
              <Bone w={`${18 + ((i * 7) % 12)}ch`} />
            </Text>
            <Text variant="sm" as="span">
              <Bone w={`${26 + ((i * 11) % 16)}ch`} />
            </Text>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The panels below the KPI strip, every query still loading (the counts the parts last loaded with). */
export function OverviewPanels({
  slug,
  readOnly,
  days = '7',
}: {
  slug: string;
  readOnly?: boolean;
  /** The Trend range from the URL (OverviewPage reads `range`). */
  days?: '7' | '30' | '90';
}) {
  const hint = overviewHints(slug, days);
  return (
    <>
      <Card
        title="Trend"
        description={<Bone w="44ch" />}
        to={projectPath(slug)}
        hideViewAll
        aside={
          <div className={styles.trendControls}>
            <SegmentedControl label="Trend range" value={days} onChange={noop} options={DAYS_OPTIONS} />
          </div>
        }
        skeleton={<TrendSkeleton empty={hint.trendEmpty} />}
      >
        {null}
      </Card>
      <UiCard compact flush>
        <div className={styles.group}>
          <Part
            title="Live runs"
            to={projectPath(slug)}
            skeleton={
              hint.live ? (
                <RunsList
                  slug={slug}
                  rows={[]}
                  kind="live"
                  label="Live runs"
                  loading
                  skeletonRows={hint.live}
                />
              ) : null
            }
          >
            {null}
          </Part>
          <Part
            title="Recent runs"
            to={projectPath(slug)}
            skeleton={<RunsListSkeleton slug={slug} kind="recent" label="Recent runs" rows={hint.recent} />}
          >
            {null}
          </Part>
        </div>
      </UiCard>
      <UiCard compact flush>
        <div className={styles.group} data-pair="">
          {readOnly ? null : (
            <Part
              title="Pending reviews"
              description="Corrections waiting for a reviewer"
              to={projectPath(slug, 'reviews')}
              skeleton={hint.pending ? <ReviewsSkeleton rows={hint.pending} /> : <EmptySkeleton />}
            >
              {null}
            </Part>
          )}
          <Part
            title="Approved runs"
            to={projectPath(slug)}
            skeleton={
              <RunsListSkeleton slug={slug} kind="approved" label="Approved runs" rows={hint.approved} />
            }
          >
            {null}
          </Part>
        </div>
      </UiCard>
    </>
  );
}

/** The whole Overview page before the project (or the page's chunk) has loaded. */
export function OverviewSkeleton({ slug }: { slug: string }) {
  // The page's origin and range come from the URL; the frame shows the same picks (OverviewPage).
  const [params] = useSearchParams();
  const originParam = params.get('origin');
  const origin = originParam === 'official' || originParam === 'local' ? originParam : 'all';
  const range = params.get('range');
  const days = range === '30d' ? '30' : range === '90d' ? '90' : '7';
  return (
    <div className={constrained} aria-busy="true" {...({ inert: '' } as Record<string, string>)}>
      <PageHeader
        title="Dashboard"
        description="Project overview and recent activity."
        actions={<SegmentedControl label="Origin" value={origin} onChange={noop} options={ORIGIN_OPTIONS} />}
      />
      <div className={styles.screen} style={{ padding: 0 }}>
        <KpiStripSkeleton />
        <OverviewPanels slug={slug} days={days} />
      </div>
    </div>
  );
}

export function PendingReviewText({ c }: { c: PendingCorrection }) {
  const issue = pendingIssue(c);
  return (
    <span className={styles.reviewBody}>
      <Text variant="sm" tone="secondary" as="span" className={styles.reviewText}>
        {issue ? (
          <>
            {issue.category ? (
              <Text as="span" variant="sm" weight={600}>
                {issue.category}
              </Text>
            ) : null}
            {issue.category && issue.finding ? ' · ' : null}
            {issue.finding}
          </>
        ) : (
          '—'
        )}
      </Text>
      {c.input_preview ? (
        <Text variant="sm" tone="muted" as="span" className={styles.reviewText} title={c.input_preview}>
          {c.input_preview}
        </Text>
      ) : null}
    </span>
  );
}

function RunLink({ slug, row }: { slug: string; row: RunRow }) {
  const link = (
    <RunName
      to={runPath(slug, row.run_id)}
      name={row.external_run_id || row.run_name}
      runId={row.run_id}
      {...textDirAttrs(row.external_run_id || row.run_name)}
    />
  );
  if (row.origin !== 'official') return link;
  return (
    <span className={styles.runLine}>
      {link}
      <Flag tone="info" icon="shield" title="Run launched by an official experiment">
        Official
      </Flag>
    </span>
  );
}

/**
 * Items done out of total, with the pass of a repeat run first; this is progress, not successes. The column is named
 * Progress, so the pass is not read as a count of items (C225).
 */
function itemProgress(r: RunRow): string {
  const done = `${r.progress_completed}/${r.progress_total ?? r.total_items} items`;
  if (r.samples <= 1) return done;
  const pass = Math.min((r.last_completed_pass ?? 0) + (isActiveRun(r) ? 1 : 0), r.samples);
  return `pass ${pass}/${r.samples} · ${done}`;
}

/**
 * One line per run (round 10: the task, dataset and model tags under the name read as clutter): the name, then a column
 * each for task and model, the owner, the status and the date. The columns fit their content. Approved runs sit in a
 * half-width column, so they keep the name, the user and the date.
 */
export function RunsList({
  slug,
  rows,
  kind,
  label,
  loading,
  skeletonRows,
}: {
  slug: string;
  rows: RunRow[];
  kind: 'live' | 'recent' | 'approved';
  label: string;
  /** Bone rows under the real header (the limit the part asks for). */
  loading?: boolean;
  skeletonRows?: number;
}) {
  const wide = kind !== 'approved';
  const columns: Column<RunRow>[] = [
    {
      id: 'run',
      header: 'Run',
      type: 'id',
      flex: true,
      minWidth: 140,
      priority: 1,
      cell: (r) => <RunLink slug={slug} row={r} />,
    },
    ...(wide
      ? [
          {
            id: 'task',
            header: 'Task',
            priority: 2 as const,
            cell: (r: RunRow) => <TaskTag name={r.task_name} />,
          },
          {
            id: 'model',
            header: 'Model',
            priority: 3 as const,
            cell: (r: RunRow) => <ModelCell row={r} />,
          },
        ]
      : []),
    {
      id: 'owner',
      header: kind === 'live' ? 'Owner' : 'User',
      priority: 3,
      cell: (r) => <OwnerCell row={r} />,
    },
    ...(wide
      ? [
          {
            id: 'status',
            header: 'Status',
            type: 'status' as const,
            priority: 1 as const,
            cell: (r: RunRow) =>
              kind === 'live' ? <StatusCell row={r} /> : <RunStatusBadge status={r.status} />,
          },
          {
            id: 'items',
            header: 'Progress',
            type: 'number' as const,
            priority: 3 as const,
            cell: (r: RunRow) => <Mono>{itemProgress(r)}</Mono>,
          },
        ]
      : []),
    {
      id: 'date',
      header: kind === 'live' ? 'Updated' : 'Date',
      type: 'date',
      priority: 2,
      cell: (r) => formatRelative(kind === 'live' ? r.last_event_at : r.timestamp),
    },
  ];
  return (
    <DataTable<RunRow>
      aria-label={label}
      rows={rows}
      rowKey={(r) => r.run_id}
      variant="embedded"
      density="compact"
      densityLocked
      columns={columns}
      loading={loading}
      skeletonRows={skeletonRows}
    />
  );
}

/** One part of a panel: a title line (title, description, controls, View all), then its body or one empty line. */
export function Part({
  title,
  description,
  to,
  query,
  empty,
  skeleton,
  children,
}: {
  title: string;
  description?: string;
  to: string;
  query?: QueryLike;
  /** No rows: the title line says it (e.g. "No live runs") and the part has no body. */
  empty?: string;
  /** The body while the query loads: the loaded body's own frame with bones (skeleton redesign). `null`: the part
   * last loaded empty, so it has no body while it loads either (its empty note joins the title line). */
  skeleton?: ReactNode;
  children: ReactNode;
}) {
  const failed = query?.isError && !query.data;
  const loading = !query || (query.isPending && !query.data);
  return (
    <section aria-label={title} className={styles.part}>
      <header className={styles.partHead}>
        <div className={styles.cardTitle}>
          <Text variant="lg" as="h2">
            {title}
          </Text>
          {description ? (
            <Text variant="sm" tone="muted" as="p">
              {description}
            </Text>
          ) : null}
        </div>
        {empty && !failed && !loading ? (
          <Text variant="sm" tone="muted" as="span" className={styles.partEmpty}>
            {empty}
          </Text>
        ) : null}
        <Link to={to} className={styles.viewAll}>
          View all <Icon name="chevron-right" size={12} aria-hidden />
          <span className={styles.srOnly}> {title}</span>
        </Link>
      </header>
      {failed ? (
        <ErrorState
          compact
          error={query.error}
          title={`Couldn’t load ${title.toLowerCase()}`}
          onRetry={() => query.refetch()}
        />
      ) : loading ? (
        skeleton === null ? null : (
          <SkeletonFrame label={`Loading ${title.toLowerCase()}`} className={styles.partBody}>
            {skeleton ?? <Bone block w="60%" />}
          </SkeletonFrame>
        )
      ) : empty ? null : (
        <div className={styles.partBody}>{children}</div>
      )}
    </section>
  );
}

export function Card({
  title,
  description,
  to,
  aside,
  query,
  hideViewAll,
  skeleton,
  children,
}: {
  title: string;
  description?: ReactNode;
  to: string;
  aside?: ReactNode;
  query?: QueryLike;
  hideViewAll?: boolean;
  /** The body while the query loads (skeleton redesign). */
  skeleton?: ReactNode;
  children: ReactNode;
}) {
  return (
    <UiCard
      as="section"
      compact
      aria-label={title}
      header={
        <header className={styles.cardHead}>
          <div className={styles.cardTitle}>
            <Text variant="lg" as="h2">
              {title}
            </Text>
            {description ? (
              <Text variant="sm" tone="muted" as="p">
                {description}
              </Text>
            ) : null}
          </div>
          {aside}
          {!hideViewAll ? (
            <Link to={to} className={styles.viewAll}>
              View all <Icon name="chevron-right" size={12} aria-hidden />
              <span className={styles.srOnly}> {title}</span>
            </Link>
          ) : null}
        </header>
      }
    >
      <div className={styles.cardBody}>
        {query?.isError && !query.data ? (
          <ErrorState
            compact
            error={query.error}
            title={`Couldn’t load ${title.toLowerCase()}`}
            onRetry={() => query.refetch()}
          />
        ) : !query || (query.isPending && !query.data) ? (
          <SkeletonFrame label={`Loading ${title.toLowerCase()}`}>
            {skeleton ?? <Bone block w="60%" />}
          </SkeletonFrame>
        ) : (
          children
        )}
      </div>
    </UiCard>
  );
}
