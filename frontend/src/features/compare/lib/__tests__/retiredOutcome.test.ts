/**
 * S12 (round 27): the "Partially correct" quick filter is gone. An old link or saved view that still carries it opens
 * with that one filter dropped, silently; the rest of the link is kept.
 */
import { describe, expect, it } from 'vitest';
import { activeChips } from '../activeChips';
import { buildCompareModel } from '../model';
import {
  applyFilters,
  buildItemContext,
  decodeFiltersParam,
  emptyView,
  readView,
  writeView,
} from '../filters';
import { metricCtx } from '../scoring';
import { makePayload } from './fixtures';

const ctx = { metrics: ['correct', 'quality'], metadataKeys: [], runCount: 2, rows: [] };

describe('retired outcome: partially_correct', () => {
  it('?filter=partially_correct opens with no outcome filter and is not written back', () => {
    const v = readView(new URLSearchParams('filter=partially_correct&q=policy&sort=score_desc'), ctx);
    expect(v.show).toBe('all');
    expect(v.q).toBe('policy');
    expect(v.sort).toBe('score_desc');
    expect(writeView(v, 'quality')).toMatchObject({ filter: null, q: 'policy', sort: 'score_desc' });
  });

  it('an Outcome rule drops the retired value; a rule with no value left is dropped', () => {
    const raw = JSON.stringify({
      rules: {
        op: 'and',
        children: [
          { field: 'outcome', oper: 'in', value: ['partially_correct', 'all_wrong'] },
          { field: 'outcome', oper: 'in', value: ['partially_correct'] },
          { op: 'or', children: [{ field: 'outcome', oper: 'eq', value: 'partially_correct' }] },
        ],
      },
    });
    const f = decodeFiltersParam(raw, ctx);
    expect(f.rules).toEqual({
      op: 'and',
      children: [
        { field: 'outcome', oper: 'in', value: ['all_wrong'] },
        { op: 'or', children: [] },
      ],
    });
  });

  it('no item carries the outcome any more, and the old link shows no chip', () => {
    const payload = makePayload([
      { id: 'A', model: 'm', scores: { s1: { correct: 1, quality: 0.9 }, s2: { correct: 0, quality: 0.1 } } },
      { id: 'B', model: 'm', scores: { s1: { correct: 0, quality: 0.1 }, s2: { correct: 0, quality: 0.1 } } },
    ]);
    const model = buildCompareModel(payload, ['A', 'B']);
    const res = applyFilters({ model, view: emptyView(), metric: 'quality', thresholds: {}, groups: null });
    expect(res.items.length).toBe(2);
    const mctx = metricCtx(model, 'correct');
    // s1: one run of two is correct (the old "partially correct" case)
    for (const id of ['s1', 's2'])
      expect(buildItemContext(model, id, mctx, null).outcomes).not.toContain('partially_correct');
    expect(buildItemContext(model, 's1', mctx, null).outcomes).toContain('unique_solve');
    const view = readView(new URLSearchParams('filter=partially_correct'), ctx);
    expect(activeChips(view, model, (k) => k)).toEqual([]);
  });
});
