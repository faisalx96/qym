/**
 * The Status of an item with many passes (r27, D7b): one segment per pass, in pass order, in the look of that pass's
 * status (`stripTone`: an error is never the fail red); no word. The words and counts are the accessible name ("9 of 12 passed, 2 failed, 1 error") and the tooltip
 * (plus which passes). The size rule for 12, 50 and 100+ passes is `stripLayout` (lib/passStrip.ts).
 */
import { useMemo, type CSSProperties } from 'react';
import type { FilterContext } from '../../lib/filterRules';
import { passKinds, stripLayout, stripMarks, stripSummary, stripTitle } from '../../lib/passStrip';
import type { Row } from '../../types';
import styles from './PassStrip.module.css';

export interface PassStripProps {
  ctx: FilterContext;
  row: Row;
  metric: string | null;
}

export function PassStrip({ ctx, row, metric }: PassStripProps) {
  const kinds = useMemo(() => passKinds(ctx, row, metric), [ctx, row, metric]);
  const layout = stripLayout(kinds.length);
  const marks = stripMarks(kinds);
  const style = { '--strip-cols': layout.cols, '--strip-rows': layout.rows } as CSSProperties;
  return (
    <span
      className={styles.strip}
      role="img"
      aria-label={stripSummary(kinds)}
      title={stripTitle(kinds)}
      data-part="pass-strip"
      data-fit={layout.fixed ? 'fixed' : 'fill'}
      style={style}
    >
      {marks.map((m) => (
        <span key={m.from} className={styles.seg} data-seg={m.tone} data-kind={m.kind} />
      ))}
    </span>
  );
}
