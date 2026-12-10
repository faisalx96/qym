/** The quick-filter sidebar: the same filter model as the toolbar, one click each (brief 5.6). */
import { useMemo } from 'react';
import { errorBucketKey, splitErrorLabel, type ErrorSlot } from '@/features/run-detail/lib/rowErrors';
import {
  Button,
  IconButton,
  QuickFilterGroup,
  ScopeChips,
  SearchField,
  Text,
  type QuickFilterOption,
} from '@/ui';
import { useCompare } from '../CompareContext';
import { columnName } from '../lib/columnName';
import { runShortName } from '../lib/labels';
import { inDisplayOrder } from '../lib/order';
import { useColumnStats, useColumns } from '../hooks/useColumnStats';
import { useScope } from '../hooks/useScope';
import type { DeltaKind } from '../lib/baseline';
import { AUTO_CATEGORIES, categoryGroups, categoryKeys, errorDistribution } from '../lib/breakdown';
import { categoryIsOn, toggleCategory } from '../lib/scope';
import { keepItemsInPlace } from './sectionIds';
import styles from './QuickFilters.module.css';

// D11 B: "With errors" is the Items toolbar's Errors outcome (the same `filter=errors`), so it is not here too;
// S12 (r27): "Partially correct" is gone (the toolbar's Changed gives almost the same items)
const SHOW: QuickFilterOption[] = [
  { id: 'different', label: 'Different outputs' },
  { id: 'all_correct', label: 'All runs correct', tone: 'success' },
  { id: 'all_wrong', label: 'No run correct', tone: 'danger' },
  { id: 'rarely_solved', label: 'Rarely solved' },
  { id: 'unique_solve', label: 'Uniquely solved' },
];
const SLOT: Record<string, ErrorSlot> = {
  'Task error': 'task',
  'Metric error': 'metric',
  'Trace error': 'trace',
  'Analysis error': 'analysis',
};

