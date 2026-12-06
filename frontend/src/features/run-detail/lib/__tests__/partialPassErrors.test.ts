/**
 * 17 Nov R5 on the item level: a repeat item with some errored passes shows its value and the ⚠ marker, not "Error".
 * "Error" stays when no pass has a value, on a single-pass run, and on one selected pass. Scores, means and the
 * filters do not change.
 */
import { describe, expect, it } from 'vitest';
import {
  getRowScore,
  partialMetricErrorMarker,
  partialMetricErrors,
  rowMetricErrorCounts,
} from '@/lib/metrics';
import {
  applyItemFilters,
  buildFieldDefs,
  effectiveThresholds,
  emptyView,
  type RunView,
} from '../filterRules';
import { scopeRowToPass } from '../passScope';
import { metricCell, rowStatus } from '../rowDisplay';
import { buildRunModel } from '../runModel';
import type { Row, RunPayload } from '../../types';

const SCORER_ERROR = { status: 'error', error: 'scorer timed out' };
const TASK_ERROR = { label: 'error', task_error: true };

const specs = {
  accuracy: { score_type: 'boolean', direction: 'maximize', pass_threshold: 1, schema_version: 2 },
  latency_score: { score_type: 'percentage', direction: 'minimize', pass_threshold: 0.5, schema_version: 2 },
};
const names = ['accuracy', 'latency_score'];

/** One errored pass of four on both metrics; the aggregate counts it as 0 (maximize). */
const oneScorerError = {
  index: 0,
  item_id: 'one-scorer-error',
  status: 'completed',
  metric_values: [0.75, 0.2],
  pass_scores: { accuracy: [1, 1, 0, 1], latency_score: [0.2, 0.2, null, 0.2] },
  pass_metric_meta: { accuracy: [{}, {}, SCORER_ERROR, {}], latency_score: [{}, {}, SCORER_ERROR, {}] },
  pass_attempts: [
    { status: 'completed' },
    { status: 'completed' },
    { status: 'completed' },
    { status: 'completed' },
  ],
} as unknown as Row;

/** Every pass of accuracy errored: no value exists. */
const allScorerErrors = {
  index: 1,
  item_id: 'all-scorer-errors',
  status: 'completed',
  metric_values: [0, null],
  pass_scores: { accuracy: [0, 0, 0, 0], latency_score: [null, null, null, null] },
  pass_metric_meta: {
    accuracy: [SCORER_ERROR, SCORER_ERROR, SCORER_ERROR, SCORER_ERROR],
    latency_score: [SCORER_ERROR, SCORER_ERROR, SCORER_ERROR, SCORER_ERROR],
  },
  pass_attempts: [
    { status: 'completed' },
    { status: 'completed' },
    { status: 'completed' },
    { status: 'completed' },
  ],
} as unknown as Row;

/** A task error in one pass and a scorer error in another. */
const taskAndScorer = {
  index: 2,
  item_id: 'task-and-scorer',
  status: 'completed',
  metric_values: [0.5, 0.2],
  pass_scores: { accuracy: [1, 0, 0, 1], latency_score: [0.2, 0, null, 0.2] },
  pass_metric_meta: {
    accuracy: [{}, TASK_ERROR, SCORER_ERROR, {}],
    latency_score: [{}, TASK_ERROR, SCORER_ERROR, {}],
  },
  pass_attempts: [
    { status: 'completed' },
    { status: 'error' },
    { status: 'completed' },
    { status: 'completed' },
  ],
} as unknown as Row;

/** A clean item, the control. */
const clean = {
  index: 3,
  item_id: 'clean',
  status: 'completed',
  metric_values: [1, 0.2],
  pass_scores: { accuracy: [1, 1, 1, 1], latency_score: [0.2, 0.2, 0.2, 0.2] },
  pass_metric_meta: { accuracy: [{}, {}, {}, {}], latency_score: [{}, {}, {}, {}] },
  pass_attempts: [
    { status: 'completed' },
    { status: 'completed' },
    { status: 'completed' },
    { status: 'completed' },
  ],
} as unknown as Row;

const repeatRows = [oneScorerError, allScorerErrors, taskAndScorer, clean];

