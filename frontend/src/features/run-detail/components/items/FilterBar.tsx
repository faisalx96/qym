/**
 * The run page's Items bar: the shared ItemsToolbar (D11 B) with the run's state: search · Show (All / Pass / Fail /
 * Errors) · Dataset (a union run) · Quick filters | Sort · Display · CSV (the `end` slot). The list count is the table
 * footer's (DESIGN_LANGUAGE, list toolbars). The page metric, its Pass if threshold, the Filters rules and Clear live in
 * the sticky nav only (C039, C154). The active filter chips live in the page's ScopeBar only (S11, round 27).
 */
import { type ReactNode } from 'react';
import { useSyncedInput } from '../../hooks/useSynced';
import { Select } from '@/ui';
import { type TextMode } from '@/lib/text';
import { SORT_VALUES, type ItemShow, type SortBy } from '../../lib/filterRules';
import { useRunPage } from '../../RunContext';
import { datasetKey, datasetKeyLabel } from '../../lib/datasetFilter';
import { isUnionRun } from '../../lib/heroModel';
import { useQuickFiltersToggle } from '../quickFiltersToggle';
import { ItemsToolbar } from './ItemsToolbar';
import { DisplayMenu } from './DisplayMenu';
import styles from './FilterBar.module.css';

const SORT_LABELS: Record<SortBy, string> = {
  index: 'Index',
  score_asc: 'Score ↑',
  score_desc: 'Score ↓',
  latency_asc: 'Latency ↑',
  latency_desc: 'Latency ↓',
};

const SHOW_OPTIONS: Array<{ value: ItemShow; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'passed', label: 'Pass' },
  { value: 'failed', label: 'Fail' },
  { value: 'errors', label: 'Errors' },
];

const ALL_DATASETS = '__all__';

export interface DisplayState {
  textMode: TextMode;
  onTextMode: (m: TextMode) => void;
}

export function FilterBar({ display, end }: { display: DisplayState; end?: ReactNode }) {
  const { api, model, items, payload } = useRunPage();
  const { view } = api;
  const quick = useQuickFiltersToggle();
  const [query, setQuery] = useSyncedInput(view.q, (q) => api.setView({ q }), 250);

  // A union run: the Dataset select lists each source dataset with its item count (QC-U22).
  const union = isUnionRun(payload.run);
  const datasetItems = union
    ? [
        { key: ALL_DATASETS, label: 'All datasets', count: null as number | null },
        ...(payload.run.datasets ?? []).map((e) => {
          const key = datasetKey(e.dataset, e.version);
          return { key, label: datasetKeyLabel(key), count: e.items };
        }),
      ]
    : [];

  return (
    <ItemsToolbar<ItemShow, SortBy>
      search={{
        label: 'Search inputs and outputs',
        placeholder: 'Search inputs / outputs',
        value: query,
        onChange: setQuery,
      }}
      outcome={{ options: SHOW_OPTIONS, value: view.show, onChange: (show) => api.setView({ show }) }}
      quickFilters={{ open: quick.open, onToggle: quick.toggle }}
      sort={{
        options: (['index', ...SORT_VALUES] as SortBy[]).map((v) => ({ value: v, label: SORT_LABELS[v] })),
        value: view.sort,
        onChange: (sort) => api.setView({ sort }),
      }}
      csv={end}
      status={
        union
          ? `${items.length.toLocaleString('en-US')} items`
          : `${items.length.toLocaleString('en-US')} of ${payload.snapshot.rows.length.toLocaleString('en-US')} items`
      }
      statusTestId="items-count"
      filters={
        datasetItems.length > 1 ? (
          <span data-testid="dataset-filter">
            <Select
              label="Dataset"
              items={datasetItems}
              value={view.dataset ?? ALL_DATASETS}
              onChange={(k) => k && api.setView({ dataset: String(k) === ALL_DATASETS ? null : String(k) })}
              width="max-content"
              renderValue={(item) => item.label}
              renderItem={(item) => (
                <>
                  {item.label}
                  {item.count != null ? (
                    <span className={styles.optionCount}>{item.count.toLocaleString('en-US')}</span>
                  ) : null}
                </>
              )}
            />
          </span>
        ) : null
      }
      display={
        // S13: the one Display list of both pages (DisplayMenu): Text, Item fields, then the run-only Layout, Metric fields
        <DisplayMenu
          text={{ value: display.textMode, onChange: display.onTextMode }}
          itemFields={{
            keys: model.allMetadataKeys,
            hidden: new Set(view.hideFields),
            onHiddenChange: (hideFields) => api.setView({ hideFields }),
          }}
          layout={
            model.samples > 1
              ? {
                  options: [
                    { value: 'cards', label: 'Cards' },
                    { value: 'heatmap', label: 'Heatmap' },
                  ],
                  value: view.view,
                  onChange: (v) => api.setView({ view: v === 'heatmap' ? 'heatmap' : 'cards' }),
                }
              : undefined
          }
          metricFields={{
            keys: model.allMetricMetaKeys,
            hidden: new Set(view.hideMetricFields),
            onHiddenChange: (hideMetricFields) => api.setView({ hideMetricFields }),
          }}
        />
      }
    />
  );
}
