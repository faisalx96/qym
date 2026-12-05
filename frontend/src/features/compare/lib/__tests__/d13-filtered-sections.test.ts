/**
 * D13-A (round 26): every compare section that computes from items follows the Items filter. A section with its own
 * filter control reads the items every OTHER filter keeps (the run page's latency rule), so the control stays usable;
 * the description ends "Only the N filtered items." (one helper on the run page, the compare view and the sweep); the
 * nav counts Errors and Root cause follow the filter as Items does.
 */
import { describe, expect, it } from 'vitest';
import { filteredItemsNote, filteredTracesNote, withFilterNote } from '@/features/run-detail/lib/filterNote';
import type { MetricColumn } from '../baseline';
import { applyFilters, emptyFilters, emptyView, type CompareView } from '../filters';
import { buildCompareModel } from '../model';
import { compareNavErrorCount, compareRootCauseCount } from '../navCounts';
import { buildTraceRows, itemsTraceStats, traceFollowsFilter } from '../panelData';
import { metricCtx } from '../scoring';
import { scopedOrAll, sectionScope } from '../sectionScope';
import { computeComparisonStats } from '../stats';
import { makePayload } from './fixtures';

function fixture() {
  const payload = makePayload([
    {
      id: 'A',
      scores: {
        i1: { correct: 1, quality: 0.9 },
        i2: { correct: 0, quality: 0.3 },
        i3: { correct: 1, quality: 0.8 },
        i4: { correct: 0, quality: 0.1 },
        i5: { correct: 1, quality: 0.9 },
        i6: { correct: 0, quality: 0.2 },
      },
      metaByItem: {
        i1: { difficulty: 'easy' },
        i2: { difficulty: 'hard' },
        i3: { difficulty: 'easy' },
        i4: { difficulty: 'hard' },
        i5: { difficulty: 'easy' },
        i6: { difficulty: 'hard' },
      },
      taskErrors: ['i4'],
    },
    {
      id: 'B',
      scores: {
        i1: { correct: 1, quality: 0.9 },
        i2: { correct: 1, quality: 0.9 },
        i3: { correct: 0, quality: 0.2 },
        i4: { correct: 0, quality: 0.1 },
        i5: { correct: 1, quality: 0.8 },
        i6: { correct: 0, quality: 'error' },
      },
      // i1 has a root-cause analysis in run B
      metaByItem: { i1: { root_cause: 'wrong-join' } },
    },
  ]);
  // trace stats per item (the server's row buckets) and per run
  const traces: Record<string, Record<string, unknown>> = {
    i1: { tokens: 100, llm_calls: 1, tool_calls: 1, tool_errors: 0, avg_llm_ms: 100, avg_tool_ms: 10 },
    i2: { tokens: 300, llm_calls: 3, tool_calls: 2, tool_errors: 1, avg_llm_ms: 500, avg_tool_ms: 30 },
    i4: { tokens: 500, llm_calls: 1, tool_calls: 0, tool_errors: 0, avg_llm_ms: 900 },
  };
  for (const run of payload.runs) {
    run.run.trace_stats = { has_spans: true, avg_tokens: 1234, avg_llm_calls: 9 };
    for (const row of run.snapshot.rows) {
      const t = traces[String(row.item_id)];
      if (t)
        row.trace_stats = {
          ...t,
          outer_scope_parent_spans: [{ name: 'end_to_end', avg_ms: Number(t.tokens) * 10, count: 1 }],
        } as typeof row.trace_stats;
    }
  }
  return buildCompareModel(payload, ['A', 'B']);
}

const model = fixture();
const input = (patch: Partial<CompareView>, filters = emptyFilters()) => ({
  model,
  view: { ...emptyView(), ...patch, filters },
  metric: 'quality',
  thresholds: {},
  groups: null,
});
const kept = (i: ReturnType<typeof input>) => applyFilters(i).items.map((x) => x.itemId);

describe('sectionScope: each section reads the filtered items, all but its own filter', () => {
  it('reads the Items list when no section filter is on', () => {
    const f = emptyFilters();
    f.categories = { difficulty: ['hard'] };
    const i = input({}, f);
    const ids = kept(i);
    expect(ids).toEqual(['i2', 'i4', 'i6']);
    expect(sectionScope(i, ids)).toEqual({ averages: ids, overview: ids });
  });

  it('Averages leaves out its own count filter; the Overview keeps it', () => {
    const f = emptyFilters();
    f.categories = { difficulty: ['hard'] };
    f.baseline = { metric: 'quality', columnKey: 'B', baselineKey: 'A', kind: 'improved' };
    const i = input({}, f);
    const ids = kept(i);
    expect(ids).toEqual(['i2', 'i4']); // hard and improved in B (i4 failed in A)
    const s = sectionScope(i, ids);
    expect(s.averages).toEqual(['i2', 'i4', 'i6']);
    expect(s.overview).toEqual(['i2', 'i4']);
  });

  it('the Overview leaves out its own Winner and pass-count filters; Averages keeps them', () => {
    const f = emptyFilters();
    f.passRate = ['eq', 2];
    const i = input({ winner: 'tie' }, f);
    const ids = kept(i);
    const s = sectionScope(i, ids);
    expect(s.overview).toEqual(model.itemIds);
    expect(s.averages).toEqual(ids);
    expect(ids.length).toBeLessThan(model.itemIds.length);
  });

  it('scopedOrAll keeps the whole list (same order) when nothing is left out', () => {
    expect(scopedOrAll(['i2', 'i1', 'i3', 'i4', 'i5', 'i6'], model.itemIds)).toBe(model.itemIds);
    expect(scopedOrAll(['i2'], model.itemIds)).toEqual(['i2']);
  });
});

