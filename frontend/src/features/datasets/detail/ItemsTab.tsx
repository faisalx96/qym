/**
 * Dataset → Items tab (brief 07 §2.5): server-paged / sorted / searched table
 * with metric columns; private test sets show the locked state and never
 * request items.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type { Key } from 'react-aria-components';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  useDatasetItems,
  fetchMatchingItemIds,
  useDeleteItem,
  useMetadataFacets,
  type Dataset,
  type DatasetItem,
  type DatasetVersion,
} from '@/api/datasets';
import { ApiError } from '@/lib/http';
import { tableLoading, useDelayedPending } from '@/lib/pending';
import { textDirAttrs } from '@/lib/text';
import {
  ActionTile,
  Button,
  ClearFiltersButton,
  ConfirmDialog,
  DataTable,
  DropdownMenu,
  EmptyState,
  Icon,
  MultiSelect,
  promptPreview,
  ScoreValue,
  SearchField,
  Select,
  TagsCell,
  useToast,
  type Column,
  type RowAction,
  OnOffFlag,
} from '@/ui';
import { formatLatency, formatJson } from '../lib/itemValue';
import { cellPreviewText, type RowDensity } from '../lib/cellPreview';
import { menuLabel } from '../lib/batchCopy';
import { STATE_OPTIONS, stateCount, stateUrlValue, type StateFilter } from '../lib/itemState';
import {
  addMetaFilter,
  markScalarKeys,
  metaFiltersToParams,
  metaModesToParams,
  parseMetaFilters,
  type MetaFilter,
} from '../lib/metaFilter';
import type { BatchAction } from '@/api/datasets';
import type { BatchCriteria } from '../lib/batchCopy';
import { MetadataFilter } from './MetadataFilter';
import { metricDir } from '../lib/metricDir';
import { ITEM_PAGE_SIZES, datasetPath, itemSortKey, parseDatasetRoute, parseItemSort } from '../lib/route';
import styles from './ItemsTab.module.css';

export interface ItemsTabProps {
  slug: string;
  dataset: Dataset;
  version: DatasetVersion;
  readOnly: boolean;
  onAddItem: () => void;
  onImport: () => void;
  /** Optional multi-select (bulk actions) — provided by the editing model. */
  selection?: { selected: Set<Key>; onChange: (keys: Set<Key>) => void; mode?: 'multiple' | 'single' };
  /** Content of the selection bar (bulk delete etc.). */
  bulkActions?: ReactNode;
  /** Row activation (Enter / click on the row body). Defaults to opening the item page. */
  onOpenItem?: (item: DatasetItem) => void;
  /** Rows currently shown (for pane prev/next). */
  onRows?: (rows: DatasetItem[]) => void;
  /** Called after a single-row delete succeeds (the workspace closes a pane showing that item). */
  onDeleted?: (itemId: string) => void;
  /** Published version: opens the create-draft flow ("Create a draft to edit items"). */
  onCreateDraft?: () => void;
  /** "All matching" menu: open the batch dialog for the current criteria. */
  onBatch?: (action: BatchAction, criteria: BatchCriteria) => void;
  /**
   * The item open in the pane (cv4 E2): its row is the highlighted row and scrolls into view when the pane steps to
   * another item. The row actions stay while the pane is open (cv4 X8): the shared table folds the actions column
   * only when the columns past the end cover it, so no empty strip shows, and it shows one fold handle at a time.
   */
  activeKey?: string | null;
}

/** A double click on these does not open the item page (cv4 E3). */
const NO_OPEN_TARGET =
  'a, button, input, textarea, select, label, [role="button"], [role="checkbox"], [role="menuitem"], td[data-pseudo]';

