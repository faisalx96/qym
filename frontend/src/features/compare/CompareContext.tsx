/** Everything the compare sections read: the model, the URL view, the filtered items and their stats. */
import { createContext, useContext } from 'react';
import type { CompareController } from './hooks/useCompareController';
import type { MetricColumn } from './lib/baseline';
import type { CohortGroups } from './lib/cohort';
import type { FieldDef, FilteredItem } from './lib/filters';
import type { CompareModel } from './lib/model';
import type { MetricCtx } from './lib/scoring';
import type { SectionScope } from './lib/sectionScope';
import type { ComparisonStats } from './lib/stats';

export interface CompareValue {
  c: CompareController;
  model: CompareModel;
  metric: string;
  ctx: MetricCtx;
  /** The columns in display order: the baseline first (lib/order). `runIdxs` keep the model indexes. */
  columns: MetricColumn[];
  baseline: MetricColumn;
  /**
   * Model indexes of the compared runs (passes) in display order: the baseline first, then the rest in their order
   * (lib/order `displayOrder`). Iterate this, not `model.runs`, wherever runs are listed; the index stays the identity
   * (`item.rows[i]`, the key of `letter` and `slot`), while the letter and the colour follow this order (r26, D9).
   */
  order: number[];
  /** Items after every filter, in display order. */
  items: FilteredItem[];
  itemIds: string[];
  /**
   * The Overview stats over the items it reads (D13-A, round 26: every section follows the Items filter; the Overview
   * leaves out only its own Winner and pass-count filters, `sectionIds.overview`). Over every aligned item with no
   * filter.
   */
  stats: ComparisonStats;
  /**
   * The ids each section with its own filter control reads (lib/sectionScope): all but that section's own filter.
   * Absent (a test's bare value): every aligned item.
   */
  sectionIds?: SectionScope;
  defs: FieldDef[];
  cohorts: CohortGroups | null;
  slug: string | undefined;
  searchPending: boolean;
  /**
   * The letter of the run at model index `index`: A, B, C... in display order (r26, D9: the baseline is always A), or,
   * in a cohort compare, A1-An and B1-Bn (C162), numbered in display order within each side.
   */
  letter: (index: number) => string;
  /**
   * r26 (D9): the colour slot of the run at model index `index`: its place in the display order, so the baseline takes
   * the first series colour and a change of baseline re-colours every run. Absent (a test's bare value): the index.
   */
  slot?: (index: number) => number;
}

export const CompareCtx = createContext<CompareValue | null>(null);

export function useCompare(): CompareValue {
  const v = useContext(CompareCtx);
  if (!v) throw new Error('useCompare outside <ComparePage>');
  return v;
}

/**
 * Run letters by position. A cohort compare letters its sides A and B and numbers their runs (A1-A5, B1-B5), so a side
 * B run never carries a letter like 'F' (C162).
 */
export function runLetters(refs: string[], cohorts: Pick<CohortGroups, 'left' | 'right'> | null): string[] {
  if (!cohorts) return refs.map((_, i) => letterOf(i));
  const counter = { A: 0, B: 0 };
  const sideOf = (ref: string): 'A' | 'B' | null =>
    cohorts.left.includes(ref) ? 'A' : cohorts.right.includes(ref) ? 'B' : null;
  const numbered = cohorts.left.length > 1 || cohorts.right.length > 1;
  return refs.map((ref, i) => {
    const side = sideOf(ref);
    if (!side) return letterOf(i);
    counter[side] += 1;
    return numbered ? `${side}${counter[side]}` : side;
  });
}

/**
 * r26 (D9): run letters by model index, given in display order (lib/order `displayOrder`, the baseline first), so the
 * baseline is A and the rest follow it as they are listed. A change of baseline re-letters every run.
 */
export function displayLetters(
  refs: string[],
  order: readonly number[] | undefined,
  cohorts: Pick<CohortGroups, 'left' | 'right'> | null,
): string[] {
  const idxs = (order ?? []).filter((i, k, all) => i >= 0 && i < refs.length && all.indexOf(i) === k);
  for (let i = 0; i < refs.length; i++) if (!idxs.includes(i)) idxs.push(i);
  const byRank = runLetters(
    idxs.map((i) => refs[i]!),
    cohorts,
  );
  const out: string[] = [];
  idxs.forEach((idx, rank) => {
    out[idx] = byRank[rank]!;
  });
  return out;
}

const identity = (i: number) => i;
/** r26 (D9): the colour slot of a run from the compare context (`CompareValue.slot`); the index itself outside it. */
export function useRunSlot(): (index: number) => number {
  return useContext(CompareCtx)?.slot ?? identity;
}

export const letterOf = (i: number) =>
  i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26)}`;
/**
 * Series 1..8 (--chart-1..8); runs beyond 8 wrap. The letter is the identity key, colour is never the only signal.
 * r26 (D9): pass the run's colour slot (`useRunSlot()(index)`, its display rank), not its model index.
 */
export const runSeries = (i: number): 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 =>
  ((i % 8) + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export const runColor = (i: number) => `var(--chart-${runSeries(i)})`;
