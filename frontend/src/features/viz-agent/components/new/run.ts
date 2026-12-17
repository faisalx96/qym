import { versionLabel as versionNumber } from '../../results';
export { questions as questionCount, times } from '../../results';
import type { Setup, StartRun } from '../../types';
import { LIMIT } from './questions';

export type Environment = Setup['environments'][number];
export type Count = StartRun['asks'];
export type Draft = Pick<StartRun, 'asks' | 'readings' | 'judge' | 'name'> & {
  environment: string | null;
  version: string | null;
};
export const envKey = (env: Environment) => (env.kind === 'recorded' ? 'recorded' : env.id);
export const countOf = (value: number): Count => (value === 1 || value === 5 ? value : 3);
export const versionsOf = (setup: Setup) =>
  setup.datasets.flatMap((dataset) =>
    dataset.versions.map((version) => ({ ...version, name: dataset.name })),
  );
export type Version = ReturnType<typeof versionsOf>[number];
export const versionLabel = (version: Version) => `${version.name} ${versionNumber(version.version)}`;

export function initialDraft(setup: Setup): Draft {
  const env = setup.environments[0];
  return {
    environment: env ? envKey(env) : null,
    version:
      versionsOf(setup).find((v) => v.status === 'published' && v.questions && v.questions <= LIMIT)?.id ??
      null,
    asks: env?.kind === 'recorded' ? 1 : countOf(setup.settings.asks),
    judge: true,
    readings: countOf(setup.settings.readings),
  };
}

export function estimate(setup: Setup, draft: Draft, questions: number, recorded: boolean) {
  const asks = questions * draft.asks;
  const charts = asks * 2;
  const batches = Math.ceil(asks / (setup.settings.ask_parallel ?? 1));
  const asking = recorded
    ? 0
    : batches * setup.speed.seconds_per_ask + Math.max(0, batches - 1) * (setup.settings.ask_pause_s ?? 0);
  const judging = draft.judge
    ? (charts * draft.readings * setup.speed.seconds_per_reading) / setup.settings.judge_parallel
    : 0;
  return { charts, asking, judging, total: asking + judging };
}

export function duration(seconds: number) {
  const minutes = Math.round(seconds / 60);
  if (seconds < 60) return 'under 1min';
  return minutes < 60 ? `${minutes}min` : `${Math.floor(minutes / 60)}h ${minutes % 60}min`;
}

export type Problem = {
  message: string;
  fix:
    | 'Environment'
    | 'Questions'
    | 'Judge'
    | 'Settings'
    | 'Worker'
    | 'Run'
    | 'Environments'
    | 'Project settings';
};
export function problemsOf(setup: Setup, draft: Draft, env?: Environment, version?: Version) {
  const problems: Problem[] = [];
  const add = (message: string, fix: Problem['fix']) => problems.push({ message, fix });
  if (!setup.can.start) add('Ask a project manager for permission to start runs.', 'Project settings');
  if (!setup.worker.key) add('Choose a worker key.', 'Worker');
  else if (setup.worker.key_mismatch) add('The worker is using a different key.', 'Worker');
  if (setup.worker.state !== 'connected') add('The worker is not connected.', 'Worker');
  if (setup.active_run) add(`Run ${setup.active_run.number} is still active.`, 'Run');
  else if (setup.busy) add('Another run is active in this project.', 'Run');
  if (!env) add('Choose an environment.', 'Environment');
  else {
    if (env.is_production && !setup.can.start_production)
      add('Only a project manager can start a production run.', 'Environment');
    if (env.kind === 'recorded' && !setup.worker.recorded_questions)
      add('The worker has no recorded answers.', 'Environment');
    if (env.sign_in === 'missing' || env.sign_in === 'rejected')
      add('Save a working sign-in for this environment.', 'Environments');
    if (env.busy)
      add('A load test is running here. Wait for it to finish or choose another environment.', 'Environment');
  }
  if (!version || version.status !== 'published') add('Choose a published dataset version.', 'Questions');
  else if (!version.questions) add('Choose a version with at least one question.', 'Questions');
  else if (version.questions > LIMIT) add('Choose a version with at most 2,000 questions.', 'Questions');
  if (draft.judge && !setup.settings.models.length)
    add('Add a judge model name in Settings or turn off the judge.', 'Settings');
  else if (draft.judge && !setup.settings.judge_ready)
    add('Choose a connection in Settings or turn off the judge.', 'Judge');
  return problems;
}
