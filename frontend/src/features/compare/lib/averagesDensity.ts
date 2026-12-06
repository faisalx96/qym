/**
 * r28: the Scores table's two layouts (components/panel/AveragesMatrix). `line`: a measure cell is one line (the
 * value, the change, the counts). `compact`: when the single-line table is wider than its scroller, a measure cell
 * is two lines (the value and the counts, then the change under the value), so the columns can be narrower. Sideways
 * scroll stays the last fallback, for a table that does not fit even in two lines.
 *
 * The choice does not oscillate: the single-line width is measured once, in the single-line layout, while it
 * overflows; the compact layout only compares the scroller with that stored width and never measures it again.
 */

export type AveragesDensity = 'line' | 'compact';

/** What a measure column holds at its widest: decides how much room the column asks for. */
export type MeasureKind = 'few' | 'both' | 'one' | 'latency';

/**
 * The minimum width of a measure column, in px, per layout (measured on the J5 and cohort compares at 1280–2576 px:
 * the cell's content plus the 16 px cell padding, with room for one more digit).
 * - line: the value slot, the change with its band ('too few items' is wider) and the count buttons on one line;
 * - compact: the wider of the two lines. Measured: the value slot 51, two count buttons up to 68 (one 36), a change
 *   with its band up to 108, with 'too few items' 160, a latency change up to 114.
 */
export const MEASURE_MIN_WIDTH: Record<AveragesDensity, Record<MeasureKind, number>> = {
  line: { few: 300, both: 246, one: 224, latency: 176 },
  compact: { few: 184, both: 156, one: 140, latency: 140 },
};

/** The minimum width of a measure column in the given layout. */
export function measureMinWidth(kind: MeasureKind, density: AveragesDensity): number {
  return MEASURE_MIN_WIDTH[density][kind];
}

/**
 * The width the single-line table needs: the drawn width of every column that keeps its content width, plus the
 * floor of every flexible column (a flexible column gives width back down to its floor before the table scrolls).
 * Read while the single-line table overflows, when every column is drawn at its content width.
 */
export function lineTableWidth(columns: readonly { width: number; floor?: number | null }[]): number {
  return Math.ceil(columns.reduce((n, c) => n + (c.floor ?? c.width), 0));
}

/**
 * The layout for a scroller `host` px wide: compact when the stored single-line width does not fit, else single-line.
 * With no stored width (the single-line table fits, or nothing was measured: no ResizeObserver, as in jsdom) it is
 * single-line.
 */
export function averagesDensity(host: number | null, lineWidth: number | null): AveragesDensity {
  if (host === null || lineWidth === null || !(host > 0)) return 'line';
  return host < lineWidth ? 'compact' : 'line';
}
