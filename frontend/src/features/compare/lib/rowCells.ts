/** How one run's row reads on the page: metric cell text, pass/fail, error kind (run-detail rowDisplay, per compare run). */
import {
  errorsLeftOut,
  formatBooleanCell,
  formatMetricObservation,
  formatPercent,
  getRowScore,
  isItemTaskError,
  metricPasses,
  partialMetricErrorMarker,
  partialMetricErrors,
  rowMetricPasses,
  rowPassCount,
  type MetricDirection,
  type MetricType,
} from '@/lib/metrics';
import type { Row } from '@/features/run-detail/types';
import type { CompareModel, CompareRun } from './model';
import type { MetricCtx } from './scoring';

export interface MetricCellView {
  metric: string;
  value: number | null;
  text: string;
  type: MetricType;
  direction: MetricDirection;
  error: 'task' | 'metric' | null;
  /** Some passes of a repeat item errored but the value stands: the ⚠ marker after it (run page `metricCell`). */
  marker: { tone: 'task' | 'metric'; label: string } | null;
  edited: boolean;
}

export function metricCellFor(
  model: CompareModel,
  run: CompareRun,
  row: Row,
  metric: string,
): MetricCellView {
  const idx = run.metricIndex[metric];
  const type = model.types[metric] ?? 'score';
  const direction = model.directions[metric] ?? null;
  const { score, isError } =
    idx === undefined ? { score: null, isError: false } : getRowScore(row, idx, metric, direction);
  // "Error" only when no pass has a value; a repeat item with some errored passes shows its value and the ⚠ marker
  const partial = isError ? partialMetricErrors(row, metric, direction) : null;
  const marker = partial ? partialMetricErrorMarker(metric, partial, direction) : null;
  const meta = row.metric_meta?.[metric] as Record<string, unknown> | undefined;
  const edited = !!meta && String(meta.modified ?? '').toLowerCase() === 'true';
  return {
    metric,
    value: score,
    text: cellText(model, metric, score, rowPassCount(row, metric) > 1),
    type,
    direction,
    error: isError && !partial ? (isItemTaskError(row) ? 'task' : 'metric') : null,
    marker,
    edited,
  };
}

/**
 * A score as the run page's items table writes it: a boolean reads True / False for one value and the rate of True
 * when the cell aggregates more than one pass (r26, D7: the shared `formatBooleanCell`), a numeric in its unit, else
 * a percent.
 */
function cellText(model: CompareModel, metric: string, score: number | null, aggregated: boolean): string {
  if (score === null) return '—';
  const type = model.types[metric] ?? 'score';
  if (type === 'boolean') return formatBooleanCell(score, aggregated);
  if (type === 'numeric') return formatMetricObservation(score, type, model.specs[metric]);
  return formatPercent(score, 1);
}

/**
 * One compare column's cell for one item (round 18, the items table). A column of one run or one pass is that run's
 * cell. A repeat run's "Run average" column averages the item's passes as the column means do (`columnItemScores`),
 * and reads as the run page reads a repeat item: "Error" when no pass has a value, else the mean with the ⚠ marker
 * when some passes errored (on a lower-is-better metric a task error still reads "Error").
 */
export function columnCellFor(
  model: CompareModel,
  runIdxs: readonly number[],
  rows: ReadonlyArray<Row | null>,
  metric: string,
): MetricCellView | null {
  const cells = runIdxs.flatMap((i) => {
    const run = model.runs[i];
    const row = rows[i];
    return run && row && run.metricIndex[metric] !== undefined
      ? [metricCellFor(model, run, row, metric)]
      : [];
  });
  if (cells.length <= 1) return cells[0] ?? null;
  const first = cells[0]!;
  const scored = cells.filter((c) => c.value !== null);
  const clean = scored.filter((c) => !c.error);
  const task = cells.filter((c) => c.error === 'task').length;
  const scorer = cells.filter((c) => c.error === 'metric').length;
  const edited = cells.some((c) => c.edited);
  if (!clean.length || (task && errorsLeftOut(first.direction))) {
    const error = task || scorer ? (task >= scorer ? 'task' : 'metric') : null;
    return { ...first, value: null, text: '—', error, marker: null, edited };
  }
  const value = scored.reduce((n, c) => n + c.value!, 0) / scored.length;
  const marker =
    task || scorer
      ? partialMetricErrorMarker(metric, { passes: cells.length, scorer, task }, first.direction)
      : null;
  return { ...first, value, text: cellText(model, metric, value, true), error: null, marker, edited };
}

/** A metric that has a pass threshold (run page `metricHasPassThreshold`): its values read plain green or red. */
export function hasPassThreshold(model: CompareModel, metric: string): boolean {
  return !model.isBoolean[metric] && model.types[metric] !== 'numeric' && !!model.directions[metric];
}

/**
 * The verdict of one cell, as the run page's items table judges it: null where the metric has no pass threshold or the
 * cell has no value; a value with partial pass errors is judged as its status is (lower is better: an error fails it).
 */
export function cellVerdict(
  model: CompareModel,
  ctx: MetricCtx,
  cell: MetricCellView,
): 'pass' | 'fail' | null {
  if (!hasPassThreshold(model, cell.metric) || cell.value === null || cell.error) return null;
  const passes = cell.marker
    ? rowMetricPasses({ score: cell.value, isError: true }, ctx.threshold, ctx.direction, ctx.isBoolean)
    : metricPasses(cell.value, ctx.threshold, ctx.direction, ctx.isBoolean);
  return passes === null ? null : passes ? 'pass' : 'fail';
}

export type PillState = 'pass' | 'fail' | 'error' | 'none';

export function pillState(
  run: CompareRun,
  row: Row | null,
  ctx: MetricCtx,
): { state: PillState; score: number | null } {
  if (!row || run.metricIndex[ctx.metric] === undefined) return { state: 'none', score: null };
  const outcome = getRowScore(row, run.metricIndex[ctx.metric] as number, ctx.metric, ctx.direction);
  if (outcome.isError && (ctx.direction === 'minimize' || outcome.score === null || isItemTaskError(row))) {
    return { state: 'error', score: outcome.score };
  }
  if (outcome.score === null) return { state: 'none', score: null };
  const passed = rowMetricPasses(outcome, ctx.threshold, ctx.direction, ctx.isBoolean);
  return { state: passed === null ? 'none' : passed ? 'pass' : 'fail', score: outcome.score };
}

/** Archived project: no edit controls. A submitted/approved run keeps its scores as reviewed. */
export const runReadOnly = (run: CompareRun) => !!run.run.project?.archived;
export const runScoresLocked = (run: CompareRun) =>
  ['SUBMITTED', 'APPROVED'].includes(String(run.run.status).toUpperCase());

/**
 * The run with the unique best score on an item (null on ties, no declared direction, fewer than two scores, or
 * when any run errored on it). `states` are the runs' pill states in run order.
 */
export function uniqueBestRun(
  scores: ReadonlyArray<number | null>,
  states: readonly PillState[],
  direction: MetricDirection,
): number | null {
  if (!direction || states.includes('error')) return null;
  const valid = scores.map((s, i) => ({ s, i })).filter((x): x is { s: number; i: number } => x.s !== null);
  if (valid.length < 2) return null;
  const sign = direction === 'minimize' ? -1 : 1;
  const best = Math.max(...valid.map((x) => sign * x.s));
  const winners = valid.filter((x) => sign * x.s === best);
  return winners.length === 1 ? winners[0]!.i : null;
}
