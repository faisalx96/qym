/**
 * /projects/:slug/overview — KPI band, Trend, then two panels (round 10): Live and Recent runs together, and Pending
 * reviews beside Approved runs (brief 03 J8).
 */
import { useMemo } from 'react';
import { useKpis, usePendingCorrections, useRunsPage, useTrend } from '@/api/dashboard';
import type { DashboardFilters } from '@/api/dashboardTypes';
import {
  EmptyState,
  ErrorState,
  Icon,
  PageHeader,
  SegmentedControl,
  Select,
  StatStrip,
  Text,
  Card as UiCard,
} from '@/ui';
import { Link } from 'react-router-dom';
import { constrained, useDocumentTitle, useProjectContext } from '@/features/shell';
import { projectPath } from '@/app/routes';
import { kpiEntries, kpiScope } from '@/lib/kpis';
import { formatPercentValue, formatRelative } from '@/lib/format';
import { useRememberCount } from '@/lib/lastCount';
import { useSearchParamsState } from '@/lib/url-state';
import { modelKeyOf } from './model';
import { TrendChart } from './TrendChart';
import {
  Card,
  DAYS_OPTIONS,
  EmptySkeleton,
  KPI_ICON,
  KpiStripSkeleton,
  ORIGIN_OPTIONS,
  OVERVIEW_COUNT,
  overviewHints,
  Part,
  PendingReviewText,
  ReviewsSkeleton,
  RunsList,
  RunsListSkeleton,
  TrendSkeleton,
} from './overviewParts';
import { RunsCtx, type RunsCtxValue } from './context';
import { trendFormat, trendFormatDelta, trendIsRate } from './trendModel';
// Recharts is ~100 kB: load it only with the Overview page.
import styles from './OverviewPage.module.css';

const LIVE = ['RUNNING', 'PENDING'];
const NON_LIVE = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'COMPLETED', 'FAILED', 'STOPPED'];
type Origin = 'all' | 'official' | 'local';
type Days = '7' | '30' | '90';

