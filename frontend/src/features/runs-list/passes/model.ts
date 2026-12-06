/** Pure model of the pass rows: row view, issue summaries, remembered metric. */
import type { RunPass } from '@/api/dashboardTypes';

export type PassView = { kind: 'pass'; pass: RunPass; status: string };
export type QueuedView = { kind: 'queued'; first: number; last: number; count: number; notRun: boolean };

/** One row per started pass; waiting passes collapse into one row ("not run" once the run ended without them). */
export function passRowsView(
  passes: RunPass[],
  samples: number,
  runStatus: string,
): { rows: Array<PassView | QueuedView> } {
  const terminal = { STOPPED: 'stopped', FAILED: 'failed', COMPLETED: 'completed' }[runStatus.toUpperCase()];
  const notRun = ['STOPPED', 'FAILED', 'CANCELED', 'CANCELLED'].includes(runStatus.toUpperCase());
  const rows: Array<PassView | QueuedView> = [];
  const have = new Set(passes.map((p) => p.pass_number));
  const queued: number[] = [];
  for (const p of passes) {
    const raw = String(p.status || 'unknown').toLowerCase();
    if (raw === 'pending') queued.push(p.pass_number);
    else
      rows.push({
        kind: 'pass',
        pass: p,
        status: (raw === 'running' || raw === 'scoring') && terminal ? terminal : raw,
      });
  }
  for (let n = 1; n <= samples; n++) if (!have.has(n)) queued.push(n);
  if (queued.length) {
    queued.sort((a, b) => a - b);
    rows.push({
      kind: 'queued',
      first: queued[0]!,
      last: queued[queued.length - 1]!,
      count: queued.length,
      notRun,
    });
  }
  return { rows };
}

/** What a live pass row's progress shows: the bar, its text, its accessible label and its tooltip. */
export interface PassProgressView {
  /** items done (scored, or failed) */
  done: number;
  total: number;
  /** items whose task ran (the bar's lighter fill), when more than are done */
  ahead: number | null;
  unit: string;
  /** names the `ahead` count in the text ("run 37/148 · scored 0/148"); null: the text has one count */
  aheadUnit: string | null;
  label: string;
  title: string;
}

/**
 * The progress of a running or scoring pass. The SDK runs pass n+1's tasks once every task of pass n has run, while
 * pass n's outputs still wait for their metrics (scored first in, first out, across passes). An item is done once
 * scored, so a pass can have run many tasks and scored none: it shows both counts ("run 37/148 · scored 0/148", a
 * lighter fill for the run tasks under the solid scored fill) instead of a stuck "items 0/148". A Scoring pass has
 * run every task: its text is the scored count ("items 90/148"). When nothing waits for a metric, "items 10/24".
 */
export function passProgress(
  pass: Pick<RunPass, 'pass_number' | 'items_started' | 'completed_count' | 'items_total'>,
  status: string,
): PassProgressView | null {
  const total = pass.items_total;
  if ((status !== 'running' && status !== 'scoring') || !total) return null;
  const n = pass.pass_number;
  const done = pass.completed_count ?? 0;
  const ran = Math.max(done, pass.items_started ?? done);
  if (status === 'scoring')
    return {
      done,
      total,
      ahead: ran > done ? ran : null,
      unit: 'items',
      aheadUnit: null,
      label: `Pass ${n}, every task ran, items ${done} of ${total} scored`,
      title: `Pass ${n}: every task has run; ${done} of ${total} items scored, the others wait for their metrics`,
    };
  if (ran > done)
    return {
      done,
      total,
      ahead: ran,
      unit: 'scored',
      aheadUnit: 'run',
      label: `Pass ${n}, run ${ran} of ${total}, scored ${done} of ${total}`,
      title:
        `Pass ${n}: ${ran} of ${total} tasks started, ${done} items done (scored or failed). ` +
        'Metrics score outputs in the order the tasks ran, so the scores of this pass come after the earlier passes',
    };
  return {
    done,
    total,
    ahead: null,
    unit: 'items',
    aheadUnit: null,
    label: `Pass ${n}, items ${done} of ${total}`,
    title: '',
  };
}

/** "Passes 4–5 waiting to start" / "Pass 3 not run". */
export function queuedText(q: QueuedView): string {
  const label = q.first === q.last ? `Pass ${q.first}` : `Passes ${q.first}–${q.last}`;
  return `${label} ${q.notRun ? 'not run' : 'waiting to start'}`;
}

export interface PassIssue {
  kind: 'task' | 'metric' | 'retry';
  count: number;
  glyph: string;
  tone: 'danger' | 'warning' | 'info';
  /** Tooltip and accessible text. */
  text: string;
}

/** The non-zero issues of one pass (task errors, metric errors, retries), in severity order. */
export function passIssues(
  p: Pick<RunPass, 'task_error_count' | 'metric_error_count' | 'retry_count' | 'error_count'>,
): PassIssue[] {
  const taskErr = p.task_error_count ?? 0;
  const metricErr = p.metric_error_count ?? 0;
  const retries = p.retry_count ?? 0;
  const anyErr = p.error_count ?? 0;
  const out: PassIssue[] = [];
  const task = taskErr || (anyErr && !metricErr ? anyErr : 0);
  if (task)
    out.push({
      kind: 'task',
      count: task,
      glyph: '!',
      tone: 'danger',
      text: `${task} task error${task > 1 ? 's' : ''} in this pass`,
    });
  if (metricErr)
    out.push({
      kind: 'metric',
      count: metricErr,
      glyph: '~',
      tone: 'warning',
      text: `${metricErr} metric error${metricErr > 1 ? 's' : ''} in this pass`,
    });
  if (retries)
    out.push({
      kind: 'retry',
      count: retries,
      glyph: '↻',
      tone: 'info',
      text: `${retries} retr${retries === 1 ? 'y' : 'ies'} in this pass`,
    });
  return out;
}

/** One sentence for the whole Issues cell ("1 task error, 2 retries in this pass"), '' when clean. */
export function issuesSummaryText(issues: PassIssue[]): string {
  return issues.map((i) => i.text.replace(/ in this pass$/, '')).join(', ');
}

export const passesMetricKey = (slug: string) => `qym:runs:passes-metric:${slug}`;

/** The metric last chosen in a passes panel of this project (session only). */
export function readStoredMetric(slug: string): string | null {
  try {
    return sessionStorage.getItem(passesMetricKey(slug)) || null;
  } catch {
    return null;
  }
}

export function writeStoredMetric(slug: string, metric: string): void {
  try {
    sessionStorage.setItem(passesMetricKey(slug), metric);
  } catch {
    /* storage unavailable: the choice just is not remembered */
  }
}