describe('the Overview stats follow the filter', () => {
  it('computes wins, pass counts and errors over the filtered items only', () => {
    const ctx = metricCtx(model, 'quality', {});
    const all = computeComparisonStats(model, ctx, model.itemIds);
    const hard = computeComparisonStats(model, ctx, ['i2', 'i4', 'i6']);
    expect(all.correctDistribution.reduce((a, b) => a + b, 0)).toBe(6);
    expect(hard.correctDistribution.reduce((a, b) => a + b, 0)).toBe(3);
    expect(hard.failedCount).toBeLessThanOrEqual(all.failedCount);
    expect(hard.overallAvgScore).not.toBe(all.overallAvgScore);
  });
});

const col = (i: number, key: string): MetricColumn => ({
  key,
  base: key,
  runIdxs: [i],
  pass: null,
  label: key,
  title: key,
});

describe('Trace statistics follow the filter', () => {
  it('keeps the run-level figures with no filter', () => {
    const rows = buildTraceRows(model, [col(0, 'A')]);
    expect(rows.find((r) => r.id === 'tokens')?.values).toEqual([1234]);
  });

  it('recomputes each run from the filtered items with the server rules', () => {
    expect(traceFollowsFilter(model, [col(0, 'A')])).toBe(true);
    const t = itemsTraceStats(model, 0, ['i1', 'i2', 'i3'])!; // i3 has no trace: left out
    expect(t.avg_tokens).toBe(200);
    expect(t.avg_llm_calls).toBe(2);
    expect(t.tool_success_rate).toBeCloseTo(1 - 1 / 3);
    expect(t.avg_llm_ms).toBe((100 * 1 + 500 * 3) / 4); // weighted by LLM calls
    expect(t.avg_tool_ms).toBe((10 * 1 + 30 * 2) / 3); // weighted by tool calls
    expect(t.outer_scope_parent_spans).toEqual([{ name: 'end_to_end', avg_ms: 2000, count: 2 }]);
    const rows = buildTraceRows(model, [col(0, 'A')], ['i1', 'i2']);
    expect(rows.find((r) => r.id === 'tokens')?.values).toEqual([200]);
    expect(rows.find((r) => r.id === 'agent:end_to_end')?.values).toEqual([2000]);
  });

  it('a pass column reads its items over every pass (the passes share their trace figures)', () => {
    const payload = makePayload([
      {
        id: 'R',
        samples: 2,
        scores: { i1: { correct: 1, quality: 0.9 }, i2: { correct: 0, quality: 0.3 } },
      },
    ]);
    const r = payload.runs[0]!;
    r.run.trace_stats = { has_spans: true, avg_tokens: 200 };
    r.snapshot.rows.forEach((row, k) => {
      row.trace_stats = { tokens: 100 * (k + 1), llm_calls: 1 } as typeof row.trace_stats;
      // the compact view sends each pass attempt with empty trace stats
      for (const a of row.pass_attempts ?? []) (a as { trace_stats?: object }).trace_stats = {};
    });
    const passes = buildCompareModel(payload, ['R::pass1', 'R::pass2']);
    expect(passes.runs).toHaveLength(2);
    expect(traceFollowsFilter(passes, [col(0, 'p1')])).toBe(true);
    expect(itemsTraceStats(passes, 1, ['i2'])?.avg_tokens).toBe(200);
  });

  it('shows a dash when none of the filtered items was traced', () => {
    expect(itemsTraceStats(model, 0, ['i3', 'i5'])).toBeNull();
    expect(buildTraceRows(model, [col(0, 'A')], ['i3', 'i5'])).toEqual([]);
  });
});

describe('nav counts follow the filter (as Items does)', () => {
  it('counts errors and root causes over the filtered items', () => {
    expect(compareNavErrorCount(model, false).items).toBe(2); // i4 (task error), i6 (metric error in B)
    expect(compareNavErrorCount(model, false, ['i1', 'i2', 'i3']).items).toBe(0);
    expect(compareNavErrorCount(model, false, ['i4', 'i5']).items).toBe(1);
    expect(compareRootCauseCount(model)).toBe(1);
    expect(compareRootCauseCount(model, ['i2', 'i3'])).toBe(0);
  });
});

describe('the filter note (one wording on every page)', () => {
  it('says how many filtered items a section reads', () => {
    expect(filteredItemsNote(4, 12)).toBe('Only the 4 filtered items.');
    expect(filteredItemsNote(1, 12)).toBe('Only the 1 filtered item.');
    expect(filteredItemsNote(1200)).toBe('Only the 1,200 filtered items.');
    expect(filteredItemsNote(12, 12)).toBe('');
    expect(filteredItemsNote(null, 12)).toBe('');
    expect(filteredTracesNote(4)).toBe('Only the traces of the 4 filtered items.');
  });

  it('ends a description, or leaves it as it is', () => {
    expect(withFilterNote('Why items failed.', 'Only the 4 filtered items.')).toBe(
      'Why items failed. Only the 4 filtered items.',
    );
    expect(withFilterNote('Why items failed.', '')).toBe('Why items failed.');
  });
});
