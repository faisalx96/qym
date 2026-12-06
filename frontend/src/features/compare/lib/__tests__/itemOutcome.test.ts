/**
 * D11 B (round 26): the compare Items toolbar's outcome filter. Changed = at least two runs have a state (pass, fail
 * or error) and the states differ; Fail = some run fails the item. Both go through applyFilters (`filter=`).
 */
import { describe, expect, it } from 'vitest';
import { buildCompareModel } from '../model';
import { applyFilters, emptyFilters, emptyView, readView, writeView, type CompareView } from '../filters';
import { runOutcomeState, toolbarOutcomes } from '../itemOutcome';
import type { MetricCtx } from '../scoring';
import { makePayload } from './fixtures';

const ctx: MetricCtx = { metric: 'quality', direction: 'maximize', threshold: 0.7, isBoolean: false };
const pass = { score: 0.9, isError: false };
const fail = { score: 0.2, isError: false };
const error = { score: null, isError: true };

describe('runOutcomeState', () => {
  it('reads pass, fail and error, and no state without a row, a score or a direction', () => {
    expect(runOutcomeState(pass, ctx)).toBe('pass');
    expect(runOutcomeState(fail, ctx)).toBe('fail');
    expect(runOutcomeState(error, ctx)).toBe('error');
    expect(runOutcomeState({ score: 0, isError: true }, ctx)).toBe('error');
    expect(runOutcomeState(null, ctx)).toBeUndefined();
    expect(runOutcomeState({ score: null, isError: false }, ctx)).toBeUndefined();
    expect(runOutcomeState(pass, { ...ctx, direction: null })).toBeUndefined();
  });
});

describe('toolbarOutcomes', () => {
  it('Changed needs two runs with a state that differ; Fail needs one failing run', () => {
    expect(toolbarOutcomes([pass, pass], ctx)).toEqual([]);
    expect(toolbarOutcomes([fail, fail], ctx)).toEqual(['failed']);
    expect(toolbarOutcomes([pass, fail], ctx)).toEqual(['changed', 'failed']);
    expect(toolbarOutcomes([pass, error], ctx)).toEqual(['changed']);
    expect(toolbarOutcomes([fail, error], ctx)).toEqual(['changed', 'failed']);
    expect(toolbarOutcomes([error, error], ctx)).toEqual([]);
    // one run with a state: nothing to compare it with
    expect(toolbarOutcomes([pass, null], ctx)).toEqual([]);
    expect(toolbarOutcomes([fail, null], ctx)).toEqual(['failed']);
    // a metric with no direction has no pass or fail
    expect(toolbarOutcomes([pass, fail], { ...ctx, direction: null })).toEqual([]);
  });
});

describe('applyFilters with the toolbar outcome', () => {
  const payload = makePayload([
    {
      id: 'A',
      scores: {
        s1: { correct: 1, quality: 0.9 },
        s2: { correct: 0, quality: 0.2 },
        s3: { correct: 1, quality: 0.9 },
        s4: { correct: 1, quality: 0.9 },
        s5: { correct: 1, quality: 0.9 },
      },
    },
    {
      id: 'B',
      scores: {
        s1: { correct: 1, quality: 0.8 },
        s2: { correct: 0, quality: 0.1 },
        s3: { correct: 0, quality: 0.3 },
        s4: { correct: 1, quality: 'error' },
      },
    },
  ]);
  const model = buildCompareModel(payload, ['A', 'B']);
  const run = (patch: Partial<CompareView> = {}) =>
    applyFilters({
      model,
      view: { ...emptyView(), ...patch, filters: emptyFilters() },
      metric: 'quality',
      thresholds: {},
      groups: null,
    }).items.map((i) => i.itemId);

  it('All, Changed, Fail and Errors filter the one item list', () => {
    expect(run()).toEqual(['s1', 's2', 's3', 's4', 's5']);
    // s3 pass → fail, s4 pass → error; s5 has no row in B
    expect(run({ show: 'changed' })).toEqual(['s3', 's4']);
    // s2 fails in both runs, s3 in B
    expect(run({ show: 'failed' })).toEqual(['s2', 's3']);
    expect(run({ show: 'errors' })).toEqual(['s4']);
  });

  it('keeps the value in the `filter` URL param, as the other show values', () => {
    const ctxDecode = { metrics: ['correct', 'quality'], metadataKeys: [], runCount: 2, rows: [] };
    expect(readView(new URLSearchParams('filter=changed'), ctxDecode).show).toBe('changed');
    expect(writeView({ ...emptyView(), show: 'failed' }, 'quality')).toMatchObject({ filter: 'failed' });
    expect(writeView(emptyView(), 'quality')).toMatchObject({ filter: null });
  });
});
