/**
 * Remote queue (brief 06 §2.7): what the Evaluation Service itself holds, with orphans
 * and stale jobs. Collapsed by default; the snapshot request only fires when open.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Key } from 'react-aria-components';
import { errorMessage } from '@/api/evalCommon';
import {
  useCancelRemoteJobs,
  useRemoteQueue,
  type RemoteEnvironment,
  type RemoteItem,
} from '@/api/evalQueue';
import { useProjectContext } from '@/features/shell';
import { keepInPlace } from '@/lib/keepInPlace';
import {
  Bone,
  Button,
  CountTile,
  DataTable,
  ErrorState,
  Icon,
  RelativeTime,
  SkeletonFrame,
  Tag,
  Text,
  TwoLine,
  useToast,
  type Column,
  Section,
} from '@/ui';
import { experimentPath } from '../paths';
import { relTime } from '../lib/format';
import { useKeptData } from '../lib/keptData';
import { CancelSplitDialog } from './CancelSplitDialog';
import { plural, remoteSections, titleCase } from './lib';
import styles from './RemoteQueueSection.module.css';

export function RemoteQueueSection({
  projectId,
  environmentId,
  refetchInterval,
}: {
  projectId: string;
  environmentId: string | undefined;
  refetchInterval: number | false;
}) {
  const [open, setOpen] = useState(false);
  const query = useRemoteQueue(projectId, environmentId, open, open ? refetchInterval : false);
  // An environment filter change keeps the last snapshot up until the new one arrives (no skeleton, no jump).
  const kept = useKeptData(query.data, open);
  // A failed load under the new filter shows its error, not the previous environment's jobs.
  const data = kept.placeholder && query.isError ? undefined : kept.data;
  const placeholder = kept.placeholder && !query.isError;
  const orphans = data?.environments.reduce((n, e) => n + e.orphan_count, 0) ?? 0;
  const stale = data?.environments.reduce((n, e) => n + e.stale_count, 0) ?? 0;
  const panelId = 'remote-queue-panel';
  return (
    <Section
      id="remote-queue"
      title="Remote queue"
      description="What the Evaluation Service holds, including jobs this project no longer tracks."
      className={styles.queueSection}
      actions={
        <>
          {open && data ? (
            <span className={styles.tags}>
              {orphans ? <Tag tone="warning">{plural(orphans, 'orphan')}</Tag> : null}
              {stale ? <Tag tone="warning">{stale} stale</Tag> : null}
            </span>
          ) : null}
          <Button
            variant="neutral"
            iconEnd={<Icon name={open ? 'chevron-up' : 'chevron-down'} size={12} />}
            aria-expanded={open}
            aria-controls={panelId}
            onPress={(e) => keepInPlace(e.target, () => setOpen((o) => !o))}
          >
            {open ? 'Hide' : 'Show'}
          </Button>
        </>
      }
    >
      {open ? (
        <div id={panelId} className={styles.body} aria-busy={placeholder || undefined}>
          {query.isPending && !data ? <RemoteEnvSkeleton /> : null}
          {query.isError ? (
            <ErrorState
              error={query.error}
              title="Couldn’t load the remote queue"
              onRetry={() => void query.refetch()}
            />
          ) : null}
          {data?.environments.length === 0 ? <Text tone="secondary">No active environments.</Text> : null}
          {data?.environments.map((env) => (
            <RemoteEnv
              key={env.environment_id}
              projectId={projectId}
              env={env}
              canCancel={data.can_cancel_orphans}
            />
          ))}
        </div>
      ) : null}
    </Section>
  );
}

/** The remote job columns (shared by the loaded table and its skeleton). */
function remoteColumns(slug: string): Column<RemoteItem>[] {
  return [
    {
      id: 'job',
      header: 'Remote job',
      flex: true,
      minWidth: 220,
      pin: 'start',
      hideable: false,
      priority: 1,
      cell: (i) => (
        <TwoLine
          primary={<span className={styles.mono}>{i.remote_job_id}</span>}
          secondary={i.run_name || undefined}
        />
      ),
    },
    {
      id: 'status',
      header: 'Status',
      type: 'status',
      width: 110,
      priority: 1,
      cell: (i) => titleCase(i.status),
    },
    {
      id: 'priority',
      header: 'Priority',
      width: 90,
      priority: 3,
      cell: (i) =>
        i.priority ? (
          <Tag
            tone={i.priority.toUpperCase() === 'HIGH' ? 'danger' : undefined}
            data-job-priority={i.priority.toUpperCase()}
          >
            {titleCase(i.priority)}
          </Tag>
        ) : (
          '—'
        ),
    },
    {
      id: 'match',
      header: 'Matches',
      width: 260,
      priority: 2,
      cell: (i) =>
        i.match ? (
          <TwoLine
            primary={
              <Link to={experimentPath(slug, i.match.experiment_id)} data-link="name">
                {i.match.experiment_name}
              </Link>
            }
            secondary={
              <>
                Local status {titleCase(i.match.status)}{' '}
                {i.stale ? (
                  <Tag tone="warning" title="The local job already finished, but the service still runs it.">
                    Stale
                  </Tag>
                ) : null}
              </>
            }
          />
        ) : (
          <Tag tone="warning">Orphan</Tag>
        ),
    },
    { id: 'user', header: 'Service user', width: 140, priority: 3, cell: (i) => i.user_id ?? '—' },
    {
      id: 'age',
      header: 'Age',
      type: 'date',
      width: 90,
      priority: 2,
      cell: (i) => <RelativeTime iso={i.created_at} />,
    },
  ];
}

