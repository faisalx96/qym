/**
 * The Overview page's panels (Card, Part, the runs lists) and their loading frames. They live outside the lazy page
 * chunk so the route skeleton (shown before the account, the project or the chunk has loaded) draws the same boxes as
 * the loaded page (skeleton redesign).
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { PendingCorrection, RunRow } from '@/api/dashboardTypes';
import {
  Bone,
  DataTable,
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
} from '@/ui';
import { constrained } from '@/features/shell/layout';
import { projectPath, runPath } from '@/app/routes';
import { formatRelative } from '@/lib/format';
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

const KPI_NAMES: [string, string][] = [
  ['runs', 'Runs'],
  ['execution_success', 'Execution success'],
  ['runs_with_errors', 'Runs with errors'],
  ['models', 'Models'],
  ['items', 'Items'],
];

/** The KPI strip with its five labels and bone values. */
export function KpiStripSkeleton() {
  return (
    <StatStrip
      aria-label="Project KPIs"
      aria-busy="true"
      items={KPI_NAMES.map(([key, label]) => ({
        key,
        label,
        value: <Bone w="5ch" />,
        sub: <Bone w={key === 'runs' ? '16ch' : '8ch'} />,
        help: 'Loading',
      }))}
    />
  );
}

/** The trend body: the headline value, the change and the summary line, then the chart's own height. */
export function TrendSkeleton() {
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

/** The panels below the KPI strip, every query still loading. */
export function OverviewPanels({ slug, readOnly }: { slug: string; readOnly?: boolean }) {
  return (
    <>
      <Card
        title="Trend"
        description={<Bone w="44ch" />}
        to={projectPath(slug)}
        hideViewAll
        aside={
          <div className={styles.trendControls}>
            <SegmentedControl label="Trend range" value="7" onChange={noop} options={DAYS_OPTIONS} />
          </div>
        }
        skeleton={<TrendSkeleton />}
      >
        {null}
      </Card>
      <UiCard compact flush>
        <div className={styles.group}>
          <Part
            title="Live runs"
            to={projectPath(slug)}
            skeleton={
              <RunsList slug={slug} rows={[]} kind="live" label="Live runs" loading skeletonRows={2} />
            }
          >
            {null}
          </Part>
          <Part
            title="Recent runs"
            to={projectPath(slug)}
            skeleton={
              <RunsList slug={slug} rows={[]} kind="recent" label="Recent runs" loading skeletonRows={5} />
            }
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
              skeleton={<ReviewsSkeleton />}
            >
              {null}
            </Part>
          )}
          <Part
            title="Approved runs"
            to={projectPath(slug)}
            skeleton={
              <RunsList
                slug={slug}
                rows={[]}
                kind="approved"
                label="Approved runs"
                loading
                skeletonRows={5}
              />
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
export function OverviewSkeleton({ slug, name }: { slug: string; name?: string }) {
  return (
    <div className={constrained} aria-busy="true" {...({ inert: '' } as Record<string, string>)}>
      <PageHeader
        title={name ?? <Bone w="14ch" />}
        description="Project overview and recent activity."
        actions={<SegmentedControl label="Origin" value="all" onChange={noop} options={ORIGIN_OPTIONS} />}
      />
      <div className={styles.screen} style={{ padding: 0 }}>
        <KpiStripSkeleton />
        <OverviewPanels slug={slug} />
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
  /** The body while the query loads: the loaded body's own frame with bones (skeleton redesign). */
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
        <SkeletonFrame label={`Loading ${title.toLowerCase()}`} className={styles.partBody}>
          {skeleton ?? <Bone block w="60%" />}
        </SkeletonFrame>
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
