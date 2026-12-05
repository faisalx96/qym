import { useMemo } from 'react';
import {
  columnItemScores,
  compareWithBaseline,
  metricColumns,
  resolveBaseline,
  type BaselineStats,
  type MetricColumn,
} from '../lib/baseline';
import type { CohortGroups } from '../lib/cohort';
import type { CompareModel } from '../lib/model';
import { displayOrder, orderColumns } from '../lib/order';
import type { MetricCtx } from '../lib/scoring';
import type { CompareView } from '../lib/filters';

export interface ColumnsInfo {
  /** The columns in display order (lib/order: the baseline first). */
  columns: MetricColumn[];
  baseline: MetricColumn;
  /** Model indexes of the runs (passes) in display order (lib/order). */
  order: number[];
}

/**
 * The columns, the baseline and the display order. The baseline is resolved on the columns in model order (its
 * default and fallbacks do not depend on the display), then the columns are put in display order.
 */
export function useColumns(
  model: CompareModel | null,
  view: CompareView,
  cohorts: Pick<CohortGroups, 'left' | 'right'> | null = null,
): ColumnsInfo | null {
  return useMemo(() => {
    if (!model) return null;
    const columns = metricColumns(model, view.columns);
    const baseline = resolveBaseline(columns, view.baseline, model);
    if (!baseline) return null;
    const order = displayOrder(model, baseline, cohorts);
    return { columns: orderColumns(columns, order), baseline, order };
  }, [model, view.columns, view.baseline, cohorts]);
}

/** Paired stats of every column vs the baseline on one metric, over all items. */
export function useColumnStats(
  model: CompareModel,
  info: ColumnsInfo,
  ctx: MetricCtx,
): Map<string, BaselineStats> {
  return useMemo(() => {
    const base = columnItemScores(model, info.baseline, ctx);
    const out = new Map<string, BaselineStats>();
    for (const col of info.columns) {
      if (col.key === info.baseline.key) continue;
      out.set(col.key, compareWithBaseline(columnItemScores(model, col, ctx), base, ctx));
    }
    return out;
  }, [model, info, ctx]);
}
