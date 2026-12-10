/**
 * Error distribution (r18, owner note 7: "make sure to have it EXACTLY like run details"): the run page's errors view,
 * the same component (`ErrorGroups`): the groups by kind, the compact cards with their one-line message and quiet "Show
 * more", the large count, the share bar, "Filtering items", the empty state. The one addition a compare needs: under
 * the share bar, the count of each compared run or pass, by its tag. A card toggles the page's error filter, as on the
 * run page.
 */
import { useMemo } from 'react';
import { EmptyState } from '@/ui';
import { ErrorGroups, groupErrors } from '@/features/run-detail/components/panels/ErrorGroups';
import {
  collectRowErrors,
  errorBucketKey,
  slotOfKind,
  type ErrorBucket,
} from '@/features/run-detail/lib/rowErrors';
import { useCompare } from '../../CompareContext';
import type { MetricColumn } from '../../lib/baseline';
import { columnName } from '../../lib/columnName';
import type { CompareModel } from '../../lib/model';
import { RunTag } from '../RunTag';
import { keepSectionInPlace } from '../sectionIds';
import styles from './Errors.module.css';

/** An error message's bucket over every compared column: the run page's bucket and the count of each column. */
export interface CompareErrorBucket extends ErrorBucket {
  counts: number[];
}

/** The errors of the items in view, by kind and message, counted per column (a run, or a pass of a repeat run). */
export function compareErrorBuckets(
  model: CompareModel,
  columns: MetricColumn[],
  items: ReadonlyArray<{ itemId: string }>,
): CompareErrorBucket[] {
  const out = new Map<string, CompareErrorBucket>();
  columns.forEach((col, ci) => {
    for (const { itemId } of items) {
      for (const ri of col.runIdxs) {
        const row = model.runs[ri]?.byItem.get(itemId);
        if (!row) continue;
        const one = new Map<string, ErrorBucket>();
        collectRowErrors(row, one, false);
        one.forEach((b, key) => {
          let e = out.get(key);
          if (!e) {
            e = { kind: b.kind, label: b.label, count: 0, itemIds: new Set(), counts: columns.map(() => 0) };
            out.set(key, e);
          }
          e.counts[ci] = (e.counts[ci] ?? 0) + b.count;
          e.count += b.count;
          b.itemIds.forEach((id) => e!.itemIds.add(id));
        });
      }
    }
  });
  return Array.from(out.values());
}

const errors = (n: number) => `${n} ${n === 1 ? 'error' : 'errors'}`;

export function ErrorsTab() {
  const { model, columns, items, c } = useCompare();
  const groups = useMemo(
    () => groupErrors(compareErrorBuckets(model, columns, items)),
    [model, columns, items],
  );
  if (!groups.length) return <EmptyState compact title="No errors in this view" />;
  const f = c.view.filters;
  const names = columns.map((col) => columnName(model, col));
  const isActive = (b: ErrorBucket) => {
    const cur = f.errors[slotOfKind(b.kind)];
    return !!cur && errorBucketKey(cur.kind, cur.label) === errorBucketKey(b.kind, b.label);
  };
  const toggle = (b: ErrorBucket) => {
    const slot = slotOfKind(b.kind);
    const on = isActive(b);
    const next = { ...f.errors };
    if (on) delete next[slot];
    else next[slot] = { kind: b.kind, label: b.label };
    // A metric-error card also selects that metric so a non-default metric error cannot hide behind a healthy default score.
    const metric = b.label.split(':')[0] ?? '';
    const patch = !on && b.kind === 'Metric error' && model.metrics.includes(metric) ? { metric } : {};
    keepSectionInPlace('errors', () => c.setView({ ...patch, filters: { ...f, errors: next } }));
  };
  return (
    <ErrorGroups<CompareErrorBucket>
      groups={groups}
      isActive={isActive}
      onToggle={toggle}
      tally={(b) => `${errors(b.count)}: ${names.map((name, i) => `${name} ${b.counts[i] ?? 0}`).join(', ')}`}
      extra={(b) => (
        // the one addition of a compare: the count of each run or pass, by its tag; a run with none is muted
        <span className={styles.runs} data-part="error-runs">
          {columns.map((col, i) => {
            const n = b.counts[i] ?? 0;
            return (
              <span key={col.key} className={styles.run} data-part="error-run" data-zero={n ? undefined : ''}>
                <RunTag
                  index={col.runIdxs[0] ?? 0}
                  name={names[i]}
                  title={`${names[i]}: ${errors(n)}`}
                  showName={false}
                  compact
                />
                <span className={styles.srOnly}>{names[i]}:</span>
                <span className={styles.count}>{n}</span>
              </span>
            );
          })}
        </span>
      )}
    />
  );
}
