/**
 * The compare nav's counts (round 25): the run page's definitions (`useSectionEntries`) over the compared runs. Errors
 * counts the items with a task or metric error in at least one compared run (red above 0, the same tooltip); Root
 * cause counts the items with a root-cause analysis in at least one compared run. D13-A (round 26): like the Items
 * count, both follow the Items filter (`itemIds`, the filtered items), so each count is the number its section shows;
 * the run page's nav does the same.
 */
import { navErrorCountByItem, type NavErrorCount } from '@/features/run-detail/lib/panelCounts';
import { getRowRootCauseAnalyses } from '@/features/run-detail/lib/rowMeta';
import type { CompareModel } from './model';

function itemRows(model: CompareModel, itemIds: readonly string[]) {
  return itemIds.map((id) => model.runs.map((run) => run.byItem.get(id)));
}

export function compareNavErrorCount(
  model: CompareModel,
  passes: boolean,
  itemIds: readonly string[] = model.itemIds,
): NavErrorCount {
  return navErrorCountByItem(
    itemRows(model, itemIds),
    ` in at least one compared ${passes ? 'pass' : 'run'}`,
  );
}

export function compareRootCauseCount(
  model: CompareModel,
  itemIds: readonly string[] = model.itemIds,
): number {
  return itemRows(model, itemIds).filter((rows) =>
    rows.some((row) => !!row && getRowRootCauseAnalyses(row, 'all', false).length > 0),
  ).length;
}
