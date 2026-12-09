/** The item list's page size (kept apart from ItemList, so the eager loading frame reads it without the list chunk). */
import { readLocal } from '@/lib/storage';

export const PAGE_SIZE = 20;
export const PAGE_SIZES = [PAGE_SIZE, 50, 100, 500];
export const PAGE_SIZE_KEY = 'qym:compare-page-size';

/** The reader's saved page size, or the default. */
export function readItemsPageSize(): number {
  const n = Number(readLocal(PAGE_SIZE_KEY));
  return PAGE_SIZES.includes(n) ? n : PAGE_SIZE;
}