function ctxFor(rows: Row[], samples: number, view: RunView = emptyView()) {
  const payload: RunPayload = {
    run: { run_id: 'r', status: 'COMPLETED', metric_names: names, metric_specs: specs, samples },
    snapshot: { rows, metric_names: names, metric_specs: specs },
  };
  const model = buildRunModel(payload, null);
  return {
    model,
    thresholds: effectiveThresholds(model, view),
    selectedMetric: 'accuracy',
    repeatAggregate: samples > 1,
  };
}

describe('partial pass errors: the display helper', () => {
  it('finds some errored passes beside a scored one, and nothing else', () => {
    expect(partialMetricErrors(oneScorerError, 'accuracy', 'maximize')).toEqual({
      passes: 4,
      scorer: 1,
      task: 0,
    });
    expect(partialMetricErrors(allScorerErrors, 'accuracy', 'maximize')).toBeNull();
    expect(partialMetricErrors(clean, 'accuracy', 'maximize')).toBeNull();
    expect(partialMetricErrors(taskAndScorer, 'accuracy', 'maximize')).toEqual({
      passes: 4,
      scorer: 1,
      task: 1,
    });
    // lower is better: a task error still reads "Error" (the runs list's rule); a scorer error alone does not
    expect(partialMetricErrors(taskAndScorer, 'latency_score', 'minimize')).toBeNull();
    expect(partialMetricErrors(oneScorerError, 'latency_score', 'minimize')).toEqual({
      passes: 4,
      scorer: 1,
      task: 0,
    });
    // one selected pass is not an aggregate
    expect(partialMetricErrors(scopeRowToPass(oneScorerError, names, 3), 'accuracy', 'maximize')).toBeNull();
  });

  it('names the passes, the kind of error and the rule, in the runs list tones', () => {
    expect(partialMetricErrorMarker('accuracy', { passes: 12, scorer: 1, task: 0 }, 'maximize')).toEqual({
      tone: 'metric',
      label: '1 of 12 passes: accuracy scorer error (counted as 0%)',
    });
    expect(partialMetricErrorMarker('accuracy', { passes: 12, scorer: 1, task: 2 }, 'maximize')).toEqual({
      tone: 'metric',
      label: '1 of 12 passes: accuracy scorer error; 2 of 12 passes: task error (counted as 0%)',
    });
    expect(partialMetricErrorMarker('latency_score', { passes: 4, scorer: 1, task: 0 }, 'minimize')).toEqual({
      tone: 'task',
      label: '1 of 4 passes: latency_score scorer error (not counted in the mean, lower is better)',
    });
  });

  it('leaves the scores and the error counts as they were', () => {
    expect(getRowScore(oneScorerError, 0, 'accuracy', 'maximize')).toEqual({ score: 0.75, isError: true });
    const down = getRowScore(oneScorerError, 1, 'latency_score', 'minimize');
    expect(down.isError).toBe(true);
    expect(down.score).toBeCloseTo(0.2, 9);
    expect(rowMetricErrorCounts(oneScorerError, 'accuracy')).toEqual({ task: 0, scorer: 1 });
  });
});

