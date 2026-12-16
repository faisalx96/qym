/**
 * Admin -> Work: everything running or waiting on the platform, across projects and kinds (experiments, root cause
 * analyses, live evaluation, performance, data factory, background jobs), and the drain switch an admin turns on
 * before a deploy so running work can finish while nothing new starts.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAdminCancelRca, useAdminWork, useSetDrain, type AdminWork, type WorkKind, type WorkRow } from '@/api/adminWork';
import { projectPath } from '@/app/routes';
import { formatAgo, formatElapsed } from '@/lib/dates';
import { errorSentence } from '@/lib/http';
import {
  Button,
  ConfirmDialog,
  DataTable,
  ErrorState,
  InlineNotice,
  Section,
  StatusMark,
  Text,
  useToast,
  type Column,
} from '@/ui';
import styles from './work.module.css';

const KIND_LABEL: Record<WorkKind, string> = {
  experiment: 'Experiment',
  rca: 'Root cause analysis',
  live: 'Live evaluation',
  performance: 'Performance',
  factory: 'Data factory',
  background: 'Background job',
};

function ProjectCell({ row }: { row: Pick<WorkRow, 'project'> }) {
  const { slug, name } = row.project;
  if (!slug) return <Text variant="sm" tone="muted" as="span">Platform</Text>;
  return <Link to={projectPath(slug)}>{name ?? slug}</Link>;
}

function WhatCell({ row }: { row: WorkRow }) {
  const title = row.path && row.project.slug ? (
    <Link to={projectPath(row.project.slug, row.path)} data-row-primary="">
      {row.title}
    </Link>
  ) : (
    <span data-row-primary="">{row.title}</span>
  );
  return (
    <span className={styles.what}>
      {title}
      <Text variant="sm" tone="muted" as="span">
        {KIND_LABEL[row.kind]}
        {row.detail ? ` · ${row.detail}` : ''}
      </Text>
    </span>
  );
}

function workColumns(onStop: (row: WorkRow) => void): Column<WorkRow>[] {
  return [
    { id: 'what', header: 'Work', flex: true, minWidth: 280, cell: (r) => <WhatCell row={r} /> },
    { id: 'project', header: 'Project', width: 180, cell: (r) => <ProjectCell row={r} /> },
    {
      id: 'state',
      header: 'State',
      type: 'status',
      width: 110,
      cell: (r) =>
        r.state === 'running' ? (
          <StatusMark tone="info" shape="orbit" label="Running" />
        ) : (
          <StatusMark tone="neutral" shape="hourglass" label="Waiting" />
        ),
    },
    { id: 'by', header: 'Started by', width: 170, cell: (r) => r.started_by ?? '–' },
    {
      id: 'time',
      header: 'For',
      type: 'number',
      width: 90,
      cell: (r) => (r.seconds === null ? '–' : formatElapsed(r.seconds)),
    },
    {
      id: 'stop',
      header: '',
      width: 80,
      cell: (r) =>
        r.can_cancel ? (
          <Button size="sm" variant="neutral" onPress={() => onStop(r)}>
            Stop
          </Button>
        ) : null,
    },
  ];
}

type RunnerRow = AdminWork['runners'][number];

const RUNNER_COLUMNS: Column<RunnerRow>[] = [
  { id: 'project', header: 'Project', flex: true, minWidth: 180, cell: (r) => <ProjectCell row={r} /> },
  {
    id: 'state',
    header: 'State',
    type: 'status',
    width: 110,
    cell: (r) =>
      r.online ? (
        <StatusMark tone="success" shape="full" label="Online" />
      ) : (
        <StatusMark tone="warning" shape="ring" label="Offline" />
      ),
  },
  { id: 'model', header: 'Model', width: 200, cell: (r) => r.info?.model ?? '–' },
  {
    id: 'sessions',
    header: 'Sessions',
    type: 'number',
    width: 90,
    cell: (r) => (r.info?.max_sessions ? String(r.info.max_sessions) : '–'),
  },
  { id: 'version', header: 'Version', width: 120, cell: (r) => r.info?.version ?? '–' },
  {
    id: 'seen',
    header: 'Last report',
    width: 140,
    cell: (r) => (r.last_heartbeat_at ? formatAgo(r.last_heartbeat_at) : 'Never'),
  },
];

export function WorkTab() {
  const q = useAdminWork();
  const drain = useSetDrain();
  const cancel = useAdminCancelRca();
  const toast = useToast();
  const [confirmDrain, setConfirmDrain] = useState(false);
  const [stopping, setStopping] = useState<WorkRow | null>(null);
  if (q.isError) return <ErrorState error={q.error} title="Couldn’t load the running work" onRetry={() => q.refetch()} />;
  const data = q.data;
  const work = data?.work ?? [];
  const running = work.filter((w) => w.state === 'running').length;
  const on = data?.drain.on ?? false;

  async function setDrain(next: boolean): Promise<void> {
    try {
      await drain.mutateAsync(next);
      toast.show(next ? 'New work is paused' : 'New work starts again');
    } catch (e) {
      toast.show(errorSentence(e), { tone: 'error' });
    }
  }

  return (
    <>
      <Section
        title="Running work"
        description={
          data
            ? `${running} running, ${work.length - running} waiting, across all projects. Refreshes every 5 s.`
            : 'Loading'
        }
        actions={
          on ? (
            <Button variant="primary" loading={drain.isPending} onPress={() => void setDrain(false)}>
              Resume new work
            </Button>
          ) : (
            <Button variant="neutral" loading={drain.isPending} isDisabled={!data} onPress={() => setConfirmDrain(true)}>
              Pause new work
            </Button>
          )
        }
        bodyClassName={styles.body}
      >
        {on ? (
          <InlineNotice tone="warning" lead="New work is paused." data-testid="drain-on">
            {`${data?.drain.by_name ? `${data.drain.by_name} paused it` : 'Paused'}${
              data?.drain.since ? ` ${formatAgo(data.drain.since)}` : ''
            }. Running work finishes; nothing new starts. ${
              work.some((w) => w.state === 'running')
                ? 'Deploy once the running work below is done.'
                : 'Nothing is running: you can deploy now.'
            }`}
          </InlineNotice>
        ) : null}
        <DataTable<WorkRow>
          aria-label="Running work"
          columns={workColumns(setStopping)}
          rows={work}
          rowKey={(r) => `${r.kind}:${r.id}`}
          loading={q.isPending}
          density="comfortable"
          densityLocked
          empty="Nothing is running or waiting"
        />
      </Section>
      <Section
        title="RCA runners"
        description="One per project that uses root cause analysis. A runner reports every 15 s; after 2 minutes of silence it shows as offline."
        bodyClassName={styles.body}
      >
        <DataTable<RunnerRow>
          aria-label="RCA runners"
          columns={RUNNER_COLUMNS}
          rows={data?.runners ?? []}
          rowKey={(r) => r.project.id ?? r.key}
          loading={q.isPending}
          density="comfortable"
          densityLocked
          empty="No project has connected an RCA runner"
        />
      </Section>
      <ConfirmDialog
        open={confirmDrain}
        onOpenChange={setConfirmDrain}
        title="Pause new work?"
        description={[
          'Work already running finishes. Nothing new starts: RCA runners take no new items, experiments wait before they go to the Evaluation Service, and the workers service starts no new background job.',
          'Turn it off after the deploy. Users can still queue work; it starts once you resume.',
        ]}
        confirmLabel="Pause new work"
        onConfirm={() => setDrain(true)}
      />
      <ConfirmDialog
        open={stopping !== null}
        onOpenChange={(open) => !open && setStopping(null)}
        title="Stop this investigation?"
        description={stopping ? `${stopping.title}. Running sessions end within about 15 seconds.` : undefined}
        tone="danger"
        confirmLabel="Stop investigation"
        onConfirm={() =>
          stopping
            ? cancel
                .mutateAsync(stopping.id)
                .then(() => undefined)
                .catch((e: unknown) => {
                  toast.show(errorSentence(e), { tone: 'error' });
                })
            : undefined
        }
      />
    </>
  );
}
