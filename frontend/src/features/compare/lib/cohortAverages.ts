/**
 * Per-run averages of a cohort compare (r26, owner D6-A): two side rows open the table (side A, side B) with the side
 * averages; the runs of each side are child rows under their side. Side B carries its change against side A with the
 * Sweep's noise band (`computeSweepNoise`, Avg@k: the same function and numbers as the Sweep tab). A run row compares
 * with the average of side A, so the table has one comparison target. r27 (owner S6): every band is the one paired
 * method (lib/noise `pairedChange`); (owner S8): side B and the runs carry the improved / regressed counts, which
 * filter the items against side A (lib/filters resolves `side:A` / `side:B`); (owner S9): side A is the baseline's
 * side (the controller swaps the groups). A compare that is not a cohort, or whose sides hold one column each, keeps
 * the flat table (null).
 */
import type { BaselineStats, MetricColumn } from './baseline';
import { computeGroupedComparison, type CohortGroups } from './cohort';
import type { CompareModel } from './model';
import { computeSweepNoise, type NoiseStat } from './noise';
import { buildColumnRows, type ColumnRow } from './panelData';
import { metricCtx } from './scoring';

export type SideLetter = 'A' | 'B';

export interface SideInfo {
  letter: SideLetter;
  label: string;
  /**
   * The model index of the side's first run in display order: the colour of its letter tile (r26, D9: colours follow
   * the display order; the Sweep pane, the hero's side chips and the drawer's output bands use the same run).
   */
  index: number;
  /** The compared columns (runs or passes) of the side, in display order. */
  columns: MetricColumn[];
}

export interface CohortAveragesRow extends ColumnRow {
  /** Set on a side row; null on a run row. */
  side: SideInfo | null;
  /** The run rows of a side row. */
  children: CohortAveragesRow[];
}

/** The key of a side row (never a run ref: refs are run ids or `<id>::pass<N>`). */
export const sideKey = (letter: SideLetter) => `side:${letter}`;

/**
 * The columns of each side in display order, or null when the compare is not a cohort, a column belongs to no side,
 * or both sides hold one column (two runs need no side rows).
 */
export function cohortSides(
  model: CompareModel,
  columns: MetricColumn[],
  cohorts: Pick<CohortGroups, 'left' | 'right' | 'leftLabel' | 'rightLabel'> | null,
): [SideInfo, SideInfo] | null {
  if (!cohorts) return null;
  const on = (refs: string[], col: MetricColumn) =>
    col.runIdxs.some((i) => {
      const run = model.runs[i];
      return !!run && (refs.includes(run.ref) || refs.includes(run.base));
    });
  const a = columns.filter((col) => on(cohorts.left, col));
  const b = columns.filter((col) => !on(cohorts.left, col) && on(cohorts.right, col));
  if (!a.length || !b.length || a.length + b.length !== columns.length) return null;
  if (a.length < 2 && b.length < 2) return null;
  // the columns come in display order (useCompare().columns): the side's first run is its first column's first run
  const first = (cols: MetricColumn[]) => cols[0]!.runIdxs[0] ?? 0;
  return [
    { letter: 'A', label: cohorts.leftLabel, index: first(a), columns: a },
    { letter: 'B', label: cohorts.rightLabel, index: first(b), columns: b },
  ];
}

/** A column that pools every run of a side: its item score is the mean over the side's runs. */
export function sideColumn(side: SideInfo): MetricColumn {
  return {
    key: sideKey(side.letter),
    base: sideKey(side.letter),
    runIdxs: side.columns.flatMap((c) => c.runIdxs),
    pass: null,
    label: side.label,
    title: side.label,
  };
}

/** A Sweep noise stat in the shape of a paired change, with the item counts of the side's own paired change (S8). */
export function noiseAsStats(stat: NoiseStat | null, own: BaselineStats | null): BaselineStats {
  const mean = own?.mean ?? null;
  return {
    paired: stat?.items ?? 0,
    counts: own?.counts ?? { improved: 0, regressed: 0, same: 0 },
    span: own?.span ?? null,
    mean: stat ? stat.delta : mean,
    halfWidth: stat ? stat.halfWidth : null,
    pValue: stat ? stat.pValue : null,
    verdict: stat ? stat.verdict : null,
  };
}

/**
 * The change of side B against side A on one metric over the given items: the Sweep's Avg@k with its noise band
 * (`computeSweepNoise`, paired item by item). Null when no item has a score on every run of both sides.
 */
export function sideNoise(
  model: CompareModel,
  sides: [SideInfo, SideInfo],
  metric: string,
  itemIds: ReadonlySet<string>,
  thresholds: Record<string, number>,
): NoiseStat | null {
  const refsOf = (side: SideInfo) => side.columns.flatMap((c) => c.runIdxs.map((i) => model.runs[i]!.ref));
  const left = refsOf(sides[0]);
  const right = refsOf(sides[1]);
  const ctx = metricCtx(model, metric, thresholds);
  const groups: CohortGroups = {
    left,
    right,
    leftLabel: sides[0].label,
    rightLabel: sides[1].label,
    explicit: true,
    k: Math.min(left.length, right.length),
  };
  const grouped = computeGroupedComparison(model, groups, ctx);
  const items = grouped.items.filter((i) => itemIds.has(i.itemId));
  if (!items.length) return null;
  // the scale rule is the Averages cell's (`bandOverScale` with the item spread of a numeric metric)
  return computeSweepNoise(items, grouped.reportK, ctx.direction, null).avgAtK;
}

/** The side rows (side A, side B) with their run rows as children; every change compares with side A. */
export function buildCohortRows(
  model: CompareModel,
  sides: [SideInfo, SideInfo],
  itemIds: ReadonlySet<string>,
  thresholds: Record<string, number>,
): CohortAveragesRow[] {
  const [a, b] = sides.map(sideColumn) as [MetricColumn, MetricColumn];
  const runs = sides.flatMap((s) => s.columns);
  const rows = buildColumnRows(model, [a, b, ...runs], a, itemIds, thresholds);
  const byKey = new Map(rows.map((r) => [r.column.key, r]));
  return sides.map((side, i) => {
    const row = rows[i]!;
    const metrics = { ...row.metrics };
    // side B: the Sweep's numbers (the same paired method since r27; Sweep's items decide what pairs)
    if (side.letter === 'B')
      for (const m of model.metrics) {
        const cell = metrics[m]!;
        if (cell.mean === null) continue;
        const stat = sideNoise(model, sides, m, itemIds, thresholds);
        metrics[m] = { ...cell, delta: noiseAsStats(stat, cell.delta) };
      }
    return {
      ...row,
      metrics,
      side,
      children: side.columns.map((col) => ({ ...byKey.get(col.key)!, side: null, children: [] })),
    };
  });
}