/** One environment's block while the snapshot loads: its head line and the remote job table with bone rows. */
function RemoteEnvSkeleton() {
  const { slug } = useProjectContext();
  return (
    <SkeletonFrame label="Loading remote queue" className={styles.env}>
      <div className={styles.envHead}>
        <Text variant="lg" as="span">
          <Bone w="12ch" />
        </Text>
        <span className={styles.meta}>
          <Bone w="14ch" />
        </span>
      </div>
      <DataTable
        storageKey="eval-queue.remote.v1"
        columns={remoteColumns(slug)}
        rows={[]}
        rowKey={(i) => i.remote_job_id}
        minWidth={860}
        density="regular"
        loading
        skeletonRows={3}
        aria-label="Remote jobs"
      >
        <DataTable.Footer />
      </DataTable>
    </SkeletonFrame>
  );
}

function RemoteEnv({
  projectId,
  env,
  canCancel,
}: {
  projectId: string;
  env: RemoteEnvironment;
  canCancel: boolean;
}) {
  const { slug } = useProjectContext();
  const toast = useToast();
  const cancel = useCancelRemoteJobs(projectId);
  const [selected, setSelected] = useState<Set<Key>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const ids = [...selected]
    .map(String)
    .filter((id) => env.items.some((i) => i.remote_job_id === id && (i.orphan || i.stale)));
  const columns = remoteColumns(slug);
  const stale = env.items.some((i) => i.stale);
  const cancellable = env.orphan_count + env.stale_count > 0 || env.items.some((i) => i.orphan || i.stale);
  // Orphans only: the wording is "orphan job"; once a stale job is selected it is "remote job".
  const staleSelected = ids.some((id) => env.items.find((i) => i.remote_job_id === id)?.stale);
  const noun = staleSelected ? 'remote job' : 'orphan job';
  return (
    <div className={styles.env}>
      <div className={styles.envHead}>
        <Text variant="lg" as="h3">
          {env.environment_name}
        </Text>
        <span className={styles.meta}>
          {env.fetched_at ? `fetched ${relTime(env.fetched_at)}` : 'never fetched'}
          {env.stale ? ' · refreshing' : ''}
        </span>
        {/* cv5 Z7: orphans and stale jobs are problems: count tags in the warning tone, none when the count is 0 */}
        {env.orphan_count ? (
          <Tag kind="count" tone="warning">
            {plural(env.orphan_count, 'orphan')}
          </Tag>
        ) : null}
        {env.stale_count ? (
          <Tag kind="count" tone="warning">
            {env.stale_count} stale
          </Tag>
        ) : null}
        {env.fetch_error ? <span className={styles.err}>Last refresh failed: {env.fetch_error}</span> : null}
      </div>
      <DataTable
        storageKey="eval-queue.remote.v1"
        columns={columns}
        rows={env.items}
        rowKey={(i) => i.remote_job_id}
        minWidth={860}
        density="regular"
        bulkActions={
          <Button size="sm" variant="danger" isDisabled={!ids.length} onPress={() => setConfirm(true)}>
            Cancel selected {stale ? 'remote jobs' : 'orphans'}
            <CountTile>{ids.length}</CountTile>
          </Button>
        }
        selection={
          canCancel && cancellable
            ? { selected, onChange: setSelected, isDisabled: (i) => !(i.orphan || i.stale) }
            : undefined
        }
        aria-label={`Remote jobs on ${env.environment_name}`}
        empty={<Text tone="secondary">The service holds no queued or running jobs.</Text>}
      >
        <DataTable.Footer
          pagination={{
            total: env.items.length,
            page: 1,
            pageSize: Math.max(1, env.items.length),
            noun: 'remote jobs',
            onPageChange: () => {},
          }}
        />
      </DataTable>
      {!canCancel ? (
        <Text variant="sm" tone="muted">
          Only a project manager can cancel orphan and stale jobs.
        </Text>
      ) : null}
      {confirm ? (
        <CancelSplitDialog
          open
          onOpenChange={(o) => !o && setConfirm(false)}
          title={`Cancel ${plural(ids.length, noun)} on ${env.environment_name}?`}
          description={[
            'These jobs are cancelled directly on the Evaluation Service. The call is audit-logged.',
          ]}
          sections={remoteSections(env.items, ids)}
          actionable={ids.length}
          confirmLabel={`Cancel ${plural(ids.length, staleSelected ? 'remote job' : 'orphan')}`}
          onConfirm={async (reason) => {
            try {
              const res = await cancel.mutateAsync({
                environment_id: env.environment_id,
                remote_job_ids: ids,
                ...(reason ? { reason } : {}),
              });
              const summary = Object.entries(res.counts)
                .map(([k, v]) => `${v} ${titleCase(k).toLowerCase()}`)
                .join(', ');
              toast.show(summary || 'Nothing to cancel', {
                tone: Object.keys(res.errors).length ? 'error' : 'success',
              });
              setSelected(new Set());
            } catch (e) {
              toast.show(errorMessage(e), { tone: 'error' });
            }
          }}
        />
      ) : null}
    </div>
  );
}
