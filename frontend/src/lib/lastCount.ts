/**
 * The row count a list last loaded with, remembered per list and project (`KEYS.listLastCount`). A list whose count is
 * not known before its request answers draws that many skeleton rows (or reserves its empty state), so the frame does
 * not grow or shrink when the rows arrive.
 */
import { useEffect, useMemo } from 'react';
import { KEYS, readJson, writeJson } from './storage';

/** `count` once known (and stored), else the count stored by the last load, else null (never loaded here). */
export function useLastCount(list: string, slug: string, count: number | undefined): number | null {
  const key = KEYS.listLastCount(list, slug);
  const stored = useMemo(() => {
    const v = readJson<unknown>(key, null);
    return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
  }, [key]);
  useEffect(() => {
    if (count !== undefined) writeJson(key, count);
  }, [key, count]);
  return count ?? stored;
}
