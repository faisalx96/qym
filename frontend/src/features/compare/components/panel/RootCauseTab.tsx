/**
 * Root causes over the filtered items (r18: the run page's Root cause, the same recipe): the Metric picker, then the
 * run page's cards (`RootCauseCards`): a category, the items it explains, its rejected issues and its subcategories. The
 * one addition a compare needs: the count of each compared run or pass, by its tag. Under the cards, a link to the
 * analyzer of each run.
 */
import { useMemo } from 'react';
import { Select, Text } from '@/ui';
import { platformUrl } from '@/lib/runtime';
import { RootCauseCards, rootCausesOf } from '@/features/run-detail/components/panels/RootCauseCards';
import rd from '@/features/run-detail/components/panels/Panels.module.css';
import type { Row } from '@/features/run-detail/types';
import { useCompare } from '../../CompareContext';
import { columnName } from '../../lib/columnName';
import { inDisplayOrder } from '../../lib/order';
import { RunTag } from '../RunTag';
import { keepSectionInPlace } from '../sectionIds';
import cardStyles from './Errors.module.css';
import styles from './Panel.module.css';

/** Links to each run's auto-analysis workspace. */
export function AnalyzeLinks() {
  const { model, slug, order } = useCompare();
  return (
    <div className={`${styles.stack} ${styles.analyzeLinks}`}>
      <Text variant="sm" tone="muted">
        Analyze a run:
      </Text>
      <ul className={styles.analyzeList} aria-label="Analyze a run">
        {inDisplayOrder(model.runs, order).map(({ item: run, index: i }) => {
          const project = slug ?? run.run.project?.slug;
          const id = encodeURIComponent(run.base);
          const href = project
            ? `/projects/${encodeURIComponent(project)}/analysis?run=${id}${run.pass ? `&pass=${run.pass}` : ''}`
            : `/run/${run.base.split('/').map(encodeURIComponent).join('/')}/analyzer`;
          return (
            <li key={run.ref}>
              <a href={platformUrl(href)} title={`Analyze ${run.title}`} data-link="name">
                <RunTag index={i} name={run.label} title={`Analyze ${run.title}`} compact />
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function RootCauseTab() {
  const { model, columns, items, c } = useCompare();
  const f = c.view.filters;
  const metric = f.rootCauseMetric;
  // every row in view with its column; a category counts the items it explains in each column, as the run page does
  const { causes, counts } = useMemo(() => {
    const colOf = new Map<Row, number>();
    columns.forEach((col, ci) => {
      for (const { itemId } of items)
        for (const ri of col.runIdxs) {
          const row = model.runs[ri]?.byItem.get(itemId);
          if (row) colOf.set(row, ci);
        }
    });
    const all = rootCausesOf([...colOf.keys()], metric, false, (row) => `${colOf.get(row)}|${row.item_id}`);
    const per = new Map<string, number[]>(
      all.categories.map(([cat, entry]) => {
        const n = columns.map(() => 0);
        entry.items.forEach((key) => {
          const ci = Number(key.slice(0, key.indexOf('|')));
          n[ci] = (n[ci] ?? 0) + 1;
        });
        return [cat, n];
      }),
    );
    return { causes: all, counts: per };
  }, [model, columns, items, metric]);
  const names = columns.map((col) => columnName(model, col));
  const isActive = (cat: string) => !!f.rootCause?.includes(cat);
  return (
    <div className={rd.stack}>
      <div className={rd.controls}>
        <Select
          label="Metric"
          value={metric}
          onChange={(k) =>
            k !== null &&
            keepSectionInPlace('root-cause', () =>
              c.setView({ filters: { ...f, rootCauseMetric: String(k) } }),
            )
          }
          items={[{ key: 'all', label: 'All metrics' }, ...model.metrics.map((m) => ({ key: m, label: m }))]}
          width="16ch"
        />
      </div>
      <RootCauseCards
        causes={causes}
        isActive={isActive}
        onToggle={(cat) =>
          keepSectionInPlace('root-cause', () =>
            c.setView({
              filters: { ...f, rootCause: isActive(cat) && f.rootCause?.length === 1 ? null : [cat] },
            }),
          )
        }
        extra={(cat) => (
          <span className={cardStyles.runs} data-part="root-cause-runs">
            {columns.map((col, i) => {
              const n = counts.get(cat)?.[i] ?? 0;
              return (
                <span
                  key={col.key}
                  className={cardStyles.run}
                  data-part="root-cause-run"
                  data-zero={n ? undefined : ''}
                >
                  <RunTag
                    index={col.runIdxs[0] ?? 0}
                    name={names[i]}
                    title={`${names[i]}: ${n} ${n === 1 ? 'item' : 'items'}`}
                    showName={false}
                    compact
                  />
                  <span className={cardStyles.srOnly}>{names[i]}:</span>
                  <span className={cardStyles.count}>{n}</span>
                </span>
              );
            })}
          </span>
        )}
      />
      <AnalyzeLinks />
    </div>
  );
}
