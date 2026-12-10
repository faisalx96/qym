/**
 * The compare Items bar: the run page's ItemsToolbar (D11 B) with the compare state: search · outcome (All / Changed /
 * Fail / Errors, the `filter=` param; lib/itemOutcome) · Quick filters | Sort · Metrics · Display · CSV. The list count
 * is the table footer's (DESIGN_LANGUAGE, list toolbars). Metric, Filters and Clear live in the sticky nav (K6, C154).
 */
import { useEffect, useState } from 'react';
import { Button, Icon } from '@/ui';
import {
  ItemsToolbar as SharedToolbar,
  type ToolbarOption,
} from '@/features/run-detail/components/items/ItemsToolbar';
import { DisplayMenu } from '@/features/run-detail/components/items/DisplayMenu';
import { useCompare } from '../../CompareContext';
import { SORT_VALUES, type SortBy } from '../../lib/filters';
import { useItemsUi } from './ItemsUi';
import { CsvDialog } from './CsvDialog';
import { MetricsPicker } from './MetricsPicker';
import { keepItemsInPlace } from '../sectionIds';

// the run page's short labels (Index, Score ↑ …), plus the compare-only change sort (K3, C029)
const SORT_LABEL: Record<SortBy, string> = {
  index: 'Index',
  score_asc: 'Score ↑',
  score_desc: 'Score ↓',
  latency_asc: 'Latency ↑',
  latency_desc: 'Latency ↓',
  change_desc: 'Change vs baseline ↓',
};

type Outcome = 'all' | 'changed' | 'failed' | 'errors';
const OUTCOMES: ToolbarOption<Outcome>[] = [
  { value: 'all', label: 'All' },
  { value: 'changed', label: 'Changed' },
  { value: 'failed', label: 'Fail' },
  { value: 'errors', label: 'Errors' },
];
export function ItemsToolbar({
  metaKeys,
  facetsOpen,
  onFacetsOpen,
}: {
  metaKeys: string[];
  facetsOpen: boolean;
  onFacetsOpen: (open: boolean) => void;
}) {
  const { textMode, setTextMode: onTextMode, hiddenFields: hidden, setFieldHidden: onHidden } = useItemsUi();
  const { model, items, c, searchPending } = useCompare();
  const [q, setQ] = useState(c.view.q);
  const [csv, setCsv] = useState(false);
  // The URL changed from outside (Clear, back/forward): follow it.
  const [seen, setSeen] = useState(c.view.q);
  if (c.view.q !== seen) {
    setSeen(c.view.q);
    setQ(c.view.q);
  }
  useEffect(() => {
    if (q === c.view.q) return;
    // A server search can answer after the default hold: hold the toolbar a little longer.
    const t = setTimeout(() => keepItemsInPlace(() => c.setView({ q }), 1500), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  return (
    <>
      <SharedToolbar<Outcome, SortBy>
        search={{
          label: 'Search items',
          placeholder: 'Search inputs / outputs / expected',
          value: q,
          onChange: setQ,
        }}
        outcome={{
          options: OUTCOMES,
          value: c.view.show,
          onChange: (show) => keepItemsInPlace(() => c.setView({ show })),
        }}
        quickFilters={{ open: facetsOpen, onToggle: () => onFacetsOpen(!facetsOpen) }}
        sort={{
          options: (['index', ...SORT_VALUES] as SortBy[]).map((s) => ({ value: s, label: SORT_LABEL[s] })),
          value: c.view.sort,
          onChange: (sort) => keepItemsInPlace(() => c.setView({ sort })),
        }}
        // Round 18 (owner note 8): hide metrics from the item table
        metrics={<MetricsPicker />}
        status={`${items.length} of ${model.itemIds.length} items${searchPending ? ' · searching…' : ''}`}
        statusPart="items-count"
        csv={
          <Button
            size="sm"
            variant="accent"
            icon={<Icon name="download" size={12} />}
            data-part="items-csv-btn"
            onPress={() => setCsv(true)}
            isDisabled={!items.length}
          >
            CSV
          </Button>
        }
        display={
          // S13: the run page's Display list (DisplayMenu): Text, Item fields; the run-only entries are not here
          <DisplayMenu
            text={{ value: textMode, onChange: onTextMode }}
            itemFields={{
              keys: metaKeys,
              hidden,
              onHiddenChange: (next) =>
                metaKeys.forEach((k) => {
                  if (next.includes(k) !== hidden.has(k)) onHidden(k, next.includes(k));
                }),
            }}
          />
        }
      />
      {csv ? <CsvDialog open onOpenChange={setCsv} /> : null}
    </>
  );
}
