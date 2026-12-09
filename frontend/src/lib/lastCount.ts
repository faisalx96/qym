/**
 * Last-count hints: how many rows a list (the runs table, a bookmark list, an Overview part) showed the last time it
 * loaded, per project. A cold load's skeleton draws that many rows, capped at what the list can show, so the loaded
 * rows land where the bones were (no shift, no invented count: an unknown list draws a small default).
 */
import { useEffect, useMemo } from 'react';
import { KEYS, readLocal, writeLocal } from './storage';

/** The count `what` last loaded with in `scope` (a project slug, a group id), or null when it never loaded here. */
export function readLastCount(what: string, scope: string | null | undefined): number | null {
  if (!scope) return null;
  const raw = readLocal(KEYS.lastCount(what, scope));
  if (raw === null || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export function writeLastCount(what: string, scope: string | null | undefined, count: number): void {
  if (!scope || !Number.isInteger(count) || count < 0) return;
  writeLocal(KEYS.lastCount(what, scope), String(count));
}

/** The rows a skeleton draws: the remembered count (or `fallback`), never more than `cap` (the page size). */
export function hintedRows(hint: number | null, cap: number, fallback: number): number {
  return Math.max(0, Math.min(cap, hint ?? fallback));
}

/** Remember `count` once it is known (undefined while the list loads). */
export function useRememberCount(
  what: string,
  scope: string | null | undefined,
  count: number | undefined,
): void {
  useEffect(() => {
    if (count !== undefined) writeLastCount(what, scope, count);
  }, [what, scope, count]);
}

/**
 * `count` once known (and remembered), else the count the last load remembered, else null (never loaded here). For a
 * list that draws its skeleton rows (or reserves its empty state) from the last count.
 */
export function useLastCount(
  what: string,
  scope: string | null | undefined,
  count: number | undefined,
): number | null {
  const stored = useMemo(() => readLastCount(what, scope), [what, scope]);
  useRememberCount(what, scope, count);
  return count ?? stored;
}