describe('partial pass errors: the items table row', () => {
  const ctx = ctxFor(repeatRows, 4);

  it('1 of k passes errored: the value, the ⚠ marker and Pass/Fail', () => {
    const cell = metricCell(ctx, oneScorerError, 'accuracy');
    expect(cell.error).toBeNull();
    expect(cell.value).toBe(0.75);
    expect(cell.text).toBe('75%');
    expect(cell.marker).toEqual({
      tone: 'metric',
      label: '1 of 4 passes: accuracy scorer error (counted as 0%)',
    });
    const status = rowStatus(ctx, oneScorerError, 'accuracy');
    expect(status.kind).toBe('fail');
    // r27 (D7b): the errored pass is named by the ⚠ marker and the Items table's pass strip, not the status title
    expect(status.title).toBe('Fail on accuracy');
  });

  it('every pass errored: "Error"', () => {
    const cell = metricCell(ctx, allScorerErrors, 'accuracy');
    expect(cell.error).toBe('metric');
    expect(cell.marker).toBeNull();
    expect(rowStatus(ctx, allScorerErrors, 'accuracy').kind).toBe('error');
    expect(metricCell(ctx, allScorerErrors, 'latency_score').error).toBe('metric');
  });

  it('a task error in some passes: the value and the marker on a maximize metric, "Error" when lower is better', () => {
    const up = metricCell(ctx, taskAndScorer, 'accuracy');
    expect(up.error).toBeNull();
    expect(up.marker?.label).toBe(
      '1 of 4 passes: accuracy scorer error; 1 of 4 passes: task error (counted as 0%)',
    );
    const down = metricCell(ctx, taskAndScorer, 'latency_score');
    expect(down.error).toBe('metric');
    expect(down.marker).toBeNull();
  });

  it('lower is better with scorer errors only: the value (errors left out), the marker in the error tone, Fail', () => {
    const cell = metricCell(ctx, oneScorerError, 'latency_score');
    expect(cell.error).toBeNull();
    expect(cell.value).toBeCloseTo(0.2, 9);
    expect(cell.marker?.tone).toBe('task');
    expect(rowStatus(ctx, oneScorerError, 'latency_score').kind).toBe('fail');
  });

  it('one selected pass keeps "Error" for the pass that failed', () => {
    const third = scopeRowToPass(oneScorerError, names, 3);
    expect(metricCell(ctx, third, 'accuracy').error).toBe('metric');
    expect(metricCell(ctx, third, 'accuracy').marker).toBeNull();
    expect(rowStatus(ctx, third, 'accuracy').kind).toBe('error');
    expect(metricCell(ctx, scopeRowToPass(oneScorerError, names, 1), 'accuracy').error).toBeNull();
  });

  it('the Errors filter still lists every item with a failed pass', () => {
    const view = { ...emptyView(), show: 'errors' as const, metric: 'accuracy' };
    const c = ctxFor(repeatRows, 4, view);
    const ids = applyItemFilters(c, view, buildFieldDefs(c)).map((it) => it.row.item_id);
    expect(ids).toEqual(['one-scorer-error', 'all-scorer-errors', 'task-and-scorer']);
    const metricErrors = { ...view, show: 'metric_errors' as const };
    expect(applyItemFilters(c, metricErrors, buildFieldDefs(c)).map((it) => it.row.item_id)).toEqual([
      'one-scorer-error',
      'all-scorer-errors',
      'task-and-scorer',
    ]);
  });

  it('the Pass and Fail filters list the rows that read Pass or Fail, partial errors included', () => {
    for (const metric of names) {
      for (const show of ['passed', 'failed'] as const) {
        const view = { ...emptyView(), show, metric };
        const c = ctxFor(repeatRows, 4, view);
        const listed = applyItemFilters(c, view, buildFieldDefs(c)).map((it) => it.row.item_id);
        const kind = show === 'passed' ? 'pass' : 'fail';
        const shown = repeatRows
          .filter((row) => rowStatus(c, row, metric).kind === kind)
          .map((row) => row.item_id);
        expect(listed).toEqual(shown);
      }
    }
    // one errored pass of four, counted as 0: the item reads Fail and the Fail filter lists it
    const failed = { ...emptyView(), show: 'failed' as const, metric: 'accuracy' };
    const c = ctxFor(repeatRows, 4, failed);
    expect(applyItemFilters(c, failed, buildFieldDefs(c)).map((it) => it.row.item_id)).toContain(
      'one-scorer-error',
    );
    // every pass errored: the item reads "Error" and stays out of Pass and Fail
    expect(applyItemFilters(c, failed, buildFieldDefs(c)).map((it) => it.row.item_id)).not.toContain(
      'all-scorer-errors',
    );
  });
});

describe('partial pass errors: a single-pass run', () => {
  it('one scorer error reads "Error"', () => {
    const single = {
      index: 0,
      item_id: 'single',
      status: 'completed',
      metric_values: [null, 0.2],
      metric_meta: { accuracy: SCORER_ERROR },
    } as unknown as Row;
    const ctx = ctxFor([single], 1);
    const cell = metricCell(ctx, single, 'accuracy');
    expect(cell.error).toBe('metric');
    expect(cell.marker).toBeNull();
    expect(rowStatus(ctx, single, 'accuracy').kind).toBe('error');
  });
});
