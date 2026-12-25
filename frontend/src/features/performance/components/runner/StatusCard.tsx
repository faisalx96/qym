/** Runner page: is the runner connected, what it does, and the facts it reported about itself. */
import type { PerformanceRunnerRead, PerformanceRunnerStatus } from '@/api/performance';
import { formatTableDate } from '@/lib/dates';
import { CopyButton, StateTag, type StatStripItem } from '@/ui';
import { Name } from '../shared/Name';
import { RunnerFacts } from './RunnerFacts';
import { count, span } from '../../lib/format';
import { lastReport } from '../home/RunnerLine';
import styles from './runner.module.css';

/** What the runner is busy with, as far as the last read knows. */
function doing(read: PerformanceRunnerRead, runner: PerformanceRunnerStatus): string {
  if (!runner.fresh) return 'Unknown';
  const active = read.active_run;
  if (runner.reported_state === 'idle' || (runner.reported_state === null && !active))
    return 'Idle, ready for a run';
  if (!active) return 'Running a run';
  if (runner.reported_state === 'preflight') return `Getting run ${active.number} ready`;
  if (runner.reported_state === 'stopping') return `Stopping run ${active.number}`;
  if (runner.reported_state === 'finishing') return `Finishing run ${active.number}`;
  return `Running run ${active.number}`;
}

/** A phrase in a stat value is sans with tabular figures; only a bare id or value stays mono (§1). */
const words = (text: string) => <span className={styles.words}>{text}</span>;

export function StatusCard({
  read,
  runner,
}: {
  read: PerformanceRunnerRead;
  runner: PerformanceRunnerStatus;
}) {
  const limits = read.settings;
  const problems = runner.errors_last_hour;
  // The runner's state line is a compact StatStrip, as the Live worker's (D4): Problems turns orange above 0 (Q13).
  const state: StatStripItem[] = [
    {
      key: 'runner',
      label: 'Runner',
      value: (
        <StateTag tone={runner.fresh ? 'success' : 'danger'}>
          {runner.fresh ? 'Connected' : 'Not connected'}
        </StateTag>
      ),
    },
    { key: 'doing', label: 'Doing', value: words(doing(read, runner)) },
    { key: 'last', label: 'Last report', value: words(lastReport(runner)) },
    {
      key: 'problems',
      label: 'Problems in the last hour',
      value: count(problems),
      tone: problems > 0 ? 'warning' : undefined,
    },
  ];
  const commit = runner.info.suite_commit;
  return (
    <RunnerFacts
      state={state}
      facts={[
        // A runner's name is a name, not an id: sans (§1).
        { key: 'name', label: 'Name', value: <Name text={runner.name} /> },
        { key: 'location', label: 'Runs in', value: runner.info.location ?? '–' },
        { key: 'host', label: 'Host', value: runner.info.host ?? '–', mono: true },
        {
          key: 'version',
          label: 'Runner version',
          value: runner.info.runner_version ?? '–',
          mono: true,
        },
        {
          key: 'suite',
          label: 'Test suite version',
          value: commit ? (
            <span className={styles.copyLine}>
              <span title={commit}>{commit.slice(0, 12)}</span>
              <CopyButton text={commit} label="Copy the test suite version" />
            </span>
          ) : (
            '–'
          ),
          mono: true,
        },
        {
          key: 'since',
          label: 'Connected since',
          value: runner.registered_at ? formatTableDate(runner.registered_at) : '–',
        },
      ]}
      rules={[
        {
          key: 'fresh',
          label: 'Counts as connected',
          value: `while it reported within ${span(limits.fresh_within_s)}`,
        },
        {
          key: 'stale',
          label: 'A run is ended',
          value: `after ${span(limits.stale_after_s)} of silence`,
        },
        {
          key: 'queue',
          label: 'A queued run waits',
          value: `up to ${span(limits.queue_timeout_s)}`,
        },
        {
          key: 'late',
          label: 'A late result is taken',
          value: `up to ${span(limits.late_window_s)} after the end`,
        },
      ]}
    />
  );
}
