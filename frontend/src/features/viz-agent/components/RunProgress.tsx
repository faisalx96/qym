import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useStopVizRun } from '@/api/vizAgent';
import { vizAgentPath, vizRunPath } from '@/app/routes';
import { useProjectContext } from '@/features/shell/ProjectContext';
import { formatElapsed, formatTableDate } from '@/lib/dates';
import {
  Button,
  Card,
  ConfirmDialog,
  Icon,
  InlineNotice,
  StatStrip,
  StatusMark,
  Tag,
  TextField,
  TextLink,
  type StatusMarkProps,
} from '@/ui';
import { times, versionLabel } from '../results';
import type { RunStatus, RunSummary } from '../types';
import { useSignIn } from './environments/useSignIn';
import s from '../viz.module.css';

const statuses: Record<RunStatus, StatusMarkProps> = {
  queued: { label: 'Queued', tone: 'neutral', shape: 'ring' },
  running: { label: 'Running', tone: 'info', shape: 'orbit' },
  waiting_for_token: { label: 'Waiting for a new sign-in', tone: 'warning', shape: 'hourglass' },
  stopping: { label: 'Stopping', tone: 'warning', shape: 'pause' },
  stopped: { label: 'Stopped', tone: 'warning', shape: 'pause' },
  failed: { label: 'Failed', tone: 'danger', shape: 'cross' },
  finished: { label: 'Finished', tone: 'success', shape: 'full' },
};

export function RunState({ status }: { status: RunStatus }) {
  return <StatusMark wrap {...statuses[status]} />;
}

export function DatasetTag({ dataset }: { dataset: RunSummary['dataset'] }) {
  return (
    <Tag kind="dataset">
      <Icon name="database" size={12} />
      <bdi>
        {dataset.name} {versionLabel(dataset.version)}
      </bdi>
    </Tag>
  );
}

function SignIn({ run }: { run: RunSummary }) {
  const { slug, readOnly, canManage } = useProjectContext();
  const [saved, setSaved] = useState(false);
  const targetId = run.environment.id;
  const signIn = useSignIn(slug, targetId, run.token_needed);
  if (!targetId || readOnly || (run.environment.is_production && !canManage)) {
    return (
      <InlineNotice tone="warning">
        Ask a project manager to update the sign-in for {run.environment.name}.
      </InlineNotice>
    );
  }

  async function submit() {
    setSaved(false);
    setSaved(await signIn.save());
  }

  return (
    <div className={s.signIn}>
      <div>
        <strong>Sign in to {run.environment.name} again.</strong>
        {!signIn.saved && (
          <div>The run will continue from where it stopped. Paste both new tokens from the same sign-in.</div>
        )}
      </div>
      <div className={s.columns}>
        <TextField
          label="Refresh token"
          placeholder="Paste the refresh token"
          type="password"
          autoComplete="off"
          value={signIn.refresh}
          onChange={signIn.setRefresh}
          isDisabled={signIn.busy || signIn.saved === 'refresh_token'}
        />
        <TextField
          label="Access token"
          placeholder="Paste the access token"
          type="password"
          autoComplete="off"
          value={signIn.access}
          onChange={signIn.setAccess}
          isDisabled={signIn.busy || signIn.saved === 'access_token'}
        />
      </div>
      <div className={s.row}>
        <Button
          variant="primary"
          icon={<Icon name="play" size={12} />}
          onPress={submit}
          isDisabled={signIn.disabled}
          disabledReason={signIn.saved ? 'Paste the missing token.' : 'Paste both tokens.'}
          loading={signIn.busy}
        >
          Use these tokens and carry on
        </Button>
        <TextLink to={vizAgentPath(slug, 'environments')}>How to get the tokens</TextLink>
      </div>
      {saved && <div role="status">Tokens saved. Waiting for the worker to continue.</div>}
      {signIn.error && <InlineNotice tone="danger">{signIn.error}</InlineNotice>}
    </div>
  );
}

export function ProgressBar({ run }: { run: RunSummary }) {
  const { charts_done, charts_total, questions_done } = run.progress;
  const fraction = charts_total
    ? charts_done / charts_total
    : questions_done / Math.max(run.questions_total, 1);
  return (
    <div className={s.track} aria-hidden="true">
      <div
        className={s.fill}
        data-tone={run.status === 'waiting_for_token' ? 'warning' : 'success'}
        style={{ width: `${Math.min(1, fraction) * 100}%` }}
      />
    </div>
  );
}

export function RunProgress({ run, home = false }: { run: RunSummary; home?: boolean }) {
  const { slug } = useProjectContext();
  const [confirm, setConfirm] = useState(false);
  const stop = useStopVizRun(slug, run.id);
  const waiting = run.status === 'waiting_for_token';
  const { progress } = run;
  return (
    <Card>
      <div className={s.stack}>
        <div className={s.between}>
          <div className={s.row}>
            {home && (
              <Link className={s.name} data-link="name" to={vizRunPath(slug, run.id)}>
                Run {run.number}
              </Link>
            )}
            <RunState status={run.status} />
          </div>
          {run.can.stop && (
            <Button variant="danger" icon={<Icon name="stop" size={12} />} onPress={() => setConfirm(true)}>
              Stop run
            </Button>
          )}
        </div>
        {home && (
          <div className={s.row}>
            <strong dir="auto">{run.environment.name}</strong>
            <DatasetTag dataset={run.dataset} />
            <span>Asked {times(run.asks)}</span>
            <span>
              {run.started_at ? 'Started' : 'Requested'} {formatTableDate(run.started_at ?? run.requested_at)}
              {run.requested_by && (
                <>
                  {' '}
                  by <bdi>{run.requested_by.name}</bdi>
                </>
              )}
            </span>
          </div>
        )}
        <StatStrip
          live
          pairs
          variant="compact"
          aria-label="Progress"
          items={[
            {
              label: 'Questions',
              value: (
                <>
                  {progress.questions_done} <span className={s.muted}>of {run.questions_total}</span>
                </>
              ),
            },
            {
              label: 'Step now',
              value: (
                <span className={s.words}>
                  {waiting ? 'Paused' : (progress.step || statuses[run.status].label).replaceAll('_', ' ')}
                </span>
              ),
            },
            {
              label: run.judge.enabled ? 'Charts judged' : 'Charts checked',
              value: (
                <>
                  {progress.charts_done}{' '}
                  {progress.charts_total != null && (
                    <span className={s.muted}>of {progress.charts_total}</span>
                  )}
                </>
              ),
            },
            {
              label: 'Time left',
              value: (
                <span className={s.words}>
                  {waiting
                    ? 'After sign-in'
                    : progress.seconds_left == null
                      ? 'Estimating'
                      : formatElapsed(progress.seconds_left)}
                </span>
              ),
            },
          ]}
        />
        <ProgressBar run={run} />
        {run.worker_silent && (
          <InlineNotice tone="warning">
            The worker is not connected. The run continues when it returns.
          </InlineNotice>
        )}
        {progress.warnings.map((warning, i) => (
          <InlineNotice key={i} tone="warning">
            {warning}
          </InlineNotice>
        ))}
        {waiting && <SignIn key={`${run.id}:${run.token_needed}`} run={run} />}
      </div>
      <ConfirmDialog
        open={confirm && run.can.stop}
        onOpenChange={setConfirm}
        title={`Stop run ${run.number}?`}
        description="The run will stop. You can still read the results that arrived."
        confirmLabel="Stop run"
        tone="danger"
        onConfirm={async () => {
          await stop.mutateAsync();
        }}
      />
    </Card>
  );
}
