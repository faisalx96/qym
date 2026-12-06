/**
 * 17 Nov R5 on Compare: Compare slices a repeat run into one column per pass, so an item never shows an aggregate of
 * several passes there. The pass that failed to score reads "Error"; the passes that scored read their value. The
 * run page's partial-error rule (value with the ⚠ marker) never applies to a pass column.
 */
import { describe, expect, it } from 'vitest';
import { makePayload } from './fixtures';
import { buildCompareModel } from '../model';
import { metricCellFor, pillState } from '../rowCells';
import { metricCtx } from '../scoring';

describe('a repeat run with one errored pass on Compare', () => {
  it('reads "Error" in the column of that pass only', () => {
    const payload = makePayload([
      { id: 'a', samples: 4, scores: { q1: { correct: [1, 1, 1, 1], quality: [1, 0, 1, 1] } } },
    ]);
    payload.runs[0]!.snapshot.rows[0]!.pass_metric_meta!.quality![1] = {
      status: 'error',
      error: 'timed out',
    };
    const model = buildCompareModel(payload, ['a']);
    expect(model.runs).toHaveLength(4);
    const ctx = metricCtx(model, 'quality', {});
    const cells = model.runs.map((run) => metricCellFor(model, run, run.byItem.get('q1')!, 'quality'));
    expect(cells.map((c) => c.error)).toEqual([null, 'metric', null, null]);
    expect(cells.map((c) => c.text)).toEqual(['100.0%', '0.0%', '100.0%', '100.0%']);
    expect(model.runs.map((run) => pillState(run, run.byItem.get('q1')!, ctx).state)).toEqual([
      'pass',
      'fail',
      'pass',
      'pass',
    ]);
  });
});
