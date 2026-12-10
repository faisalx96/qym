/** The item-by-item section: baseline-delta banner, one-row toolbar, inline filter panel, run key, the card list. */
import { useEffect, useMemo, useState } from 'react';
import { Button, EmptyState, Icon, Popover, ReportLayout } from '@/ui';
import { useMediaQuery } from '@/features/shell';
import { HIDDEN_METADATA_KEYS } from '@/features/run-detail/lib/rowMeta';
import { useCompare } from '../../CompareContext';
import { hasAnyRootCause } from '../../lib/breakdown';
import { QuickFilters } from '../QuickFilters';
import { RunTag } from '../RunTag';
import { columnName } from '../../lib/columnName';
import { AnalyzeLinks } from '../panel/RootCauseTab';
import { scrollToSection } from '../sectionIds';
import { FilterBuilder } from './FilterBuilder';
import { ItemList } from './ItemList';
import { ItemsBanner } from './ItemsBanner';
import { ItemsToolbar } from './ItemsToolbar';
import { useItemsUi } from './ItemsUi';
import styles from './ItemsSection.module.css';

const WIDE_QUERY = '(min-width: 1200px)';

/** The run key above the table: letter tile -> name, once; the table heads carry the tile only (r18). */
function RunKey() {
  const { model, columns, baseline } = useCompare();
  return (
    <ul className={styles.runKey} data-part="run-key" aria-label="Run colours">
      {columns.map((col) => (
        <li key={col.key}>
          <RunTag
            index={col.runIdxs[0] ?? 0}
            name={columnName(model, col)}
            title={col.title}
            baseline={col.key === baseline.key}
          />
        </li>
      ))}
    </ul>
  );
}

export function ItemsSection() {
  const { model } = useCompare();
  const metaKeys = useMemo(
    () => model.metadataKeys.filter((k) => !HIDDEN_METADATA_KEYS.has(k)),
    [model.metadataKeys],
  );
  const { items } = useCompare();
  const wide = useMediaQuery(WIDE_QUERY);
  // The facet list is opened from the toolbar and never on its own (owner decision H2).
  const [facets, setFacets] = useState(false);
  // The Filters button is in the sticky nav (K6, C154); the panel opens here
  const { filtersOpen: panel, setFiltersOpen: setPanel } = useItemsUi();
  // Escape closes the inline Filters panel wherever the focus is (on the button after a click, inside the panel, on the page);
  // a popover or listbox that handles Escape first has already stopped the event.
  useEffect(() => {
    if (!panel) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      setPanel(false);
      document.querySelector<HTMLElement>('[data-part=items-filters-btn]')?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [panel, setPanel]);
  if (model.unpaired)
    return (
      <EmptyState
        compact
        title="Items are not paired"
        body="These runs evaluated different tasks or datasets, so an item of one run is not matched with an item of another. Open a run to read its items."
      />
    );
  if (model.alignment.status !== 'aligned')
    return (
      <EmptyState
        compact
        title="Item-level comparison is unavailable"
        body="These runs cannot be aligned item by item; the run-level analytics still work."
      />
    );
  return (
    <div className={styles.section}>
      <ItemsBanner />
      <ItemsToolbar metaKeys={metaKeys} facetsOpen={facets} onFacetsOpen={setFacets} />
      {panel ? (
        <FilterBuilder
          onClose={() => {
            setPanel(false);
            document
              .querySelector<HTMLElement>('[data-part=items-filters-btn]')
              ?.focus({ preventScroll: true });
          }}
        />
      ) : null}
      <ReportLayout
        wide={wide}
        sidebarOpen={facets}
        drawerOpen={facets}
        onDrawerOpenChange={setFacets}
        sidebar={
          <QuickFilters
            onHide={wide ? () => setFacets(false) : undefined}
            onViewItems={() => {
              setFacets(false);
              scrollToSection('items');
            }}
          />
        }
        className={styles.layout}
      >
        <div className={styles.listCol}>
          <RunKey />
          {items.length ? (
            <ItemList />
          ) : (
            <EmptyState
              compact
              title="No items match"
              body="Clear a filter or the search to see more items."
            />
          )}
        </div>
      </ReportLayout>
    </div>
  );
}

/** Auto-analyze: only when an analysis exists on the compared runs (C-items-1). */
export function ItemsHeadAside() {
  const { model } = useCompare();
  const any = useMemo(() => hasAnyRootCause(model, new Set(model.itemIds)), [model]);
  if (!any) return null;
  return (
    <Popover
      label="Auto-analyze runs"
      trigger={
        <Button size="sm" variant="neutral" icon={<Icon name="search" size={12} />}>
          Auto-analyze
        </Button>
      }
    >
      <AnalyzeLinks />
    </Popover>
  );
}
