import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { performanceError } from '@/api/performance';
import { useStartVizRun, useVizSetup } from '@/api/vizAgent';
import { projectPath, vizAgentPath, vizRunPath } from '@/app/routes';
import styles from '@/features/performance/components/new/newRun.module.css';
import { Name } from '@/features/performance/components/shared/Name';
import { useDocumentTitle } from '@/features/shell/hooks';
import { fullWidth } from '@/features/shell/layout';
import { useProjectContext } from '@/features/shell/ProjectContext';
import { VizNewRunSkeleton } from './VizSkeleton';
import {
  Button,
  ConfirmDialog,
  ErrorState,
  InlineNotice,
  PageHeader,
  Stack,
  StateTag,
  TextField,
  TextLink,
} from '@/ui';
import {
  countOf,
  duration,
  envKey,
  estimate,
  initialDraft,
  problemsOf,
  questionCount,
  times,
  versionLabel,
  versionsOf,
  type Draft,
  type Problem,
} from './components/new/run';
import { EnvironmentStep, JudgeStep, QuestionsStep, SignInStatus } from './components/new/Steps';
import { steps, WizardFrame } from './components/new/WizardFrame';
import local from './components/new/new.module.css';
import type { Setup } from './types';

const refusalLinks = new Map<string, Problem['fix']>([
  ['no_worker_key', 'Worker'],
  ['worker_not_connected', 'Worker'],
  ['run_active', 'Run'],
  ['dataset_not_published', 'Questions'],
  ['dataset_empty', 'Questions'],
  ['environment_no_sign_in', 'Environments'],
  ['load_test_running', 'Environment'],
  ['no_judge_connection', 'Settings'],
  ['recorded_not_available', 'Environment'],
]);

export function VizNewRunPage() {
  const { slug, readOnly } = useProjectContext();
  useDocumentTitle('New run · Viz agent');
  const query = useVizSetup(slug);
  if (query.isPending) return <VizNewRunSkeleton />;
  return (
    <div className={`${fullWidth} ${styles.page}`}>
      <PageHeader
        wrap
        title="New run"
        description="Pick an environment, questions and a judge. Then review."
      />
      <div className={`${styles.body} ${local.wrap}`}>
        {query.data ? (
          <>
            {query.isError ? (
              <InlineNotice tone="warning">
                Could not refresh the setup. <Button onPress={() => void query.refetch()}>Retry</Button>
              </InlineNotice>
            ) : null}
            <Wizard
              key={slug}
              slug={slug}
              setup={
                readOnly ? { ...query.data, can: { start: false, start_production: false } } : query.data
              }
              onRefresh={() => void query.refetch()}
            />
          </>
        ) : query.isError ? (
          <ErrorState
            error={query.error}
            title="Could not load the run setup"
            onRetry={() => void query.refetch()}
          />
        ) : null}
      </div>
    </div>
  );
}

