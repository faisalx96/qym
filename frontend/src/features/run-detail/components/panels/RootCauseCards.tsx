/**
 * Root cause categories as cards (brief 04 §3h), the one view of the run page and of the compare page (r18: the same
 * recipe). A card is a category: its name, the number of items it explains, the rejected issues it leaves out (C067),
 * then its subcategories. A press filters the items to the category. The compare page adds one line to a card
 * (`extra`): which run or pass each count belongs to.
 */
import type { ReactNode } from 'react';
import { Card, Tag } from '@/ui';
import type { Row } from '../../types';
import {
  getRowRootCauseAnalyses,
  isRejectedIssue,
  rootCauseCategories,
  rootCauseIssues,
} from '../../lib/rowMeta';
import styles from './Panels.module.css';

export interface RootCauseEntry {
  /** The items the category explains (by `key`: an item id, or a run and an item id on the compare page). */
  items: Set<string>;
  subs: Map<string, number>;
}

export interface RootCauses {
  /** The categories, the one that explains the most items first. */
  categories: Array<[string, RootCauseEntry]>;
  /** Rejected issues per category: they leave the counts and the filter (C067). */
  rejected: Map<string, number>;
  /** Rejected issues of categories with no card. */
  rejectedElsewhere: number;
}

/** The root causes of rows, for a metric or all of them. */
export function rootCausesOf(
  rows: Row[],
  metric: string,
  repeatAggregate: boolean,
  key: (row: Row) => string = (row) => row.item_id,
): RootCauses {
  const map = new Map<string, RootCauseEntry>();
  const rejectedBy = new Map<string, number>();
  rows.forEach((row) => {
    const passes = repeatAggregate ? row.pass_metric_analyses : null;
    const source: [string, unknown][] =
      passes && Object.keys(passes).length
        ? Object.entries(passes).flatMap(([name, list]) =>
            Array.isArray(list) ? list.map((a): [string, unknown] => [name, a]) : [],
          )
        : Object.entries((row.item_metadata?.metric_analyses ?? {}) as Record<string, unknown>);
    source.forEach(([name, analysis]) => {
      if (metric !== 'all' && metric !== name) return;
      rootCauseIssues(analysis, false)
        .filter(isRejectedIssue)
        .forEach((i) => rejectedBy.set(i.category, (rejectedBy.get(i.category) ?? 0) + 1));
    });
    getRowRootCauseAnalyses(row, metric, repeatAggregate).forEach((analysis) => {
      const issues = rootCauseIssues(analysis).filter((i) => !isRejectedIssue(i));
      rootCauseCategories(analysis).forEach((cat) => {
        const entry = map.get(cat) ?? { items: new Set(), subs: new Map() };
        entry.items.add(key(row));
        issues
          .filter((i) => i.category === cat && i.subcategory)
          .forEach((i) => entry.subs.set(i.subcategory, (entry.subs.get(i.subcategory) ?? 0) + 1));
        map.set(cat, entry);
      });
    });
  });
  const list = Array.from(map.entries()).sort((a, b) => b[1].items.size - a[1].items.size);
  const shown = new Set(list.map(([cat]) => cat));
  let elsewhere = 0;
  rejectedBy.forEach((n, cat) => {
    if (!shown.has(cat)) elsewhere += n;
  });
  return { categories: list, rejected: rejectedBy, rejectedElsewhere: elsewhere };
}

/** The note, the cards and the rejected-elsewhere note of root causes. */
export function RootCauseCards({
  causes: { categories, rejected, rejectedElsewhere },
  isActive,
  onToggle,
  extra,
}: {
  causes: RootCauses;
  isActive: (category: string) => boolean;
  onToggle: (category: string) => void;
  /** One more line in a card (the compare page: the count of each run or pass). */
  extra?: (category: string) => ReactNode;
}) {
  return (
    <>
      {categories.length === 0 ? (
        <p className={styles.note}>
          No root causes recorded yet. Run Auto-Analyze, or add issues from an item’s failing metric.
        </p>
      ) : null}
      <div className={styles.cards}>
        {categories.map(([cat, entry]) => (
          <Card
            key={cat}
            compact
            tone="neutral"
            isSelected={isActive(cat)}
            data-testid="root-cause-card"
            data-part="root-cause-card"
            onPress={() => onToggle(cat)}
          >
            <span className={styles.rowHead}>
              <span className={styles.label}>{cat}</span>
              <Tag kind="count">{entry.items.size}</Tag>
              {rejected.get(cat) ? (
                <span className={styles.rejectedNote} data-testid="root-cause-rejected">
                  {rejected.get(cat)} rejected
                </span>
              ) : null}
            </span>
            {entry.subs.size ? (
              <span className={styles.detail}>
                {Array.from(entry.subs.entries())
                  .map(([s, n]) => `${s} (${n})`)
                  .join(' · ')}
              </span>
            ) : null}
            {extra?.(cat)}
          </Card>
        ))}
      </div>
      {rejectedElsewhere ? (
        <p className={styles.note} data-testid="root-cause-rejected-elsewhere">
          {rejectedElsewhere} rejected {rejectedElsewhere === 1 ? 'issue is' : 'issues are'} left out of these
          counts.
        </p>
      ) : null}
    </>
  );
}
