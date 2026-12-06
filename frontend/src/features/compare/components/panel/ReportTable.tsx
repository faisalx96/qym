/**
 * r18 (owner notes 2, 3 and 5): the one table recipe of the compare report sections. It is the run page's By pass
 * table (`run-detail/components/panels/PassTable.tsx`): the platform `DataTable` (compact or regular rows, the report
 * stripe, the uppercase header) in a bordered card. A compare adds one value column per compared run. The card takes
 * only the width of its columns, a label column plus equal run columns, so two runs no longer spread over the whole
 * screen; with many runs it is capped at the section width and the table scrolls inside it with the label column
 * pinned. The run head (letter, name, Baseline flag) and the values under it share one centre axis.
 */
import type { ReactNode } from 'react';
import styles from './ReportTable.module.css';

/** Width of the label column (metric, trace stat, category value). */
export const LABEL_WIDTH = 200;
/** Width of one run column: the run head wraps inside it; a value and its change line fit on two lines. */
export const RUN_WIDTH = 216;

/** The card's width: the label column, the run columns and the 1px border on each side. */
export function reportTableWidth(runColumns: number, extra = 0): number {
  return LABEL_WIDTH + extra + runColumns * RUN_WIDTH + 2;
}

export function ReportTableCard({
  runColumns,
  extra = 0,
  children,
  part,
  testId,
}: {
  runColumns: number;
  /** Width of columns other than the label and run columns (an Items count). */
  extra?: number;
  children: ReactNode;
  part?: string;
  testId?: string;
}) {
  return (
    <section
      className={styles.frame}
      style={{ inlineSize: reportTableWidth(runColumns, extra) }}
      data-part={part}
      data-testid={testId}
    >
      {children}
    </section>
  );
}

/** A run column's head: the run's name as written (a table header is upper case) on the column's centre axis. */
export function RunHead({ children, part }: { children: ReactNode; part?: string }) {
  return (
    <span className={styles.runHead} data-part={part}>
      {children}
    </span>
  );
}

/** A two-line value cell: the value, then a muted line under it (the change, the counts); both on the centre axis. */
export function ValueStack({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <span className={styles.stack}>
      <span className={styles.value}>{children}</span>
      {sub ? <span className={styles.sub}>{sub}</span> : null}
    </span>
  );
}