export function OverviewPage() {
  const { slug, readOnly } = useProjectContext();
  useDocumentTitle('Dashboard');
  const { params, replaceUrlQuery } = useSearchParamsState();
  const origin = (
    ['official', 'local'].includes(params.get('origin') ?? '') ? params.get('origin') : 'all'
  ) as Origin;
  const rangeParam = params.get('range');
  const days = (rangeParam === '30d' ? '30' : rangeParam === '90d' ? '90' : '7') as Days;
  const task = params.get('task');
  const dataset = params.get('dataset');
  const filters = useMemo<DashboardFilters>(() => (origin === 'all' ? {} : { origins: [origin] }), [origin]);

  const kpisQ = useKpis(slug, filters, { refetchInterval: 30_000 });
  const kpis = kpisQ.data?.kpis;
  const updating = Boolean(kpisQ.data?.freshness.updating);

  const live = useRunsPage(
    {
      project_slug: slug,
      filters: { ...filters, statuses: LIVE },
      sort: 'activity-desc',
      limit: 8,
      offset: 0,
    },
    { refetchInterval: (): number => 10_000 },
  );
  const liveRows = live.data?.rows ?? [];
  const recent = useRunsPage(
    {
      project_slug: slug,
      filters: { ...filters, statuses: NON_LIVE },
      sort: 'created-desc',
      limit: 5,
      offset: 0,
    },
    { refetchInterval: updating ? 2000 : 60_000 },
  );
  const approved = useRunsPage(
    {
      project_slug: slug,
      filters: { ...filters, statuses: ['APPROVED'] },
      sort: 'created-desc',
      limit: 5,
      offset: 0,
    },
    { refetchInterval: updating ? 2000 : 60_000 },
  );
  const pending = usePendingCorrections(slug);
  const trendQ = useTrend(slug, Number(days) as 7 | 30 | 90, task, dataset, {
    refetchInterval: updating ? 2000 : 60_000,
  });
  const trend = trendQ.data;
  // Model colours follow first appearance across the lists on this page (the overview has no frequency index).
  const modelIndex = useMemo(() => {
    const index: Record<string, number> = {};
    for (const r of [
      ...(live.data?.rows ?? []),
      ...(recent.data?.rows ?? []),
      ...(approved.data?.rows ?? []),
    ]) {
      const key = modelKeyOf(r);
      if (!(key in index)) index[key] = Object.keys(index).length;
    }
    return index;
  }, [live.data?.rows, recent.data?.rows, approved.data?.rows]);
  const ctx = useMemo<RunsCtxValue>(
    () => ({ slug, listContext: '', metricTypes: {}, modelIndex, owners: {} }),
    [slug, modelIndex],
  );
  const scope = kpiScope(kpis);
  const approvedCount = approved.data?.total_runs;
  const entries = kpiEntries(kpis);
  const s = trend?.summary;
  const rate = trendIsRate(trend?.points.map((p) => p.metric_mean) ?? []);
  const deltaPts = s?.delta == null ? null : s.delta;
  const good =
    deltaPts === null || trend?.direction == null
      ? null
      : trend.direction === 'minimize'
        ? deltaPts < 0
        : deltaPts > 0;
  const emptyTrend = trend ? trend.points.every((p) => p.runs === 0) : false;
  const pendingItems = pending.data?.corrections ?? pending.data?.items ?? [];
  const pendingTotal = pending.data?.total ?? pendingItems.length;
  // Each part remembers what it showed, so the next cold load draws the same boxes (lib/lastCount.ts).
  const hint = useMemo(() => overviewHints(slug, days), [slug, days]);
  useRememberCount(OVERVIEW_COUNT.trend(days), slug, trend ? (emptyTrend ? 0 : 1) : undefined);
  useRememberCount(OVERVIEW_COUNT.live, slug, live.data ? liveRows.length : undefined);
  useRememberCount(OVERVIEW_COUNT.recent, slug, recent.data?.rows.length);
  useRememberCount(OVERVIEW_COUNT.approved, slug, approved.data?.rows.length);
  useRememberCount(
    OVERVIEW_COUNT.pending,
    slug,
    pending.data && !readOnly
      ? pendingItems.length + (pendingTotal > pendingItems.length ? 1 : 0)
      : undefined,
  );

  return (
    <RunsCtx.Provider value={ctx}>
      <div className={constrained} data-testid="overview-page">
        <PageHeader
          title="Dashboard"
          description="Project overview and recent activity."
          actions={
            <SegmentedControl<Origin>
              label="Origin"
              value={origin}
              onChange={(o) => replaceUrlQuery({ origin: o === 'all' ? null : o })}
              options={ORIGIN_OPTIONS}
            />
          }
        />
        <div className={styles.screen} style={{ padding: 0 }}>
          {kpisQ.isError && !kpis ? (
            <ErrorState
              error={kpisQ.error}
              title="Couldn’t load project KPIs"
              onRetry={() => kpisQ.refetch()}
              compact
            />
          ) : kpis ? (
            <StatStrip
              aria-label="Project KPIs"
              items={entries.map((e) => ({
                key: e.key,
                label: e.name,
                value: e.value,
                tone:
                  e.key === 'execution_success'
                    ? 'success'
                    : e.key === 'runs_with_errors' && kpis.runs_with_errors
                      ? 'danger'
                      : undefined,
                icon: <Icon name={KPI_ICON[e.key]} />,
                sub:
                  e.key === 'runs'
                    ? [
                        scope.filtered ? scope.label : null,
                        approvedCount !== undefined ? `${approvedCount} approved` : null,
                        updating ? 'Updating…' : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || undefined
                    : scope.filtered
                      ? scope.label
                      : undefined,
                help: e.title,
              }))}
            />
          ) : kpisQ.isPending ? (
            <KpiStripSkeleton />
          ) : null}
          <Card
            title="Trend"
            description={
              trend?.metric
                ? `${trend.metric.replace(/_/g, ' ')} of ${trend.task} on ${trend.dataset}, per day over finished runs (the run means).`
                : 'Daily mean over finished runs'
            }
            to={projectPath(slug)}
            hideViewAll
            query={trendQ}
            skeleton={<TrendSkeleton empty={hint.trendEmpty} />}
            aside={
              <div className={styles.trendControls}>
                {trend && trend.tasks.length > 1 ? (
                  <Select
                    label="Task · dataset"
                    hideLabel
                    items={trend.tasks.map((t) => ({
                      key: `${t.task}\u0000${t.dataset}`,
                      label: `${t.task} · ${t.dataset} (${t.runs})`,
                    }))}
                    value={trend.task ? `${trend.task}\u0000${trend.dataset}` : null}
                    onChange={(k) => {
                      if (!k) return;
                      const [t, d] = String(k).split('\u0000');
                      replaceUrlQuery({ task: t, dataset: d });
                    }}
                    width={240}
                    searchable={false}
                  />
                ) : null}
                <SegmentedControl<Days>
                  label="Trend range"
                  value={days}
                  onChange={(v) => replaceUrlQuery({ range: v === '7' ? null : `${v}d` })}
                  options={DAYS_OPTIONS}
                />
              </div>
            }
          >
            {trend ? (
              emptyTrend ? (
                <EmptyState
                  compact
                  title={`No finished runs in the last ${days} days`}
                  body={
                    trend.latest_run_at
                      ? `The latest finished run is from ${formatRelative(trend.latest_run_at)}.`
                      : 'Finished runs will appear here.'
                  }
                />
              ) : (
                <>
                  <div className={styles.trendHead}>
                    <Text variant="xl" as="div" mono className={styles.trendValue}>
                      {trendFormat(s?.metric_mean ?? null, rate)}
                    </Text>
                    <Text
                      variant="sm"
                      as="span"
                      tone={
                        deltaPts === null
                          ? 'muted'
                          : good === null
                            ? 'secondary'
                            : good
                              ? 'success'
                              : 'danger'
                      }
                      weight={600}
                      mono
                    >
                      {deltaPts === null
                        ? 'no previous period'
                        : `${trendFormatDelta(deltaPts, rate) || '0'} vs previous ${days} days`}
                    </Text>
                    <Text variant="sm" tone="muted" as="span">
                      {s?.runs ?? 0} finished runs · execution success{' '}
                      {formatPercentValue(s?.execution_success ?? null)}
                    </Text>
                  </div>
                  <TrendChart trend={trend} />
                </>
              )
            ) : null}
          </Card>
          {/* Activity: what runs now, then what finished last (one panel, round 10) */}
          <UiCard compact flush data-testid="overview-activity">
            <div className={styles.group}>
              <Part
                title="Live runs"
                to={`${projectPath(slug)}?status=RUNNING&status=PENDING`}
                query={live}
                empty={liveRows.length ? undefined : updating ? 'Updating live runs…' : 'No live runs'}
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
                <RunsList slug={slug} rows={liveRows} kind="live" label="Live runs" />
              </Part>
              <Part
                title="Recent runs"
                to={projectPath(slug)}
                query={recent}
                skeleton={
                  <RunsListSkeleton slug={slug} kind="recent" label="Recent runs" rows={hint.recent} />
                }
              >
                <RunsList slug={slug} rows={recent.data?.rows ?? []} kind="recent" label="Recent runs" />
              </Part>
            </div>
          </UiCard>
          {/* Review: what waits for a reviewer next to what was approved (one panel, two columns) */}
          <UiCard compact flush data-testid="overview-review">
            <div className={styles.group} data-pair="">
              {readOnly ? null : (
                <Part
                  title="Pending reviews"
                  description="Corrections waiting for a reviewer"
                  to={projectPath(slug, 'reviews')}
                  query={pending}
                  skeleton={hint.pending ? <ReviewsSkeleton rows={hint.pending} /> : <EmptySkeleton />}
                >
                  {pendingItems.length ? (
                    <ul className={styles.reviews}>
                      {pendingItems.map((c) => (
                        <li key={c.id} className={styles.review}>
                          <Link
                            to={`${projectPath(slug, 'reviews')}?status=pending&id=${encodeURIComponent(String(c.id))}`}
                            className={styles.reviewLink}
                            data-link="name"
                            title={`Open review #${c.id}`}
                          >
                            #{String(c.id)}
                          </Link>
                          <PendingReviewText c={c} />
                        </li>
                      ))}
                      {pendingTotal > pendingItems.length ? (
                        <li>
                          <Text variant="sm" tone="muted" as="span">
                            and {pendingTotal - pendingItems.length} more pending
                          </Text>
                        </li>
                      ) : null}
                    </ul>
                  ) : (
                    <EmptyState
                      compact
                      title="No pending reviews"
                      body="Proposed corrections appear here until a reviewer decides."
                    />
                  )}
                </Part>
              )}
              <Part
                title="Approved runs"
                to={`${projectPath(slug)}?status=APPROVED`}
                query={approved}
                skeleton={
                  <RunsListSkeleton slug={slug} kind="approved" label="Approved runs" rows={hint.approved} />
                }
              >
                {approved.data?.rows.length ? (
                  <RunsList slug={slug} rows={approved.data.rows} kind="approved" label="Approved runs" />
                ) : (
                  <EmptyState
                    compact
                    title="No approved runs"
                    body="Runs appear here once a reviewer approves them."
                  />
                )}
              </Part>
            </div>
          </UiCard>
        </div>
      </div>
    </RunsCtx.Provider>
  );
}
