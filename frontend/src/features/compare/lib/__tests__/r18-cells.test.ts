/**
 * Round 18 (owner note 8): the compare items table reads each cell as the run page's items table does. A pass column
 * is its pass; a repeat run's "Run average" column averages the item's passes, with the ⚠ marker when some passes
 * errored and "Error" when none has a value. The verdict colours follow the run page (pass threshold only).
 */
import { describe, expect, it } from 'vitest';
import { makePayload } from './fixtures';
import { buildCompareModel } from '../model';
import { cellVerdict, columnCellFor, hasPassThreshold, metricCellFor } from '../rowCells';
import { metricCtx } from '../scoring';

function repeatModel(quality: number[] | Array<number | 'error'>, errored: number[] = []) {
  const payload = makePayload([
    {
      id: 'a',
      samples: quality.length,
      scores: { q1: { correct: quality.map(() => 1), quality: quality as number[] } },
    },
  ]);
  for (const i of errored)
    payload.runs[0]!.snapshot.rows[0]!.pass_metric_meta!.quality![i] = {
      status: 'error',
      error: 'timed out',
    };
  return buildCompareModel(payload, ['a']);
}

const rowsOf = (model: ReturnType<typeof repeatModel>) =>
  model.runs.map((run) => run.byItem.get('q1') ?? null);

describe('the cell of a compare column (r18)', () => {
  it('is the pass itself for a one-pass column', () => {
    const model = repeatModel([1, 0.5, 1, 1]);
    const cell = columnCellFor(model, [1], rowsOf(model), 'quality')!;
    expect(cell.value).toBe(0.5);
    expect(cell.text).toBe('50.0%');
    expect(cell.marker).toBeNull();
  });

  it('averages the passes of a run-average column', () => {
    const model = repeatModel([1, 0.5, 1, 0.5]);
    const cell = columnCellFor(model, [0, 1, 2, 3], rowsOf(model), 'quality')!;
    expect(cell.value).toBeCloseTo(0.75);
    expect(cell.text).toBe('75.0%');
    expect(cell.error).toBeNull();
    expect(cell.marker).toBeNull();
  });

  it('shows the mean with the ⚠ marker when some passes errored', () => {
    const model = repeatModel([1, 0, 1, 1], [1]);
    const cell = columnCellFor(model, [0, 1, 2, 3], rowsOf(model), 'quality')!;
    expect(cell.error).toBeNull();
    expect(cell.value).toBeCloseTo(0.75);
    expect(cell.marker?.tone).toBe('metric');
    expect(cell.marker?.label).toMatch(/^1 of 4 passes: quality scorer error/);
  });

  it('reads "Error" when no pass has a value', () => {
    const model = repeatModel([0, 0], [0, 1]);
    const cell = columnCellFor(model, [0, 1], rowsOf(model), 'quality')!;
    expect(cell.error).toBe('metric');
    expect(cell.value).toBeNull();
  });

  it('is null when the column has no row for the item', () => {
    const model = repeatModel([1, 1]);
    expect(columnCellFor(model, [0, 1], [null, null], 'quality')).toBeNull();
  });
});

describe('the verdict of a cell (r18)', () => {
  it('judges a metric with a pass threshold, and only it', () => {
    const model = repeatModel([1, 0.5]);
    const ctx = metricCtx(model, 'quality', {});
    const [hi, lo] = model.runs.map((run) => metricCellFor(model, run, run.byItem.get('q1')!, 'quality'));
    expect(hasPassThreshold(model, 'quality')).toBe(true);
    expect(cellVerdict(model, ctx, hi!)).toBe('pass');
    expect(cellVerdict(model, ctx, lo!)).toBe('fail');
    // the boolean metric reads in its band colour on the run page: no verdict
    expect(hasPassThreshold(model, 'correct')).toBe(false);
    const bool = metricCellFor(model, model.runs[0]!, model.runs[0]!.byItem.get('q1')!, 'correct');
    expect(cellVerdict(model, metricCtx(model, 'correct', {}), bool)).toBeNull();
  });

  it('gives no verdict to an error', () => {
    const model = repeatModel([1, 0], [1]);
    const ctx = metricCtx(model, 'quality', {});
    const cell = metricCellFor(model, model.runs[1]!, model.runs[1]!.byItem.get('q1')!, 'quality');
    expect(cell.error).toBe('metric');
    expect(cellVerdict(model, ctx, cell)).toBeNull();
  });
});
