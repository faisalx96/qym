/**
 * The run count words, one meaning on every page: the run page's Overview strip and the compare run card read
 * them from here (r26 COUNT).
 *
 * - Items (Executions for a repeat run: item × pass): every item the run has a row for.
 * - Errors: the items (executions) whose task raised. A scorer error on an item whose task finished is not counted
 *   here; the metric cards, the Errors section and the items table show it per metric.
 * - Completed: the items (executions) that finished without a task error.
 * - Not received: the items whose outcome never arrived; Pending: the items still queued or running.
 *
 * So Completed + Errors + Not received + Pending = Items, and no item counts twice.
 */
import {
  hasTaskError,
  isNotReceivedRow,
  isRepeatAggregateRow,
  isTaskErrorPass,
  isTaskErrorRow,
  type MetricRow,
} from './metrics';

export interface RunCountTotals {
  /** Items, or executions (item × pass) for executionCounts. */
  total: number;
  completed: number;
  errors: number;
  notReceived: number;
  pending: number;
}

const PENDING = new Set(['pending', 'queued', 'in_progress', 'running']);

function isPendingRow(row: MetricRow): boolean {
  return PENDING.has(String(row.status ?? '').toLowerCase());
}

/** Item counts: a repeat row with a task error in any pass is one errored item. */
export function itemCounts(rows: readonly MetricRow[]): RunCountTotals {
  let errors = 0;
  let notReceived = 0;
  let pending = 0;
  for (const row of rows) {
    if (isNotReceivedRow(row)) notReceived += 1;
    else if (isPendingRow(row)) pending += 1;
    else if (hasTaskError(row)) errors += 1;
  }
  return {
    total: rows.length,
    completed: rows.length - errors - notReceived - pending,
    errors,
    notReceived,
    pending,
  };
}

/** The executions of one row: its pass attempts, else the run's passes. */
export function rowExecutions(row: MetricRow, passes: number): number {
  return Array.isArray(row.pass_attempts) && row.pass_attempts.length ? row.pass_attempts.length : passes;
}

/**
 * The passes of one row whose task raised (hasTaskError, pass by pass). A row without per-pass data (a plain item
 * row of a repeat run) carries its last pass's error: one errored execution.
 */
export function taskErrorPasses(row: MetricRow, passes: number): number {
  if (!isRepeatAggregateRow(row)) return isTaskErrorRow(row) ? 1 : 0;
  const attempts = Array.isArray(row.pass_attempts) ? row.pass_attempts : [];
  const names = Object.keys(row.pass_metric_meta ?? {});
  const n = rowExecutions(row, passes);
  let failed = 0;
  for (let i = 0; i < n; i++) {
    const attempt = attempts[i];
    if ((attempt && isTaskErrorRow(attempt)) || names.some((name) => isTaskErrorPass(row, name, i)))
      failed += 1;
  }
  return failed;
}

/** Execution counts of a repeat run (C062): every pass of every item counts once. */
export function executionCounts(rows: readonly MetricRow[], passes: number): RunCountTotals {
  let total = 0;
  let errors = 0;
  let notReceived = 0;
  let pending = 0;
  for (const row of rows) {
    const n = rowExecutions(row, passes);
    total += n;
    if (isNotReceivedRow(row)) notReceived += n;
    else if (isPendingRow(row)) pending += n;
    else errors += Math.min(n, taskErrorPasses(row, passes));
  }
  return { total, completed: total - errors - notReceived - pending, errors, notReceived, pending };
}