export function QuickFilters({ onHide, onViewItems }: { onHide?: () => void; onViewItems: () => void }) {
  const { c, model, ctx, columns, baseline, items, metric, order } = useCompare();
  const scope = useScope();
  const info = useColumns(model, c.view);
  const stats = useColumnStats(model, info ?? { columns, baseline, order }, ctx);
  // Every section above Items follows these filters (D13-A): hold the Items toolbar while their heights change.
  const setView: typeof c.setView = (patch, opts) => keepItemsInPlace(() => c.setView(patch, opts));
  const f = c.view.filters;
  const dir = ctx.direction;
  const ids = useMemo(() => items.map((i) => i.itemId), [items]);
  const idSet = useMemo(() => new Set(ids), [ids]);

  const changeOptions = columns
    .filter((col) => col.key !== baseline.key)
    .flatMap((col): QuickFilterOption[] => {
      const s = stats.get(col.key);
      if (!s) return [];
      const l = columnName(model, col);
      return [
        { id: `${col.key}|improved`, label: `${l} improved`, count: s.counts.improved, tone: 'success' },
        { id: `${col.key}|regressed`, label: `${l} regressed`, count: s.counts.regressed, tone: 'danger' },
      ];
    });
  const activeChange =
    f.baseline && f.baseline.metric === metric ? `${f.baseline.columnKey}|${f.baseline.kind}` : null;
  const toggleChange = (id: string) => {
    const [columnKey, kind] = id.split('|') as [string, DeltaKind];
    setView({
      filters: {
        ...f,
        baseline: id === activeChange ? null : { metric, columnKey, baselineKey: baseline.key, kind },
      },
    });
  };

  // the runs in display order (lib/order: the baseline first); the filter ids keep the model index
  const runsInOrder = inDisplayOrder(model.runs, order);
  const winnerOptions: QuickFilterOption[] = dir
    ? [
        ...runsInOrder.map(({ item: r, index: i }) => ({
          id: `win_${i}`,
          label: `${runShortName(r)} won`,
          title: r.label,
        })),
        ...runsInOrder.map(({ item: r, index: i }) => ({
          id: `only_${i}`,
          label: `Only ${runShortName(r)} solved`,
          title: r.label,
        })),
        { id: 'tie', label: 'Ties' },
      ].map(({ id, label }) => ({ id, label }))
    : [];

  const keys = useMemo(() => categoryKeys(model, idSet).slice(0, AUTO_CATEGORIES), [model, idSet]);
  const categories = useMemo(
    () =>
      keys.map(({ key }) => ({
        key,
        options: categoryGroups(model, key, columns, ids, ctx, f.domain)
          .filter((g) => g.value)
          .slice(0, 12)
          .map((g) => ({ id: g.value, label: g.value, count: g.itemIds.size })),
      })),
    [keys, model, columns, ids, ctx, f.domain],
  );

  const errors = useMemo(() => errorDistribution(model, columns, items).slice(0, 8), [model, columns, items]);
  const errorOptions: QuickFilterOption[] = errors.map((e) => ({
    id: `${e.kind}|${e.label}`,
    label: `${e.kind.replace(' error', '')}: ${splitErrorLabel(e.label).title}`,
    count: e.count,
    tone: 'danger',
  }));
  const activeErrors = (Object.values(f.errors) as Array<{ kind: string; label: string }>).map(
    (e) => `${e.kind}|${e.label}`,
  );
  const toggleError = (id: string) => {
    const [kind, ...rest] = id.split('|');
    const label = rest.join('|');
    const slot = SLOT[kind!] ?? 'trace';
    const cur = f.errors[slot];
    const same = cur && errorBucketKey(cur.kind, cur.label) === errorBucketKey(kind!, label);
    const next = { ...f.errors };
    if (same) delete next[slot];
    else next[slot] = { kind: kind!, label };
    setView({ filters: { ...f, errors: next } });
  };

  return (
    <div className={styles.body} data-testid="quick-filters">
      {onHide ? (
        <div className={styles.head}>
          <Text as="h2" variant="lg">
            Quick filters
          </Text>
          <IconButton label="Hide quick filters" icon="close" onPress={onHide} />
        </div>
      ) : null}
      <Text variant="sm" tone="muted">
        {scope.shown.toLocaleString('en-US')} of {scope.total.toLocaleString('en-US')} items
      </Text>
      <div className={styles.actions}>
        {/* K6 (C154): one Clear, in the sticky nav */}
        <Button size="sm" variant="neutral" onPress={onViewItems}>
          View {scope.shown.toLocaleString('en-US')} items
        </Button>
      </div>
      <div className={styles.active} role="group" aria-label="Active filters">
        <Text variant="sm" tone="muted" weight={650}>
          ACTIVE
        </Text>
        <div className={styles.chips}>
          <ScopeChips
            chips={scope.chips.map((chip) => ({
              key: chip.key,
              label: chip.label,
              onClear: () => keepItemsInPlace(() => scope.clearChip(chip)),
            }))}
            maxChips={20}
          />
        </div>
      </div>
      <SearchField
        label="Filter by text"
        hideLabel
        placeholder="Search id, input, outputs"
        value={c.view.q}
        onChange={(q) => setView({ q })}
        onClear={() => setView({ q: '' })}
      />
      <QuickFilterGroup
        label="Show"
        mode="single"
        options={SHOW}
        selected={SHOW.some((o) => o.id === c.view.show) ? [c.view.show] : []}
        onToggle={(id) => setView({ show: c.view.show === id ? 'all' : id })}
      />
      <QuickFilterGroup
        label="Winner"
        mode="single"
        options={winnerOptions}
        selected={c.view.winner === 'any' ? [] : [c.view.winner]}
        onToggle={(id) => setView({ winner: c.view.winner === id ? 'any' : id })}
      />
      <QuickFilterGroup
        label={`Change vs baseline · ${metric}`}
        mode="single"
        options={changeOptions}
        selected={activeChange ? [activeChange] : []}
        onToggle={toggleChange}
      />
      {categories.map((cat) => (
        <QuickFilterGroup
          key={cat.key}
          label={cat.key}
          mode="multi"
          options={cat.options}
          selected={cat.options.filter((o) => categoryIsOn(f, cat.key, o.id)).map((o) => o.id)}
          onToggle={(id) => setView({ filters: toggleCategory(f, cat.key, id) })}
        />
      ))}
      <QuickFilterGroup
        label="Errors"
        mode="multi"
        options={errorOptions}
        selected={activeErrors}
        onToggle={toggleError}
      />
    </div>
  );
}
