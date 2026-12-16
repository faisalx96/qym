/**
 * The Root cause tab's investigation block: start an analysis of the run's failed items with the project's RCA
 * runner, follow it item by item, stop it, and download the report it made. The findings themselves land on the
 * items as issues pending review, so the cards below this block show them once it is done.
 */
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  RCA_ACTIVE,
  rcaFileUrl,
  useCancelInvestigation,
  useInvestigation,
  useRcaSettings,
  useRunInvestigations,
  useStartInvestigation,
  type RcaInvestigation,
  type RcaStatus,
  type RcaTask,
} from '@/api/rca';
import { formatAgo, formatElapsed, toDate } from '@/lib/dates';
import { errorSentence } from '@/lib/http';
import {
  Button,
  Card,
  CardTitle,
  ConfirmDialog,
  DataTable,
  InlineNotice,
  LinkButton,
  StatusMark,
  Text,
  type Column,
  type StatusShape,
  type StatusTone,
} from '@/ui';
import { useRunPage } from '../../RunContext';
import styles from './Panels.module.css';

const STATUS: Record<RcaStatus | RcaTask['status'], { tone: StatusTone; shape: StatusShape; label: string }> = {
  queued: { tone: 'neutral', shape: 'hourglass', label: 'Queued' },
  preparing: { tone: 'info', shape: 'orbit', label: 'Reading the run' },
  running: { tone: 'info', shape: 'orbit', label: 'Analyzing' },
  reviewing: { tone: 'info', shape: 'orbit', label: 'Reviewing' },
  done: { tone: 'success', shape: 'check', label: 'Done' },
  failed: { tone: 'danger', shape: 'cross', label: 'Failed' },
  canceled: { tone: 'neutral', shape: 'pause', label: 'Stopped' },
};

const KIND_LABEL: Record<RcaTask['kind'], string> = {
  prepare: 'Read the run',
  item: 'Item',
  review: 'Review all findings',
};

const FILES: { name: string; label: string }[] = [
  { name: 'report.xlsx', label: 'Excel report' },
  { name: 'report.md', label: 'Markdown report' },
  { name: 'report.json', label: 'JSON' },
  { name: 'review_notes.md', label: 'Review notes' },
];

/** Why the Analyze button is disabled, or null when it can be pressed. */
function blocker(read: ReturnType<typeof useRcaSettings>['data'], metricKnown: boolean): string | null {
  if (!read) return 'Loading the project’s settings';
  if (!read.settings.enabled) return 'Root cause analysis is off for this project (Project settings)';
  if (!read.can_run) return 'Only project members can start an investigation';
  if (!read.runner) return 'No RCA runner is connected to this project yet';
  if (!metricKnown) return `This run has no “${read.settings.score_metric}” metric, the project’s RCA score metric`;
  return null;
}

export function RcaPanel() {
  const { slug, runId, model, readOnly } = useRunPage();
  const settings = useRcaSettings(slug, !readOnly);
  const list = useRunInvestigations(slug, runId, !readOnly);
  const start = useStartInvestigation(slug, runId);
  const [error, setError] = useState<string | null>(null);
  const latest = list.data?.investigations[0] ?? null;
  // The open investigation with its tasks, read on its own every 5 s while it runs.
  const detail = useInvestigation(slug, latest?.id ?? null);
  const shown = detail.data?.investigation ?? latest;
  const qc = useQueryClient();
  const seenActive = useRef(false);
  const status = shown?.status;
  // The findings land on the run's items as issues: once an investigation this page watched ends, read the
  // run again so the Root cause section shows them without a reload.
  useEffect(() => {
    if (!status) return;
    if (RCA_ACTIVE.includes(status)) {
      seenActive.current = true;
    } else if (seenActive.current) {
      seenActive.current = false;
      if (status === 'done') void qc.invalidateQueries({ queryKey: ['run', runId] });
    }
  }, [status, qc, runId]);

  // An archived project: nothing to start, and old investigations are in Project settings' history only.
  if (readOnly) return null;
  // Nothing until the settings are read, so the block does not appear and then vanish or change size.
  if (!settings.data) return null;
  // The project does not use RCA and has never run one: the block stays out of the way.
  if (!settings.data.settings.enabled && !latest) return null;

  const metric = settings.data.settings.score_metric;
  const why = blocker(settings.data, model.metricNames.includes(metric));
  const active = shown ? RCA_ACTIVE.includes(shown.status) : false;

  function analyze() {
    setError(null);
    start.mutate(
      {},
      { onError: (e) => setError(errorSentence(e)) },
    );
  }

  return (
    <Card
      as="section"
      aria-label="Agent investigation"
      data-testid="rca-panel"
      header={
        <CardTitle
          title="Agent investigation"
          description={`The project’s RCA runner investigates each item whose ${metric || 'score'} pass rate is at or under ${
            settings.data.settings.threshold
          }, reading its traces with your RCA kit, then one review checks all findings together. The findings become issues to review.`}
          aside={
            <Button
              size="sm"
              variant="primary"
              loading={start.isPending}
              isDisabled={Boolean(why) || active}
              disabledReason={active ? 'An investigation of this run is in progress' : (why ?? undefined)}
              onPress={analyze}
            >
              Start investigation
            </Button>
          }
        />
      }
    >
      {error || settings.data.drain || shown ? (
      <div className={styles.stack}>
        {error ? (
          <InlineNotice tone="danger" lead="Not started." data-testid="rca-start-error">
            {error}
          </InlineNotice>
        ) : null}
        {settings.data.drain && !error ? (
          <InlineNotice tone="warning" lead="Work is paused.">
            An admin paused new work for a deploy. Investigations wait in the queue and start when it ends.
          </InlineNotice>
        ) : null}
        {shown ? <InvestigationView slug={slug} runId={runId} investigation={shown} /> : null}
      </div>
      ) : null}
    </Card>
  );
}