export function ItemsTab({
  slug,
  dataset,
  version,
  readOnly,
  onAddItem,
  onImport,
  selection,
  bulkActions,
  onOpenItem,
  onRows,
  onDeleted,
  onCreateDraft,
  onBatch,
  activeKey = null,
}: ItemsTabProps) {
  const [params, setParams] = useSearchParams();
  const route = parseDatasetRoute(dataset.slug, params);
  const navigate = useNavigate();
  const toast = useToast();
  const [search, setSearch] = useState(route.search);
  const [deleting, setDeleting] = useState<DatasetItem | null>(null);
  const del = useDeleteItem(slug, dataset.slug, version.version);
  const isDraft = version.status === 'draft';
  const canEdit = isDraft && !readOnly;
  const visible = dataset.items_visible;
  const parsedMeta = useMemo(
    () => parseMetaFilters(route.meta, route.metaMode),
    [route.meta, route.metaMode],
  );
  // The facets (shared with the Metadata popover) mark scalar keys, whose several values read without "(any)".
  const facets = useMetadataFacets(
    slug,
    dataset.slug,
    version.version,
    parsedMeta.some((f) => f.values.length > 1),
  );
  const metaFilters = useMemo(
    () => markScalarKeys(parsedMeta, facets.data?.paths),
    [parsedMeta, facets.data],
  );
  const metaParams = useMemo(() => metaFiltersToParams(metaFilters), [metaFilters]);
  const metaModes = useMemo(() => metaModesToParams(metaFilters), [metaFilters]);

  // Debounced server search mirrored to ?search= (page reset).
  useEffect(() => {
    if (search === route.search) return;
    const t = setTimeout(() => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (search.trim()) next.set('search', search.trim());
          else next.delete('search');
          next.delete('page');
          return next;
        },
        { replace: true },
      );
    }, 200);
    return () => clearTimeout(t);
  }, [search, route.search, setParams]);

  const query = useDatasetItems(
    slug,
    dataset.slug,
    version.version,
    {
      limit: route.pageSize,
      offset: route.page * route.pageSize,
      search: route.search || undefined,
      sort: route.sort || undefined,
      label: route.label || undefined,
      state: route.state,
      meta: metaParams.length ? metaParams : undefined,
      meta_mode: metaModes.length ? metaModes : undefined,
    },
    visible,
  );
  const showSkeleton = useDelayedPending(query.isPending && visible);
  const items = useMemo(() => query.data?.items ?? [], [query.data]);
  const metrics = query.data?.metric_names ?? [];
  const directions = query.data?.metric_directions ?? {};
  useEffect(() => {
    onRows?.(items);
  }, [items, onRows]);

  // cv4 E2: the pane's row follows the pane. When the pane steps to another item, its row scrolls into view, and a
  // keyboard focus that was on the old row moves with it.
  const wrapRef = useRef<HTMLDivElement>(null);
  const shownKey = useRef<string | null>(null);
  useEffect(() => {
    if (!activeKey) {
      shownKey.current = null;
      return;
    }
    if (shownKey.current === activeKey) return;
    const host = wrapRef.current;
    const row = host?.querySelector<HTMLElement>(`tbody tr[data-row-key="${CSS.escape(activeKey)}"]`);
    if (!host || !row) return;
    shownKey.current = activeKey;
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      focused !== row &&
      host.contains(focused) &&
      focused.matches('tbody tr')
    )
      row.focus({ preventScroll: true });
    row.scrollIntoView?.({ block: 'nearest' });
  }, [activeKey, items]);

  // cv4 E3: a double click on a row opens the item page; a drag (a text selection) does not.
  const pressAt = useRef<{ x: number; y: number } | null>(null);
  const hasUserIds = useMemo(() => items.some((i) => i.item_id && !/^item-\d+$/.test(i.item_id)), [items]);
  const sort = parseItemSort(route.sort);

  // The selection is kept across searches, filters and pages (2026-12-10): the count names the selected rows that are
  // not on screen, and "Select all N" adds the matching items to it.
  const shownKeys = useMemo(() => new Set<Key>(items.map((i) => i.item_id)), [items]);
  const notShown = selection ? [...selection.selected].filter((k) => !shownKeys.has(k)).length : 0;
  const matchKey = JSON.stringify([
    dataset.slug,
    version.version,
    route.search,
    route.label,
    route.state,
    metaParams,
    metaModes,
  ]);
  const [allMatching, setAllMatching] = useState<{ key: string; ids: string[] } | null>(null);
  const allMatchingSelected =
    allMatching?.key === matchKey && allMatching.ids.every((id) => selection?.selected.has(id));

  async function selectAll() {
    if (!selection || !query.data) return;
    const key = matchKey;
    try {
      const ids = await fetchMatchingItemIds(
        slug,
        dataset.slug,
        version.version,
        {
          search: route.search || undefined,
          label: route.label || undefined,
          state: route.state,
          meta: metaParams.length ? metaParams : undefined,
          meta_mode: metaModes.length ? metaModes : undefined,
        },
        query.data.total,
      );
      selection.onChange(new Set<Key>([...selection.selected, ...ids]));
      setAllMatching({ key, ids });
    } catch {
      toast.show('Couldn’t select all matching items', { tone: 'error' });
    }
  }

  // QA1-29: after Add filter focus returns to the Metadata trigger.
  const pendingFocus = useRef<string | null>(null);
  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    const move = () => {
      const el = document.querySelector<HTMLElement>('[data-testid="metadata-filter"]');
      if (el && document.activeElement !== el) el.focus({ preventScroll: true });
    };
    // not cancelled by a re-render: the route object (and so metaFilters) is new on every render
    for (const delay of [0, 80, 200]) setTimeout(move, delay);
  }, [metaFilters]);

  function setMeta(next: MetaFilter[]) {
    pendingFocus.current = '';
    setParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        params.delete('meta');
        params.delete('meta_mode');
        for (const value of metaFiltersToParams(next)) params.append('meta', value);
        for (const value of metaModesToParams(next)) params.append('meta_mode', value);
        params.delete('page');
        return params;
      },
      { replace: true },
    );
  }

  function clearFilters() {
    setSearch('');
    setParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        for (const key of ['search', 'label', 'meta', 'meta_mode', 'state', 'page']) params.delete(key);
        return params;
      },
      { replace: true },
    );
  }

  function setQuery(updates: Record<string, string | null>) {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(updates)) {
          if (v === null) next.delete(k);
          else next.set(k, v);
        }
        return next;
      },
      { replace: true },
    );
  }

  const itemHref = (item: DatasetItem) => {
    const next = new URLSearchParams(params);
    next.set('item', item.item_id);
    next.delete('tab');
    next.delete('page');
    return `${datasetPath(slug, dataset.slug)}?${next.toString()}`;
  };

  const rowOf = (target: EventTarget | null): DatasetItem | undefined => {
    const el = target instanceof HTMLElement ? target : null;
    if (!el || el.closest(NO_OPEN_TARGET)) return undefined;
    const tr = el.closest<HTMLElement>('tbody tr[data-row-key]');
    if (!tr || !wrapRef.current?.contains(tr)) return undefined;
    return items.find((i) => i.item_id === tr.dataset.rowKey);
  };
  const openPageOnDoubleClick = (e: ReactMouseEvent) => {
    const item = rowOf(e.target);
    if (!item) return;
    const at = pressAt.current;
    if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) > 4) return;
    window.getSelection()?.removeAllRanges();
    navigate(itemHref(item));
  };

  if (!visible) {
    return (
      <EmptyState
        icon={<Icon name="lock" />}
        title="Private test set"
        body="Item contents are hidden from non-admins. Versions, runs and scores stay visible."
      />
    );
  }

  const noCriteria = !route.search && !route.label && metaFilters.length === 0;
  const filterCount =
    (route.search ? 1 : 0) + (route.label ? 1 : 0) + metaFilters.length + (route.state !== 'all' ? 1 : 0);
  const counts = query.data?.counts;
  if (
    query.data &&
    query.data.total === 0 &&
    noCriteria &&
    route.state === 'all' &&
    (counts?.all ?? 0) === 0
  ) {
    return (
      <div>
        {isDraft ? (
          <EmptyState
            title="This draft is empty"
            body="Add items one at a time or import a CSV / JSON / JSONL file."
            action={
              canEdit ? (
                <div className={styles.emptyActions}>
                  <Button icon={<Icon name="plus" size={12} />} variant="primary" onPress={onAddItem}>
                    Add item
                  </Button>
                  <Button variant="neutral" onPress={onImport}>
                    Import file
                  </Button>
                </div>
              ) : undefined
            }
          />
        ) : (
          <EmptyState title="This version has no items" />
        )}
      </div>
    );
  }

  const showIdColumn = hasUserIds || route.state !== 'active';
  const openItem = (item: DatasetItem) => (onOpenItem ?? ((i: DatasetItem) => navigate(itemHref(i))))(item);

  const columns: Column<DatasetItem>[] = [
    {
      id: 'index',
      header: '#',
      type: 'number',
      sort: 'index',
      width: 64,
      hideable: false,
      priority: 1,
      // Plain text: the whole row opens the pane, and the row's arrow opens the item page (C142).
      cell: (item) => (
        <span className={styles.indexText} data-item-link={item.item_id}>
          {item.index}
        </span>
      ),
    },
    ...(showIdColumn
      ? [
          {
            id: 'item_id',
            header: 'ID',
            type: 'id',
            sort: 'item_id',
            width: route.state !== 'active' ? 180 : 140,
            priority: 2,
            // cv4 E13: the item id is the row's primary text (green while the row is hovered or focused)
            cardTitle: true,
            cell: (item: DatasetItem) => (
              <span className={styles.idCell}>
                <span dir="ltr" data-row-primary="">
                  {item.item_id}
                </span>
                {item.state === 'disabled' ? <OnOffFlag on={false} off="disabled" /> : null}
              </span>
            ),
          } satisfies Column<DatasetItem>,
        ]
      : []),
    {
      id: 'input',
      header: 'Input',
      sort: 'input',
      flex: true,
      minWidth: 220,
      priority: 1,
      // the shared table clamps the text to the lines of the density (cv4 X6)
      wrap: true,
      // without an id column the input is the row's primary text (cv4 E13)
      cardTitle: !showIdColumn,
      cell: (item, ctx) => <Preview value={item.input} density={ctx.density} primary={!showIdColumn} />,
    },
    {
      id: 'expected',
      header: 'Expected',
      sort: 'expected',
      flex: true,
      minWidth: 180,
      priority: 2,
      wrap: true,
      cell: (item, ctx) => <Preview value={item.expected_output} density={ctx.density} />,
    },
    {
      id: 'metadata',
      header: 'Metadata',
      sort: 'metadata',
      width: 180,
      priority: 3,
      cell: (item) => <Preview value={item.metadata} mono />,
    },
    {
      id: 'labels',
      header: 'Labels',
      type: 'tags',
      width: 160,
      priority: 3,
      defaultHidden: true,
      cell: (item) => <TagsCell tags={item.labels ?? []} />,
    },
    {
      id: 'runs',
      header: 'Runs',
      type: 'number',
      sort: 'runs',
      width: 70,
      priority: 3,
      cell: (item) => item.run_count ?? item.result_summary?.run_count ?? 0,
    },
    ...metrics.map((m): Column<DatasetItem> => ({
      id: `metric:${m}`,
      header: m,
      group: 'Metrics',
      type: 'score',
      sort: `metric:${m}`,
      width: 130,
      align: 'center',
      priority: 2,
      cell: (item) => (
        <ScoreValue
          value={item.result_summary?.metrics?.[m]?.avg ?? null}
          type="score"
          direction={metricDir(directions[m])}
          variant="plain"
        />
      ),
    })),
    {
      id: 'latency',
      header: 'Latency',
      type: 'duration',
      sort: 'latency',
      width: 90,
      priority: 3,
      cell: (item) => formatLatency(item.result_summary?.avg_latency_ms),
    },
    {
      id: 'edits',
      header: 'Edits',
      type: 'number',
      sort: 'edits',
      width: 70,
      defaultHidden: true,
      cell: (item) => item.edit_count ?? 0,
    },
  ];

  // Copy as JSON lives in the item pane (feedback 17 Nov D2): a row shows an action only where there is a real one,
  // Delete on a draft. A published version has no row actions, so the table has no actions column.
  const rowActions = (): RowAction<DatasetItem>[] =>
    canEdit
      ? [
          {
            id: 'delete',
            label: 'Delete item',
            danger: true,
            onPress: (it: DatasetItem) => setDeleting(it),
          },
        ]
      : [];

  // While the first page loads with no search or filter, the version already says how many items the list holds: the
  // skeleton draws that many rows (up to the page size) and the footer counts them, so nothing moves on arrival.
  const knownTotal = noCriteria
    ? route.state === 'all'
      ? version.item_count
      : route.state === 'disabled'
        ? (version.disabled_count ?? 0)
        : version.item_count - (version.disabled_count ?? 0)
    : null;
  const total = query.data?.total ?? knownTotal ?? 0;
  const pendingRows =
    knownTotal === null
      ? undefined
      : Math.max(1, Math.min(route.pageSize, knownTotal - route.page * route.pageSize));
  const pageCount = Math.max(1, Math.ceil(total / route.pageSize));
  const filtered = !noCriteria;
  const canBatch = canEdit && !noCriteria && onBatch;
  const criteria: BatchCriteria = {
    search: route.search || undefined,
    label: route.label || undefined,
    meta: metaFilters,
  };
  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- a double click on a row opens the item page (cv4 E3); the keyboard path is Enter, then the pane's Open page
    <div
      ref={wrapRef}
      className={styles.wrap}
      data-items-tab
      aria-busy={query.isFetching || undefined}
      onPointerDownCapture={(e) => {
        pressAt.current = { x: e.clientX, y: e.clientY };
      }}
      onMouseDown={(e) => {
        // the second press of a double click opens the page: it must not also select a word
        if (e.detail > 1 && rowOf(e.target)) e.preventDefault();
      }}
      onDoubleClick={openPageOnDoubleClick}
    >
      <DataTable<DatasetItem>
        aria-label={`Items in ${version.version}`}
        storageKey="datasets.items.v3"
        groupBand={false}
        // cv4 E1: regular (two lines of item text) is the default, the look before the densities were told apart
        density="regular"
        rows={items}
        rowKey={(i) => i.item_id}
        columns={columns}
        sort={sort}
        onSortChange={(s) => setQuery({ sort: s ? itemSortKey(s.key, s.direction) : null, page: null })}
        onRowOpen={openItem}
        rowActions={rowActions}
        // cv4 E2, X7: with the pane open, the highlighted row is the pane's item, not the row clicked or focused last
        activeKey={activeKey}
        // on/off state (§3.3): a disabled item's row reads quieter; its Disabled flag sits after the ID
        rowState={(item) => (item.state === 'disabled' ? 'off' : undefined)}
        selection={
          selection
            ? {
                ...selection,
                notShown,
                selectAllMatching:
                  total > items.length && !allMatchingSelected
                    ? { total, noun: 'items', onSelectAll: () => void selectAll() }
                    : undefined,
              }
            : undefined
        }
        bulkActions={bulkActions}
        loading={tableLoading(query.isPending && visible, showSkeleton)}
        skeletonRows={pendingRows}
        refreshing={query.isFetching && query.isPlaceholderData}
        error={query.isError ? query.error : undefined}
        errorTitle="Couldn’t load items"
        onRetry={() => void query.refetch()}
        isFiltered={filtered}
        empty={
          query.data ? (
            route.state === 'disabled' ? (
              <EmptyState
                compact
                title="No disabled items"
                body="Items you disable in a draft appear here."
              />
            ) : (
              <EmptyState compact title="No items" />
            )
          ) : undefined
        }
        filteredEmpty={
          <EmptyState
            compact
            title={route.search ? `No items match “${route.search}”` : 'No items match these filters'}
          />
        }
        className={styles.table}
      >
        {/* The selection actions take a line of their own above the search and filters, which stay usable (2026-12-10) */}
        <DataTable.Toolbar
          search={
            <SearchField
              label="Search items"
              hideLabel
              placeholder="Search items"
              value={search}
              onChange={setSearch}
              width="var(--search-width)"
              shortcut="/"
              data-testid="items-search"
            />
          }
          rows={
            <div className={styles.filterRow} role="group" aria-label="Item filters">
              <span data-testid="items-state">
                <MultiSelect
                  label="State"
                  triggerVariant="bar"
                  emptyMeansAll
                  items={STATE_OPTIONS.map((o) => ({
                    key: o.id,
                    label: o.label,
                    count: stateCount(counts, o.id),
                  }))}
                  value={route.state === 'all' ? new Set<Key>() : new Set<Key>([route.state])}
                  onChange={(next) => {
                    const state: StateFilter = next.size === 1 ? ([...next][0] as StateFilter) : 'all';
                    setQuery({ state: stateUrlValue(state) ?? null, page: null });
                  }}
                />
              </span>
              <Select
                label="Label"
                hideLabel
                triggerVariant="bar"
                items={[{ key: '', label: 'All' }, ...version.labels.map((l) => ({ key: l, label: l }))]}
                value={route.label}
                onChange={(key) => {
                  setQuery({ label: key ? String(key) : null, page: null });
                }}
              />
              <MetadataFilter
                slug={slug}
                datasetRef={dataset.slug}
                version={version.version}
                filters={metaFilters}
                onAdd={(f) => setMeta(addMetaFilter(metaFilters, f))}
              />
              <ClearFiltersButton count={filterCount} onClear={clearFilters} />
            </div>
          }
          trailing={
            <>
              {!readOnly && !noCriteria && !isDraft && onCreateDraft ? (
                <Button
                  variant="neutral"
                  size="sm"
                  onPress={onCreateDraft}
                  data-testid="batch-published-entry"
                >
                  Create a draft to edit items
                </Button>
              ) : null}
              {canBatch ? (
                <DropdownMenu
                  label="Actions on all matching items"
                  trigger={
                    // cv5 Z1: a menu of actions reads as the header's "⋯ Actions" button, no chevron
                    <Button
                      variant="neutral"
                      size="sm"
                      icon={<Icon name="more" size={12} />}
                      data-testid="all-matching"
                    >
                      All matching
                    </Button>
                  }
                  items={[
                    {
                      id: 'disable',
                      label: menuLabel('disable', counts?.active ?? 0),
                      icon: <ActionTile icon="ban" />,
                      disabled: !counts?.active,
                    },
                    {
                      id: 'enable',
                      label: menuLabel('enable', counts?.disabled ?? 0),
                      icon: <ActionTile icon="check" />,
                      disabled: !counts?.disabled,
                    },
                    {
                      id: 'delete',
                      label: menuLabel('delete', counts?.all ?? 0),
                      icon: <ActionTile icon="trash" tone="danger" />,
                      tone: 'danger',
                      separatorBefore: true,
                      disabled: !counts?.all,
                    },
                  ]}
                  onAction={(id) => onBatch(id as BatchAction, criteria)}
                />
              ) : null}
            </>
          }
        />
        {/* Add item and Import live in the dataset header only (C116) */}
        <DataTable.Footer
          filterNote={
            query.data && (!noCriteria || route.state === 'disabled') && total < version.item_count
              ? `Filtered from ${version.item_count} items`
              : undefined
          }
          pagination={{
            total,
            page: route.page + 1,
            pageCount,
            pageSize: route.pageSize,
            pageSizeOptions: ITEM_PAGE_SIZES,
            noun: 'items',
            onPageChange: (p) => setQuery({ page: p <= 1 ? null : String(p - 1) }),
            onPageSizeChange: (s) => setQuery({ size: s === 50 ? null : String(s), page: null }),
          }}
        />
      </DataTable>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete item ${deleting?.item_id ?? ''}?`}
        description="The item is removed from this draft. Published versions keep their copy."
        confirmLabel="Delete item"
        tone="danger"
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await del.mutateAsync(deleting.item_id);
            toast.show(`Item ${deleting.item_id} deleted`, { tone: 'success' });
            onDeleted?.(deleting.item_id);
            setDeleting(null);
          } catch (e) {
            toast.show(e instanceof ApiError ? e.detail || e.message : 'Delete failed', { tone: 'error' });
            throw e;
          }
        }}
      />
    </div>
  );
}

/**
 * A cell preview: item text in the sans face; `mono` for JSON such as metadata (C153). Arabic text flows RTL. Hovering
 * for 700 ms shows the full value. With `density` (a wrapping table column) the text wraps; the shared table clamps it
 * to the lines of that density (cv4 E1, X6).
 */
export function Preview({
  value,
  density,
  mono,
  primary,
}: {
  value: unknown;
  density?: RowDensity;
  mono?: boolean;
  /** The row's primary text (cv4 E13). */
  primary?: boolean;
}) {
  const text = density ? cellPreviewText(value, density) : promptPreview(value);
  const dir = textDirAttrs(text);
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const hide = () => {
    window.clearTimeout(timer.current);
    setTip(null);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <span
      className={density ? styles.previewWrap : styles.preview}
      data-mono={mono ? '' : undefined}
      data-density={density}
      data-row-primary={primary ? '' : undefined}
      {...dir}
      onMouseEnter={(e) => {
        if (!text) return;
        const r = e.currentTarget.getBoundingClientRect();
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setTip({ x: r.left, y: r.bottom + 4 }), 700);
      }}
      onMouseLeave={hide}
    >
      {text || <span className={styles.empty}>—</span>}
      {tip
        ? createPortal(
            <div
              className={styles.hoverTip}
              role="tooltip"
              style={{
                left: Math.max(8, Math.min(tip.x, window.innerWidth - 488)),
                top: Math.min(tip.y, window.innerHeight - 248),
              }}
              {...dir}
              data-cell-popover
            >
              {typeof value === 'string' ? value : formatJson(value)}
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}
