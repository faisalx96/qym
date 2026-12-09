/**
 * /projects/:slug/experiments/queue (brief 06 §2.7-2.8). Winner of the UX pass: one table in
 * dispatch order with environment summary cards on top (`queue-table`), health/in-flight
 * chips borrowed from the grouped variant. Filters live in the URL (replaceState).
 * Polling: 5 s x1.5 backoff to 60 s, always on, paused while the tab is hidden.
 */
import { LATENCY_FILTER_LABEL, queueLatencyNote } from '../copy';
import { LatencyTag } from '../components/LatencyTag';
import { JobStatusBadge } from '../components/StatusBadges';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Key } from 'react-aria-components';
import { useExperiments } from '@/api/experiments';
import { useEvalEnvironments } from '@/api/evalCommon';
import {
  QUEUE_STATUSES,
  useCancelQueueJobs,
  useQueue,
  fetchQueue,
  QUEUED_HERE,
  type QueueEnvironment,
  type QueueFilters,
  type QueueJob,
} from '@/api/evalQueue';
import { announceRunStatus } from '@/lib/run-status';
import { useBackoffInterval } from '@/lib/backoff';
import { useLastCount } from '@/lib/lastCount';
import { useSearchParamsState } from '@/lib/url-state';
import { errorMessage } from '@/api/evalCommon';
import { runPath } from '@/app/routes';
import { useDocumentTitle, useProjectContext } from '@/features/shell';
import { fullWidth } from '@/features/shell/layout';
import {
  Bone,
  Button,
  ClearFiltersButton,
  CountTile,
  EmptyState,
  ErrorState,
  Icon,
  PageHeader,
  ProgressCell,
  RelativeTime,
  Select,
  Tag,
  Text,
  TwoLine,
  UserCell,
  useToast,
  type Column,
  Card,
  Flag,
  SearchField,
  SkeletonFrame,
  StatStrip,
} from '@/ui';
import { DataTable } from '@/ui';
import { HealthTag } from '@/features/environments/cells';
import { ExperimentsTabs } from '../ExperimentsTabs';
import { experimentPath } from '../paths';
import { CancelSplitDialog, type CancelSplitDialogProps } from './CancelSplitDialog';
import { RemoteQueueSection } from './RemoteQueueSection';
import {
  comboText,
  elapsedSeconds,
  formatElapsed,
  jobLabel,
  jobSections,
  outcomeSummary,
  paramsSummary,
  plural,
  splitJobs,
  CONTROL_HINT,
  titleCase,
} from './lib';
import styles from './QueuePage.module.css';

type DialogState = Pick<
  CancelSplitDialogProps,
  'title' | 'description' | 'sections' | 'actionable' | 'confirmLabel'
> & {
  body: { job_ids: string[] } | { experiment_id: string; statuses: string[] };
};

