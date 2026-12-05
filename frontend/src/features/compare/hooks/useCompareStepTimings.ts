/**
 * Step timings of every compared column: the run page's step-latency read for each column (its run, and its pass for
 * a pass column), so each column brings its own average-trace tree. Under the compare filters each column reads only
 * the kept items' traces; the kept list settles for a moment first (the run page's rule), so a burst of filter edits
 * sends one request per column.
 */
import { useCallback, useMemo } from 'react';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { stepLatencyQueryOptions } from '@/api/runs';
import { useDebounced } from '@/features/run-detail/hooks/useItemSearch';
import type { StepLatencyPayload } from '@/features/run-detail/types';
import type { MetricColumn } from '../lib/baseline';
import type { CompareModel } from '../lib/model';

export interface ColumnSteps {
  column: MetricColumn;
  /** The column's run recorded spans: the read is on. */
  traced: boolean;
  /** The kept items of this column (null: no filter). */
  itemIds: readonly string[] | null;
  data: StepLatencyPayload | undefined;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
}

/** The run item ids of a column's kept compare items (every pass of a run column). */
export function columnItemIds(
  model: Pick<CompareModel, 'runs'>,
  column: Pick<MetricColumn, 'runIdxs'>,
  keptCompareIds: readonly string[],
): string[] {
  const ids = new Set<string>();
  for (const cid of keptCompareIds)
    for (const idx of column.runIdxs) {
      const id = model.runs[idx]?.byItem.get(cid)?.item_id;
      if (id != null) ids.add(String(id));
    }
  return [...ids].sort();
}

export function useCompareStepTimings(
  model: CompareModel,
  columns: readonly MetricColumn[],
  itemIds: readonly string[],
): { columns: ColumnSteps[]; filtered: boolean; keptItems: number } {
  // The kept compare items, or null when every item is kept.
  const keptSig = useMemo(
    () => (itemIds.length >= model.itemIds.length ? null : JSON.stringify([...itemIds].sort())),
    [itemIds, model.itemIds.length],
  );
  const settledSig = useDebounced(keptSig, 300);
  const filterSig = keptSig === null ? null : (settledSig ?? keptSig);
  const perColumn = useMemo(() => {
    const kept = filterSig === null ? null : (JSON.parse(filterSig) as string[]);
    return columns.map((column) => {
      const traced = column.runIdxs.some((i) => model.runs[i]?.run.trace_stats?.has_spans === true);
      return { column, traced, itemIds: kept ? columnItemIds(model, column, kept) : null };
    });
  }, [columns, filterSig, model]);
  // combine keeps one array while no answer changes, so the merged tree memoizes on it.
  const combine = useCallback(
    (results: Array<UseQueryResult<StepLatencyPayload>>): ColumnSteps[] =>
      perColumn.map((c, i) => {
        const q = results[i]!;
        return {
          ...c,
          data: q.data,
          isPending: c.traced && q.isPending,
          isError: q.isError,
          error: q.error,
          refetch: q.refetch,
        };
      }),
    [perColumn],
  );
  const cols = useQueries({
    queries: perColumn.map((c) => stepLatencyQueryOptions(c.column.base, c.column.pass, c.traced, c.itemIds)),
    combine,
  });
  return {
    columns: cols,
    filtered: filterSig !== null,
    keptItems: filterSig === null ? model.itemIds.length : (JSON.parse(filterSig) as string[]).length,
  };
}
