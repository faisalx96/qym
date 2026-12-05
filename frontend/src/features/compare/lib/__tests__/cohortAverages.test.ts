/**
 * r26 (owner D6-A): the cohort side rows of Per-run averages. Side B against side A is the Sweep's Avg@k (same
 * function, same numbers); each run compares with the side A average; a compare that is not a cohort keeps the flat
 * table. r27: the count buttons of the side rows filter the items (S8); the baseline's side is side A (S9).
 */
import { describe, expect, it } from 'vitest';
import type { MetricColumn } from '../baseline';
import { metricColumns, resolveBaseline } from '../baseline';
import { computeGroupedComparison, type CohortGroups } from '../cohort';
import { applyFilters, emptyView } from '../filters';
import { baselineSideFirst } from '../order';
import { buildCohortRows, cohortSides, sideColumn, sideKey } from '../cohortAverages';
import { buildCompareModel } from '../model';
import { computeSweepNoise } from '../noise';
import { metricCtx } from '../scoring';
import { makePayload, type FixtureRun } from './fixtures';

const items = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'];
const run = (id: string, base: number, step: number): FixtureRun => ({
  id,
  scores: Object.fromEntries(
    items.map((q, i) => [
      q,
      { correct: (i + id.length) % 2, quality: Math.min(1, base + ((i * step) % 0.3)) },
    ]),
  ),
});
const fixture: FixtureRun[] = [
  run('a1', 0.3, 0.07),
  run('a2', 0.35, 0.11),
  run('b1', 0.7, 0.05),
  run('b2', 0.65, 0.13),
];
const refs = fixture.map((r) => r.id);
const model = buildCompareModel(makePayload(fixture), refs);
const columns: MetricColumn[] = model.runs.map((r, i) => ({
  key: r.ref,
  base: r.base,
  runIdxs: [i],
  pass: null,
  label: r.ref,
  title: r.ref,
}));
const cohorts = { left: ['a1', 'a2'], right: ['b1', 'b2'], leftLabel: 'model-a', rightLabel: 'model-b' };
const ids = new Set(model.itemIds);

describe('cohort side rows of the averages (r26, D6-A)', () => {
  it('groups the columns by side, side A first, the letter tile on the first run of each side', () => {
    const sides = cohortSides(model, columns, cohorts)!;
    expect(sides.map((s) => s.letter)).toEqual(['A', 'B']);
    expect(sides.map((s) => s.columns.map((c) => c.key))).toEqual([
      ['a1', 'a2'],
      ['b1', 'b2'],
    ]);
    expect(sides.map((s) => s.index)).toEqual([0, 2]);
    expect(sideColumn(sides[1]).runIdxs).toEqual([2, 3]);
  });

  it('keeps the flat table when the compare is no cohort, a run is on no side, or each side has one run', () => {
    expect(cohortSides(model, columns, null)).toBeNull();
    expect(cohortSides(model, columns, { ...cohorts, right: ['b1'] })).toBeNull();
    const two = columns.filter((c) => c.key === 'a1' || c.key === 'b1');
    expect(cohortSides(model, two, cohorts)).toBeNull();
  });

  it('gives side B the Sweep change and band (computeSweepNoise Avg@k), the same numbers', () => {
    const sides = cohortSides(model, columns, cohorts)!;
    const [a, b] = buildCohortRows(model, sides, ids, {});
    expect(a!.column.key).toBe(sideKey('A'));
    expect(a!.children.map((r) => r.column.key)).toEqual(['a1', 'a2']);
    expect(b!.children.map((r) => r.column.key)).toEqual(['b1', 'b2']);
    const ctx = metricCtx(model, 'quality', {});
    const groups: CohortGroups = { ...cohorts, explicit: true, k: 2 };
    const grouped = computeGroupedComparison(model, groups, ctx);
    const sweep = computeSweepNoise(grouped.items, grouped.reportK, ctx.direction).avgAtK!;
    const delta = b!.metrics.quality!.delta!;
    expect(delta.mean).toBeCloseTo(sweep.delta, 10);
    expect(delta.halfWidth).toBeCloseTo(sweep.halfWidth, 10);
    expect(delta.verdict).toBe(sweep.verdict);
    expect(delta.verdict).toBe('improved');
  });

  it('compares every run with the side A average, not with a baseline run', () => {
    const sides = cohortSides(model, columns, cohorts)!;
    const [a, b] = buildCohortRows(model, sides, ids, {});
    const sideA = a!.metrics.quality!.mean!;
    for (const r of [...a!.children, ...b!.children]) {
      const cell = r.metrics.quality!;
      expect(cell.delta!.mean).toBeCloseTo(cell.mean! - sideA, 10);
    }
  });
});

describe('cohort counts and the baseline side (r27, S8 / S9)', () => {
  it('filters the items with a side count: the side B count is the number of items it shows', () => {
    const sides = cohortSides(model, columns, cohorts)!;
    const [, b] = buildCohortRows(model, sides, ids, {});
    const counts = b!.metrics.quality!.delta!.counts;
    const groups: CohortGroups = { ...cohorts, explicit: true, k: 2 };
    for (const kind of ['improved', 'regressed'] as const) {
      const view = {
        ...emptyView(),
        filters: {
          ...emptyView().filters,
          baseline: { metric: 'quality', columnKey: 'side:B', baselineKey: 'side:A', kind },
        },
      };
      const out = applyFilters({ model, view, metric: 'quality', thresholds: {}, groups });
      expect(out.items).toHaveLength(counts[kind]);
    }
    expect(counts.improved).toBeGreaterThan(0);
  });

  it('a run count compares the run with the side A average', () => {
    const sides = cohortSides(model, columns, cohorts)!;
    const [, b] = buildCohortRows(model, sides, ids, {});
    const counts = b!.children[0]!.metrics.quality!.delta!.counts;
    const view = {
      ...emptyView(),
      filters: {
        ...emptyView().filters,
        baseline: { metric: 'quality', columnKey: 'b1', baselineKey: 'side:A', kind: 'improved' as const },
      },
    };
    const groups: CohortGroups = { ...cohorts, explicit: true, k: 2 };
    const out = applyFilters({ model, view, metric: 'quality', thresholds: {}, groups });
    expect(out.items).toHaveLength(counts.improved);
  });

  it('puts the side of the baseline on side A, with its label, and keeps the groups when it already is', () => {
    const cols = metricColumns(model, 'each');
    const onB = baselineSideFirst(model, resolveBaseline(cols, 'b2', model), cohorts);
    expect(onB).toMatchObject({
      left: ['b1', 'b2'],
      right: ['a1', 'a2'],
      leftLabel: 'model-b',
      rightLabel: 'model-a',
      swapped: true,
    });
    expect(baselineSideFirst(model, resolveBaseline(cols, 'a2', model), cohorts)).toBe(cohorts);
  });
});
