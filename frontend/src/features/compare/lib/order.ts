/**
 * Display order of the compared runs (round 23, owner: "always the baseline is the first run in order, everywhere").
 *
 * This file is the one place that decides the order in which the compare page lists, tabulates and lays out the
 * compared runs, passes, columns and cohort sides. Every section reads it (through `useCompare().order` /
 * `useCompare().columns`, or the helpers below), so a later policy change is a change here only.
 *
 * Policy today: the baseline first, then the others in their selection (URL) order. A cohort compare puts the side
 * that holds the baseline first; inside a side the baseline run comes first and the rest keep their order.
 *
 * A run's index in `model.runs` (its `position`) is its identity and does not change when the baseline changes; every
 * index-based lookup (`runIdxs`, `item.rows[i]`) keeps the model index. r26 (D9, owner: "the baseline is always A"):
 * the letter and the colour follow this order (CompareContext `displayLetters`, `CompareValue.slot`), so the baseline
 * is A in the first series colour, and a change of baseline re-letters and re-colours every run. Export HTML gets
 * the runs in this order too (`displayBases`).
 */
import type { MetricColumn } from './baseline';
import type { CohortGroups } from './cohort';
import type { CompareModel } from './model';

export type Side = 'left' | 'right';

type Sides = Pick<CohortGroups, 'left' | 'right'> | null | undefined;

/** The side that holds the baseline, or null (no cohorts, or the baseline is on neither side). */
export function baselineSide(
  model: Pick<CompareModel, 'runs'>,
  baseline: Pick<MetricColumn, 'runIdxs'> | null | undefined,
  cohorts: Sides,
): Side | null {
  if (!cohorts || !baseline) return null;
  for (const idx of baseline.runIdxs) {
    const ref = model.runs[idx]?.ref;
    if (ref === undefined) continue;
    if (cohorts.left.includes(ref)) return 'left';
    if (cohorts.right.includes(ref)) return 'right';
  }
  return null;
}

/**
 * r27 (owner S9, as D9): the cohort groups with the baseline's side as side A (left), everywhere the groups go (rows,
 * legend, drawer, Sweep). A baseline on the URL's side B swaps the sides and their labels and marks them `swapped`;
 * the URL keeps its own order. The same groups object when nothing changes.
 */
export function baselineSideFirst<
  G extends Pick<CohortGroups, 'left' | 'right' | 'leftLabel' | 'rightLabel'>,
>(
  model: Pick<CompareModel, 'runs'>,
  baseline: Pick<MetricColumn, 'runIdxs'> | null | undefined,
  cohorts: G,
): G & { swapped?: boolean } {
  if (baselineSide(model, baseline, cohorts) !== 'right') return cohorts;
  return {
    ...cohorts,
    left: cohorts.right,
    right: cohorts.left,
    leftLabel: cohorts.rightLabel,
    rightLabel: cohorts.leftLabel,
    swapped: true,
  };
}

/** The cohort sides in display order: the baseline's side first. */
export function sideOrder(
  model: Pick<CompareModel, 'runs'>,
  baseline: Pick<MetricColumn, 'runIdxs'> | null | undefined,
  cohorts: Sides,
): Side[] {
  return baselineSide(model, baseline, cohorts) === 'right' ? ['right', 'left'] : ['left', 'right'];
}

/**
 * The model indexes of the compared runs (passes), in display order: the baseline's runs first (in their own order),
 * then the rest in model order. With cohorts, the baseline's side first, then the other side, then any run on neither.
 */
export function displayOrder(
  model: Pick<CompareModel, 'runs'>,
  baseline: Pick<MetricColumn, 'runIdxs'> | null | undefined,
  cohorts?: Sides,
): number[] {
  const all = model.runs.map((_, i) => i);
  const base = new Set((baseline?.runIdxs ?? []).filter((i) => i >= 0 && i < all.length));
  const baseFirst = (list: number[]) => [
    ...list.filter((i) => base.has(i)),
    ...list.filter((i) => !base.has(i)),
  ];
  if (!cohorts) return baseFirst(all);
  const on = (side: string[]) => all.filter((i) => side.includes(model.runs[i]!.ref));
  const left = on(cohorts.left);
  const right = on(cohorts.right).filter((i) => !left.includes(i));
  const rest = all.filter((i) => !left.includes(i) && !right.includes(i));
  const sides = sideOrder(model, baseline, cohorts).map((s) => (s === 'left' ? left : right));
  return [...baseFirst(sides[0]!), ...baseFirst(sides[1]!), ...baseFirst(rest)];
}

/** Each model index's place in the display order (index -> rank). */
export function displayRank(order: readonly number[]): Map<number, number> {
  return new Map(order.map((idx, rank) => [idx, rank]));
}

/**
 * The columns in display order: each column takes the place of its first run in `order` (the baseline column, whose
 * runs lead the order, comes first). Columns are reordered, never rebuilt: keys and `runIdxs` stay as they are.
 */
export function orderColumns<T extends Pick<MetricColumn, 'runIdxs'>>(
  columns: T[],
  order: readonly number[],
): T[] {
  const rank = displayRank(order);
  const at = (col: T) => Math.min(...col.runIdxs.map((i) => rank.get(i) ?? Number.MAX_SAFE_INTEGER));
  return columns
    .map((col, i) => ({ col, i, r: at(col) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((e) => e.col);
}

/** The distinct base runs (`model.bases`) in display order: a repeat run comes where its first pass does. */
export function displayBases(
  model: Pick<CompareModel, 'runs' | 'bases'>,
  order: readonly number[] | undefined,
): string[] {
  const out: string[] = [];
  for (const { item } of inDisplayOrder(model.runs, order)) if (!out.includes(item.base)) out.push(item.base);
  for (const base of model.bases) if (!out.includes(base)) out.push(base);
  return out;
}

/**
 * The items of a per-run list, in display order (`list[i]` belongs to the run at model index `i`), each with its model
 * index. Without an order (a test context), model order.
 */
export function inDisplayOrder<T>(
  list: readonly T[],
  order: readonly number[] | undefined,
): Array<{ item: T; index: number }> {
  const idxs = order ?? list.map((_, i) => i);
  return idxs.filter((i) => i >= 0 && i < list.length).map((i) => ({ item: list[i] as T, index: i }));
}
