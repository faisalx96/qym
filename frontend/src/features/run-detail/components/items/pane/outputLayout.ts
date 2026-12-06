/**
 * How the outputs of an item pane fill their section (owner, 2 Dec: "should dynamically fill spaces, and never have
 * empty like this!"). The columns of a group are cut into rows of near-equal size (7 at 6 a row is 4 + 3, never 6 + 1),
 * and each row shares the full width among its own columns, so no row ends on an empty slot. The number a row can hold
 * comes from the measured width of the section, not from a constant.
 */
import { useLayoutEffect, useState, type RefObject } from 'react';

/** The narrowest an output column gets before the row breaks (the pane's reading measure of one output). */
export const OUTPUT_MIN_COLUMN = 280;

/** The gap between two output columns (--space-sm), as pane.module.css lays them out. */
export const OUTPUT_GAP = 8;

/**
 * The sizes of the rows `n` columns take when a row holds at most `perRow`: as few rows as fit, and their sizes differ
 * by one at most (the larger rows first). 7 at 6 a row: [4, 3]. 6 at 4 a row: [3, 3]. 5 at 4 a row: [3, 2].
 */
export function balancedRows(n: number, perRow: number): number[] {
  if (n <= 0) return [];
  if (!Number.isFinite(perRow)) return [n];
  const per = Math.max(1, Math.floor(perRow));
  const rows = Math.ceil(n / per);
  const base = Math.floor(n / rows);
  const extra = n % rows;
  return Array.from({ length: rows }, (_, i) => base + (i < extra ? 1 : 0));
}

/** Cuts a list into the balanced rows of `balancedRows`. */
export function splitRows<T>(list: readonly T[], perRow: number): T[][] {
  const out: T[][] = [];
  let at = 0;
  for (const size of balancedRows(list.length, perRow)) {
    out.push(list.slice(at, at + size));
    at += size;
  }
  return out;
}

/**
 * How many columns of at least `minCol` px stand on one line of `width` px with `gap` px between them; at least one.
 * An unknown width (not measured yet, or a test page with no layout) puts every column on one line.
 */
export function perRowFor(width: number | null, minCol = OUTPUT_MIN_COLUMN, gap = OUTPUT_GAP): number {
  if (!width || width <= 0) return Number.POSITIVE_INFINITY;
  return Math.max(1, Math.floor((width + gap) / (minCol + gap)));
}

/** The content width of an element, kept up to date as it resizes; null until it is measured (or with no layout). */
export function useInlineSize(ref: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => {
      const w = el.clientWidth;
      setWidth(w > 0 ? w : null);
    };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}