export function QueuePage() {
  const { slug, project, readOnly } = useProjectContext();
  const pid = project.id;
  const toast = useToast();
  useDocumentTitle(`${project.name} · Queue`);
  const { params, replaceUrlQuery } = useSearchParamsState();
  const filters: QueueFilters = useMemo(
    () => ({
      environment: params.get('environment') || undefined,
      statuses: params.getAll('status'),
      mine: params.get('mine') === '1' || params.get('mine') === 'true',
      experiment: params.get('experiment') || undefined,
      latency: params.get('latency') === '1',
    }),
    [params],
  );
  const [poll, setPoll] = useState<number | false>(5000);
  const query = useQueue(pid, filters, poll);
  const next = useBackoffInterval(true, {
    dataUpdatedAt: query.dataUpdatedAt,
    resetKey: (query.data?.jobs ?? [])
      .map((j) => `${j.id}:${j.status}:${j.queue_position}:${j.run?.items_done ?? ''}`)
      .join('|'),
  });
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the interval derives from the query's own result
  useEffect(() => setPoll(next), [next]);
  const envs = useEvalEnvironments(pid);
  // Experiment filter source (decision Q6): the project's experiments, so one without a live job stays selectable.
  const experiments = useExperiments(pid, { limit: 200 });
  const cancel = useCancelQueueJobs(pid);
  const [selectedRaw, setSelected] = useState<Set<Key>>(new Set());
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const [search, setSearch] = useState('');
  // C152: the toolbar starts with a 260px search over the listed jobs
  const jobs = useMemo(() => {
    const all = query.data?.jobs ?? [];
    const needle = search.trim().toLowerCase();
    return needle
      ? all.filter((j) =>
          `${j.experiment_name} ${j.environment_name ?? ''} ${j.id}`.toLowerCase().includes(needle),
        )
      : all;
  }, [query.data, search]);
  // Selections of jobs that left the queue drop out here instead of in an effect.
  const selected = useMemo(
    () => new Set([...selectedRaw].filter((k) => jobs.some((j) => j.id === k))),
    [selectedRaw, jobs],
  );

  const experimentItems = useMemo(() => {
    const byId = new Map<string, string>();
    (experiments.data?.experiments ?? []).forEach((x) => byId.set(x.id, x.name));
    jobs.forEach((j) => byId.set(j.experiment_id, j.experiment_name));
    if (filters.experiment && !byId.has(filters.experiment))
      byId.set(filters.experiment, 'Selected experiment');
    return [{ key: '', label: 'All experiments' }, ...[...byId].map(([key, label]) => ({ key, label }))];
  }, [experiments.data, jobs, filters.experiment]);
  const envItems = [
    { key: '', label: 'All environments' },
    ...(envs.data ?? []).map((e) => ({ key: e.id, label: e.is_active ? e.name : `${e.name} (disabled)` })),
  ];
  const statusItems = [
    { key: '', label: 'All statuses' },
    ...QUEUE_STATUSES.map((s) => ({ key: s, label: s.charAt(0) + s.slice(1).toLowerCase() })),
  ];

  const selectedJobs = jobs.filter((j) => selected.has(j.id));
  const cancellableJobs = jobs.filter((j) => j.can_cancel && j.status !== 'CANCELLING');

  const openCancel = useCallback((list: QueueJob[], title?: string) => {
    const split = splitJobs(list);
    const actionable = split.here.length + split.remote.length;
    setDialog({
      title: title ?? `Cancel ${plural(actionable, 'job')}?`,
      description: ['Cancelled jobs can be retried later from the experiment.'],
      sections: jobSections(split),
      actionable,
      confirmLabel: `Cancel ${plural(actionable, 'job')}`,
      body: { job_ids: [...split.here, ...split.remote].map((j) => j.id) },
    });
  }, []);

  const openCancelQueuedInExperiment = async () => {
    const experimentId = filters.experiment;
    if (!experimentId) return;
    try {
      // The loaded page may be filtered or truncated: ask for the exact set.
      const exact = await fetchQueue(pid, { experiment: experimentId, statuses: [...QUEUED_HERE] }, 1000);
      const split = splitJobs(exact.jobs);
      const name = experimentItems.find((i) => i.key === experimentId)?.label ?? 'this experiment';
      setDialog({
        title: `Cancel all queued jobs in “${name}”?`,
        description: split.here.length ? [] : ['This experiment has no queued jobs you can cancel.'],
        sections: jobSections(split),
        actionable: split.here.length,
        confirmLabel: `Cancel ${plural(split.here.length, 'queued job')}`,
        body: { experiment_id: experimentId, statuses: [...QUEUED_HERE] },
      });
    } catch (e) {
      toast.show(errorMessage(e), { tone: 'error' });
    }
  };

  const runCancel = async (reason: string) => {
    if (!dialog) return;
    try {
      const res = await cancel.mutateAsync(reason ? { ...dialog.body, reason } : dialog.body);
      toast.show(outcomeSummary(res.counts), { tone: 'success' });
      setSelected(new Set());
      announceRunStatus([], 'STOPPING');
    } catch (e) {
      toast.show(errorMessage(e), { tone: 'error' });
    }
  };

  const columns: Column<QueueJob>[] = [
    {
      id: 'pos',
      header: 'Position',
      hint: 'Position in the queue (waiting jobs only)',
      type: 'number',
      width: 90,
      hideable: false,
      priority: 2,
      cell: (j) => (j.queue_position ? String(j.queue_position) : '—'),
    },
    {
      id: 'job',
      header: 'Experiment',
      flex: true,
      minWidth: 200,
      priority: 1,
      cardTitle: true,
      cell: (j) => (
        <TwoLine
          primary={
            <span className={styles.jobTitle}>
              <Link to={experimentPath(slug, j.experiment_id)} className={styles.link} data-link="name">
                {j.experiment_name || 'Experiment'} {comboText(j)}
              </Link>
              {j.priority === 'HIGH' ? <Tag tone="warning">HIGH</Tag> : null}
              {j.latency_sensitive ? <LatencyTag /> : null}
              {j.attempt > 0 ? <Tag kind="count">attempt {j.attempt + 1}</Tag> : null}
            </span>
          }
          secondary={
            paramsSummary(j.params) || j.wait_reason || j.error ? (
              <>
                {paramsSummary(j.params) ? (
                  <Text variant="sm" tone="muted" mono truncate>
                    {paramsSummary(j.params)}
                  </Text>
                ) : null}
                {paramsSummary(j.params) && (j.wait_reason || j.error) ? ' · ' : null}
                {j.wait_reason || j.error ? (
                  <Text variant="sm" tone="warning">
                    {j.wait_reason || j.error}
                  </Text>
                ) : null}
              </>
            ) : undefined
          }
        />
      ),
    },
    {
      id: 'env',
      header: 'Environment',
      width: 140,
      priority: 2,
      cell: (j) => {
        const env = query.data?.environments.find((e) => e.id === j.environment_id);
        return (
          <span className={styles.envCell}>
            {j.environment_name}
            {env && env.health_status && env.health_status !== 'ok' ? (
              <HealthTag status={env.health_status} />
            ) : null}
          </span>
        );
      },
    },
    {
      id: 'priority',
      header: 'Priority',
      width: 90,
      priority: 3,
      cell: (j) => (j.priority ? titleCase(j.priority) : '—'),
    },
    {
      id: 'status',
      header: 'Status',
      type: 'status',
      width: 130,
      priority: 1,
      cell: (j) => <JobStatusBadge status={j.status} />,
    },
    {
      id: 'creator',
      header: 'Created by',
      width: 140,
      priority: 3,
      defaultHidden: true,
      cell: (j) => <UserCell id={j.created_by_user_id} name={j.created_by_name} email={j.created_by_email} />,
    },
    {
      id: 'age',
      header: 'Age',
      type: 'date',
      width: 90,
      priority: 3,
      cell: (j) => <RelativeTime iso={j.created_at} now={new Date(now)} />,
    },
    {
      id: 'elapsed',
      header: 'Elapsed',
      type: 'duration',
      width: 90,
      priority: 2,
      cell: (j) => formatElapsed(elapsedSeconds(j, now)),
    },
    {
      id: 'progress',
      header: 'Run progress',
      width: 170,
      priority: 2,
      cell: (j) => {
        if (!j.run)
          return (
            <Text variant="sm" tone="muted">
              Not started
            </Text>
          );
        if (j.run.deleted)
          return (
            <Text variant="sm" tone="muted">
              Run deleted
            </Text>
          );
        const runId = j.run.id;
        return (
          <div className={styles.cell}>
            {j.run.items_total ? (
              <ProgressCell done={j.run.items_done ?? 0} total={j.run.items_total} />
            ) : (
              <span className={styles.progressText}>{j.run.items_done ?? 0} items</span>
            )}
            <span className={styles.progressText}>
              <Link to={runPath(slug, runId)} className={styles.link} data-link="name">
                {jobLabel(j)} run
              </Link>
            </span>
          </div>
        );
      },
    },
  ];

  const searchField = (
    <SearchField
      label="Search jobs"
      placeholder="Search experiment or environment"
      value={search}
      onChange={setSearch}
      width="var(--search-width)"
      shortcut="/"
    />
  );
  const activeCount =
    (filters.environment ? 1 : 0) +
    (filters.statuses?.length ? 1 : 0) +
    (filters.mine ? 1 : 0) +
    (filters.latency ? 1 : 0) +
    (filters.experiment ? 1 : 0) +
    (search.trim() ? 1 : 0);
  const filterRow = (
    <div className={styles.filterRow} role="group" aria-label="Queue filters">
      <Select
        label="Environment"
        triggerVariant="bar"
        items={envItems}
        value={filters.environment ?? ''}
        onChange={(k) => replaceUrlQuery({ environment: k ? String(k) : null })}
        searchable={false}
      />
      <Select
        label="Status"
        triggerVariant="bar"
        items={statusItems}
        value={filters.statuses?.[0] ?? ''}
        onChange={(k) => replaceUrlQuery({ status: k ? String(k) : null })}
        searchable={false}
      />
      <Select
        label="Experiment"
        triggerVariant="bar"
        items={experimentItems}
        value={filters.experiment ?? ''}
        onChange={(k) => replaceUrlQuery({ experiment: k ? String(k) : null })}
      />
      <Select
        label="Created by"
        triggerVariant="bar"
        searchable={false}
        items={[
          { key: '', label: 'Everyone' },
          { key: 'me', label: 'Me' },
        ]}
        value={filters.mine ? 'me' : ''}
        onChange={(k) => replaceUrlQuery({ mine: k === 'me' })}
      />
      <Select
        label="Latency-sensitive"
        triggerVariant="bar"
        searchable={false}
        items={[
          { key: '', label: 'All' },
          { key: '1', label: LATENCY_FILTER_LABEL },
        ]}
        value={filters.latency ? '1' : ''}
        onChange={(k) => replaceUrlQuery({ latency: k === '1' })}
      />
      <ClearFiltersButton
        count={activeCount}
        onClear={() => {
          setSearch('');
          replaceUrlQuery({ environment: null, status: null, mine: null, latency: null, experiment: null });
        }}
      />
    </div>
  );

  const filtered = Boolean(
    filters.environment || filters.statuses?.length || filters.mine || filters.latency || filters.experiment,
  );
  const environments = query.data?.environments ?? [];
  // The unfiltered queue remembers its length: the next visit draws that many bone rows and its footer at once.
  const lastJobs = useLastCount('queue-jobs', slug, filtered ? undefined : query.data?.jobs.length);

  return (
    <div className={fullWidth} data-queue-page>
      <PageHeader
        title="Queue"
        description="Jobs waiting for or running on this project’s Evaluation Service environments, in dispatch order."
        tabs={<ExperimentsTabs current="queue" />}
      />
      {query.data || query.isPending ? null : (
        <div className={styles.filters}>
          {searchField}
          {filterRow}
        </div>
      )}
      {query.isError && !query.data ? (
        <ErrorState
          error={query.error}
          title="Couldn’t load the queue"
          onRetry={() => void query.refetch()}
        />
      ) : query.data || query.isPending ? (
        // While the queue loads the page draws its own frame (skeleton polish): the environment cards from the cached
        // environments, the real toolbar and the table with bone rows, so the filters and the table never move.
        <>
          <ul className={styles.envCards} aria-label="Environments">
            {query.data
              ? environments.map((env) => (
                  <li key={env.id}>
                    <EnvCard env={env} />
                  </li>
                ))
              : (envs.data?.length
                  ? envs.data
                      .filter((e) => !filters.environment || e.id === filters.environment)
                      .map((e) => e.name)
                  : [null, null]
                ).map((name, i) => (
                  <li key={i}>
                    <EnvCardSkeleton name={name} />
                  </li>
                ))}
          </ul>
          <section className={styles.jobs} aria-label="Our jobs">
            <DataTable<QueueJob>
              storageKey="eval-queue.jobs.v2"
              columns={columns}
              rows={jobs}
              rowKey={(j) => j.id}
              minWidth={1050}
              density="regular"
              selection={{ selected, onChange: setSelected }}
              bulkActions={
                <Button
                  size="sm"
                  variant="danger"
                  isDisabled={!selected.size || readOnly}
                  onPress={() => openCancel(selectedJobs)}
                >
                  Cancel selected<CountTile>{selected.size}</CountTile>
                </Button>
              }
              rowActions={(j) => [
                {
                  id: 'cancel',
                  label: j.status === 'CANCELLING' ? 'Stopping…' : 'Cancel',
                  icon: 'ban',
                  primary: true,
                  danger: true,
                  disabled: !j.can_cancel || readOnly || j.status === 'CANCELLING',
                  onPress: () => openCancel([j], `Cancel ${jobLabel(j)}?`),
                },
              ]}
              rowState={(j) =>
                j.error
                  ? 'error'
                  : j.status === 'BLOCKED'
                    ? 'warn'
                    : j.status === 'RUNNING'
                      ? 'live'
                      : undefined
              }
              aria-label="Queued jobs in dispatch order"
              loading={query.isPending}
              skeletonRows={query.isPending && lastJobs ? lastJobs : undefined}
              refreshing={query.isFetching && !query.isPending}
              isFiltered={filtered}
              empty={
                <EmptyState
                  compact
                  icon={<Icon name="clock" />}
                  title="The queue is empty"
                  body="Launched experiments appear here until they finish."
                />
              }
              filteredEmpty={
                <EmptyState
                  compact
                  icon={<Icon name="clock" />}
                  title={search.trim() ? `No jobs match “${search.trim()}”` : 'No jobs match these filters'}
                />
              }
            >
              <DataTable.Toolbar
                search={searchField}
                rows={filterRow}
                trailing={
                  <>
                    <Text variant="sm" tone="muted">
                      Updates automatically
                    </Text>
                    <Button
                      size="sm"
                      variant="neutral"
                      isDisabled={!cancellableJobs.length}
                      onPress={() => setSelected(new Set(cancellableJobs.map((j) => j.id)))}
                    >
                      Select all I can cancel<CountTile>{cancellableJobs.length}</CountTile>
                    </Button>
                    {filters.experiment ? (
                      <Button
                        size="sm"
                        variant="neutral"
                        isDisabled={readOnly}
                        onPress={() => void openCancelQueuedInExperiment()}
                      >
                        Cancel all queued in experiment
                      </Button>
                    ) : null}
                  </>
                }
              />
              <DataTable.Footer
                filterNote={
                  !query.data
                    ? undefined
                    : query.data.total > query.data.jobs.length
                      ? `Showing the first ${query.data.jobs.length} of ${query.data.total} jobs`
                      : search.trim()
                        ? `Filtered from ${query.data.jobs.length} jobs`
                        : undefined
                }
                pagination={
                  query.data || lastJobs
                    ? {
                        total: query.data ? jobs.length : (lastJobs ?? 0),
                        page: 1,
                        pageSize: Math.max(1, query.data ? jobs.length : (lastJobs ?? 0)),
                        noun: 'jobs',
                        onPageChange: () => {},
                      }
                    : undefined
                }
              />
            </DataTable>
            {!jobs.every((j) => j.can_cancel) && jobs.length ? (
              <Text variant="sm" tone="muted">
                {CONTROL_HINT}.
              </Text>
            ) : null}
          </section>
          <RemoteQueueSection projectId={pid} environmentId={filters.environment} refetchInterval={poll} />
        </>
      ) : null}
      {dialog ? (
        <CancelSplitDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          title={dialog.title}
          description={dialog.description}
          sections={dialog.sections}
          actionable={dialog.actionable}
          confirmLabel={dialog.confirmLabel}
          onConfirm={runCancel}
        />
      ) : null}
    </div>
  );
}