function progressLine(inv: RcaInvestigation): string {
  if (inv.status === 'queued') {
    const ahead = inv.queue_ahead ?? 0;
    return ahead > 0 ? `${ahead} ${ahead === 1 ? 'investigation is' : 'investigations are'} ahead of this one` : 'Next in line';
  }
  if (!inv.items_total) return inv.status_message ?? '';
  const parts = [`${inv.items_done} of ${inv.items_total} items analyzed`];
  if (inv.items_failed) parts.push(`${inv.items_failed} failed`);
  if (inv.items_skipped) parts.push(`${inv.items_skipped} left out by the item limit`);
  return parts.join(' · ');
}

function elapsed(inv: RcaInvestigation): string | null {
  const from = toDate(inv.started_at);
  if (!from) return null;
  const to = toDate(inv.finished_at) ?? new Date();
  return formatElapsed(Math.round((to.getTime() - from.getTime()) / 1000));
}

function InvestigationView({
  slug,
  runId,
  investigation: inv,
}: {
  slug: string;
  runId: string;
  investigation: RcaInvestigation;
}) {
  const cancel = useCancelInvestigation(slug, runId);
  const [confirm, setConfirm] = useState(false);
  const status = STATUS[inv.status];
  const active = RCA_ACTIVE.includes(inv.status);
  const took = elapsed(inv);
  const files = FILES.filter((f) => inv.files.some((x) => x.name === f.name));
  return (
    <div className={styles.stack} data-testid="rca-investigation" data-status={inv.status}>
      <div className={styles.controls}>
        <StatusMark tone={status.tone} shape={status.shape} label={status.label} />
        <Text variant="sm" as="span" data-testid="rca-progress">
          {progressLine(inv)}
        </Text>
        <Text variant="sm" as="span">
          {[
            inv.created_by ? `Started by ${inv.created_by}` : null,
            inv.created_at ? formatAgo(inv.created_at) : null,
            took ? `ran ${took}` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        {inv.can_cancel ? (
          <Button size="sm" variant="neutral" onPress={() => setConfirm(true)} loading={cancel.isPending}>
            Stop
          </Button>
        ) : null}
      </div>
      {inv.status_message && !active ? (
        <InlineNotice
          tone={inv.status === 'failed' ? 'danger' : inv.status === 'done' ? 'info' : 'neutral'}
          data-testid="rca-result"
        >
          {inv.status_message}
        </InlineNotice>
      ) : null}
      {files.length ? (
        <div className={styles.controls} data-testid="rca-files">
          {files.map((f) => (
            <LinkButton key={f.name} size="sm" variant="neutral" href={rcaFileUrl(slug, inv.id, f.name)} download>
              {f.label}
            </LinkButton>
          ))}
        </div>
      ) : null}
      {inv.tasks?.length ? <TaskTable tasks={inv.tasks} /> : null}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Stop this investigation?"
        description="Running sessions end within about 15 seconds. Items already analyzed are not published."
        tone="danger"
        confirmLabel="Stop investigation"
        onConfirm={() => cancel.mutateAsync(inv.id).then(() => undefined)}
      />
    </div>
  );
}

const TASK_COLUMNS: Column<RcaTask>[] = [
  {
    id: 'what',
    header: 'Step',
    cell: (t) => (t.kind === 'item' ? <span className={styles.mono}>{t.item_id}</span> : KIND_LABEL[t.kind]),
    width: 220,
  },
  {
    id: 'status',
    header: 'Status',
    cell: (t) => {
      const s = STATUS[t.status];
      return <StatusMark tone={s.tone} shape={s.shape} label={t.status === 'running' ? 'Running' : s.label} />;
    },
    width: 140,
  },
  { id: 'attempt', header: 'Attempt', cell: (t) => (t.attempt ? String(t.attempt) : '–'), width: 90 },
  {
    id: 'note',
    header: 'Note',
    cell: (t) => (t.status === 'failed' ? t.error || t.message : t.summary || t.message) || '',
    flex: true,
    minWidth: 240,
  },
];

function TaskTable({ tasks }: { tasks: RcaTask[] }) {
  return (
    <DataTable<RcaTask>
      aria-label="Investigation steps"
      columns={TASK_COLUMNS}
      rows={tasks}
      rowKey={(t) => t.id}
      variant="embedded"
      density="compact"
      densityLocked
    />
  );
}
