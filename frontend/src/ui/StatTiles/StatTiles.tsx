import type { CSSProperties, ReactNode } from 'react';
import type { CardBand } from '../Card';
import { HelpMarker } from '../HelpMarker';
import styles from './StatTiles.module.css';

export interface StatTile {
  key: string;
  /** Short label (uppercase). */
  label: string;
  /** Long explanation behind the info marker after the label. */
  help?: string;
  value: ReactNode;
  /** One plain sentence: the cell's tooltip and accessible description (not drawn). */
  meaning: string;
  /** Score band of the value (direction-aware): colours the value. */
  band?: CardBand;
  /** A danger value (errors above 0). */
  danger?: boolean;
}

export interface StatTilesProps {
  items: StatTile[];
  'aria-label': string;
  /**
   * The report column width (px) from which every tile shares one row. 900 (default) suits up to eight tiles with
   * short labels; 1600 suits many tiles or long labels (trace statistics). Below it the tiles take balanced rows.
   */
  oneRowFrom?: 900 | 1600;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/**
 * The balanced rows of the narrow layout: at most four tiles per row, the last row as full as the others let it be
 * (7 → 4 + 3, 8 → 4 + 4, 11 → 4 + 4 + 3). The grid has lcm(per row, last row) columns, so the tiles of a full row
 * and the tiles of the last row each share their row equally. Exported for tests.
 */
export function tileRows(count: number) {
  const n = Math.max(count, 1);
  const perRow = n <= 4 ? n : Math.ceil(n / Math.ceil(n / 4));
  const rows = Math.ceil(n / perRow);
  const last = n - perRow * (rows - 1);
  const cols = (perRow * last) / gcd(perRow, last);
  return { perRow, rows, last, cols, span: cols / perRow, lastSpan: cols / last };
}

/**
 * Stat tiles (DESIGN_LANGUAGE "Stat tiles", owner 2026-11-18: the first qym's tiles): separate framed tiles, each a
 * centred uppercase label with its help marker over a large value in its band colour; a banded tile draws the band
 * colour as a rail along its bottom edge. The help marker explains the figure, so no sentence sits under the value
 * (`meaning` is the tile's tooltip and accessible description). No hover. The row answers to the report column
 * (container queries): one row of N equal tiles from `oneRowFrom`, balanced rows of at most four from 480px, two per
 * row below that (three tiles stack).
 */
export function StatTiles({ items, 'aria-label': label, oneRowFrom = 900 }: StatTilesProps) {
  const grid = tileRows(items.length);
  const lastFrom = grid.perRow * (grid.rows - 1);
  return (
    <div
      className={styles.tiles}
      role="list"
      aria-label={label}
      data-count={items.length}
      data-one-row={oneRowFrom}
      style={
        {
          '--tiles': items.length,
          '--tiles-cols': grid.cols,
          '--tiles-span': grid.span,
          '--tiles-last-span': grid.lastSpan,
        } as CSSProperties
      }
    >
      {items.map((t, i) => (
        <div
          key={t.key}
          className={styles.tile}
          role="listitem"
          data-tile={t.key}
          data-band={t.band}
          data-row={i >= lastFrom ? 'last' : undefined}
          title={t.meaning}
        >
          <span className={styles.label} data-part="label">
            <span>{t.label}</span>
            {t.help ? <HelpMarker label={t.label}>{t.help}</HelpMarker> : null}
          </span>
          <span
            className={styles.value}
            data-part="value"
            data-band={t.band}
            data-danger={t.danger ? '' : undefined}
          >
            {t.value}
          </span>
          <span className={styles.srOnly} data-part="meaning">
            {t.meaning}
          </span>
        </div>
      ))}
    </div>
  );
}