/** An environment card while the queue loads: its name when the environments are cached, bones for the counts. */
function EnvCardSkeleton({ name }: { name: string | null }) {
  return (
    <SkeletonFrame label="Loading the environment">
      <Card as="section" compact tone="neutral" className={styles.envCard}>
        <div className={styles.envBody}>
          <div className={styles.envHead}>
            <Text variant="lg" as="span">
              {name ?? <Bone w="12ch" />}
            </Text>
            <Bone w="8ch" />
          </div>
          <StatStrip
            aria-label="Jobs"
            items={[
              { key: 'inflight', label: 'In flight', icon: <Icon name="play" />, value: <Bone w="2ch" /> },
              { key: 'queued', label: 'Queued', icon: <Icon name="clock" />, value: <Bone w="2ch" /> },
              { key: 'blocked', label: 'Blocked', icon: <Icon name="ban" />, value: <Bone w="2ch" /> },
            ]}
          />
        </div>
      </Card>
    </SkeletonFrame>
  );
}

function EnvCard({ env }: { env: QueueEnvironment }) {
  const healthy = env.health_status === 'ok';
  return (
    <Card
      as="section"
      compact
      tone={healthy ? 'success' : env.health_status === 'unknown' ? 'neutral' : 'warning'}
      className={styles.envCard}
      aria-label={env.name}
    >
      <div className={styles.envBody}>
        <div className={styles.envHead}>
          <Text variant="lg" as="span">
            {env.name}
          </Text>
          {!env.is_active ? (
            <Flag icon="ban" data-status="disabled">
              Disabled
            </Flag>
          ) : null}
          <HealthTag status={env.health_status} />
        </div>
        <StatStrip
          aria-label={`Jobs on ${env.name}`}
          items={[
            { key: 'inflight', label: 'In flight', icon: <Icon name="play" />, value: env.inflight },
            { key: 'queued', label: 'Queued', icon: <Icon name="clock" />, value: env.queued },
            {
              key: 'blocked',
              label: 'Blocked',
              icon: <Icon name="ban" />,
              value: env.blocked,
              tone: env.blocked ? 'warning' : undefined,
            },
          ]}
        />
        {!healthy && env.health_error ? (
          <p className={styles.note2}>Dispatch is paused until the health check passes: {env.health_error}</p>
        ) : null}
        {env.stale_remote ? (
          <p className={styles.note2}>{env.stale_remote} stale jobs still running on the service.</p>
        ) : null}
        {env.high_active ? (
          <p className={styles.high}>
            A HIGH-priority job is active on {env.name}. Other jobs wait until it finishes.
          </p>
        ) : null}
        {env.latency_active ? (
          <p className={styles.latencyNote} role="note" data-testid="queue-latency-note">
            {queueLatencyNote(env.name)}
          </p>
        ) : null}
      </div>
    </Card>
  );
}
