/**
 * The item as the items list already has it. A row of the items list carries the whole item (the same payload as the
 * item endpoint, plus its run summary), so a page or pane opened from the list draws the loaded item at once instead
 * of a skeleton while the item request runs.
 */
import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { DatasetItem, ItemsResponse } from '@/api/datasets';

export function useCachedListItem(
  slug: string,
  ref: string,
  version: string,
  itemId: string,
): DatasetItem | undefined {
  const qc = useQueryClient();
  return useMemo(() => {
    for (const [, data] of qc.getQueriesData<ItemsResponse>({
      queryKey: ['dataset-items', slug, ref, version],
    })) {
      const hit = data?.items.find((i) => i.item_id === itemId);
      if (hit) return hit;
    }
    return undefined;
  }, [qc, slug, ref, version, itemId]);
}