function Wizard({ slug, setup, onRefresh }: { slug: string; setup: Setup; onRefresh: () => void }) {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const [draft, setDraft] = useState<Draft>(() => initialDraft(setup));
  const [confirm, setConfirm] = useState(false);
  const start = useStartVizRun(slug);
  const env = setup.environments.find((e) => envKey(e) === draft.environment);
  const version = versionsOf(setup).find((v) => v.id === draft.version);
  const recorded = env?.kind === 'recorded';
  const time = estimate(setup, draft, version?.questions ?? 0, recorded);
  const problems = problemsOf(setup, draft, env, version);
  const review = step === 3;
  const home = vizAgentPath(slug);
  const settings = vizAgentPath(slug, 'settings');
  const environments = vizAgentPath(slug, 'environments');
  function change(patch: Partial<Draft>) {
    if (start.isError) start.reset();
    setDraft({ ...draft, ...patch });
  }
  function go(next: number) {
    setStep(next);
    setReached(Math.max(reached, next));
  }
  function fixLink(fix: Problem['fix']) {
    if (fix === 'Run')
      return setup.active_run ? (
        <TextLink to={vizRunPath(slug, setup.active_run.id)}>Open run</TextLink>
      ) : null;
    const index = steps.findIndex((s) => s.label === fix);
    if (index >= 0) return <Button onPress={() => go(index)}>{fix}</Button>;
    const to =
      fix === 'Project settings'
        ? projectPath(slug, 'settings')
        : fix === 'Environments'
          ? environments
          : fix === 'Settings'
            ? settings
            : home;
    return <TextLink to={to}>{fix}</TextLink>;
  }
  function launch() {
    if (!env || !version || problems.length || start.isPending) return;
    setConfirm(false);
    start.mutate(
      {
        ...(draft.name?.trim() ? { name: draft.name.trim() } : {}),
        environment_kind: env.kind,
        target_id: env.id,
        dataset_version_id: version.id,
        asks: draft.asks,
        judge: draft.judge,
        readings: draft.readings,
        ...(env.is_production ? { confirm_production: true } : {}),
      },
      {
        onSuccess: (run) => navigate(vizRunPath(slug, run.id)),
        onError: onRefresh,
      },
    );
  }
  const failure = start.isError ? performanceError(start.error) : null;
  const fix = failure && refusalLinks.get(failure.code);
  const facts = (
    <dl className={styles.facts}>
      <dt>Environment</dt>
      <dd>
        {env ? <Name text={env.name} /> : 'Not chosen'}{' '}
        {env?.is_production ? <StateTag tone="danger">Production</StateTag> : null}
        {review && env?.address ? (
          <div className={styles.host} dir="ltr">
            {env.address}
          </div>
        ) : null}
      </dd>
      {review && env ? (
        <>
          <dt>Sign-in</dt>
          <dd>
            <SignInStatus value={env.sign_in} />
          </dd>
        </>
      ) : null}
      <dt>Questions</dt>
      <dd>
        {reached < 1 ? (
          'Step 2'
        ) : version ? (
          <>
            <Name text={versionLabel(version)} />, {questionCount(version.questions)}
          </>
        ) : (
          'Not chosen'
        )}
      </dd>
      {reached >= 2 ? (
        <>
          <dt>Asked</dt>
          <dd>{times(draft.asks)}</dd>
        </>
      ) : null}
      <dt>Judge</dt>
      <dd>
        {reached < 2 ? (
          'Step 3'
        ) : !draft.judge ? (
          'No judge'
        ) : !setup.settings.models.length ? (
          'No model selected'
        ) : (
          <>
            {(review ? setup.settings.models : setup.settings.models.slice(0, 1)).map((model, index) => (
              <div key={index}>
                <Name text={model} />
              </div>
            ))}
            Reads each chart {times(draft.readings)}
          </>
        )}
      </dd>
      {review ? (
        <>
          <dt>Settings</dt>
          <dd>{setup.settings.version ? `v${setup.settings.version}` : 'Built-in settings'}</dd>
          <dt>Charts</dt>
          <dd>Up to {time.charts} with 2 tools</dd>
        </>
      ) : null}
      <dt>Estimated time</dt>
      <dd>{reached < 2 ? 'Step 3' : version ? duration(time.total) : 'Choose questions first'}</dd>
    </dl>
  );
  return (
    <>
      <WizardFrame
        step={step}
        go={go}
        onCancel={() => navigate(home)}
        onStart={() => (env?.is_production ? setConfirm(true) : launch())}
        busy={start.isPending}
        blocked={problems[0]?.message}
        facts={facts}
      >
        {step === 0 ? (
          <EnvironmentStep
            setup={setup}
            value={draft.environment}
            environmentsPath={environments}
            onSelect={(environment) =>
              change({
                environment,
                asks: environment === 'recorded' ? 1 : recorded ? countOf(setup.settings.asks) : draft.asks,
              })
            }
          />
        ) : step === 1 ? (
          <QuestionsStep
            slug={slug}
            setup={setup}
            value={draft.version}
            onSelect={(version) => change({ version })}
          />
        ) : step === 2 ? (
          <JudgeStep
            setup={setup}
            draft={draft}
            questions={version?.questions ?? 0}
            recorded={recorded}
            onChange={change}
            settingsPath={settings}
          />
        ) : (
          <Stack>
            <TextField
              label="Run name"
              value={draft.name ?? ''}
              maxLength={200}
              onChange={(name) => change({ name })}
            />
            {facts}
            {problems.map(({ message, fix }) => (
              <InlineNotice key={message} tone="warning">
                {message} {fixLink(fix)}
              </InlineNotice>
            ))}
            {env?.is_production ? (
              <InlineNotice tone="warning">
                This run sends real questions to production. You will need to confirm.
              </InlineNotice>
            ) : null}
            {start.isError ? (
              <InlineNotice tone="danger" lead="Run not started.">
                {failure?.message ?? 'Check your connection and try again.'} {fix ? fixLink(fix) : null}
              </InlineNotice>
            ) : null}
          </Stack>
        )}
      </WizardFrame>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Start a production run?"
        tone="danger"
        description={`This sends ${questionCount(version?.questions ?? 0)} to ${env?.name} ${times(draft.asks)}.`}
        requireText={env?.name}
        inputLabel="Type the environment name to confirm"
        confirmLabel="Start run"
        onConfirm={launch}
      />
    </>
  );
}
