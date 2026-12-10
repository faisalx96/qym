/**
 * The item table on the shared DataTable: windowed rows on the shell scroller (virtualized), sortable headers, the
 * `?item=` deep link landing, pagination that keeps the `page` param. A row opens its item in the pane at the side
 * (ItemPane): a click, Enter or Space on the row; the item in the pane is the table's current row (`activeKey`, cv4 X7).
 * Review group R2: no Reason column (C017); scores are centred numbers with no bar in 120px columns, plain green or
 * red where the metric has a pass threshold (C149, C220); Status is a StateTag (an item result), or for a repeat
 * item in the all-passes view the strip of its passes with no word (r27, D7b: PassStrip); the open-trace
 * action is a green tile with the trace glyph in a normal last column (C230); one header line, no group band (C253).
 */
import { useMemo, useRef, useState } from 'react';
import { useShellScroller, useStickyOffset } from '../../hooks/useScrollMargin';
import {
  DataTable,
  DatasetTag,
  IconButton,
  promptPreview,
  ScoreValue,
  Skeleton,
  StateTag,
  Tooltip,
  type Column,
  type SortState,
} from '@/ui';
import { readLocal, writeLocal } from '@/lib/storage';
import { textDirAttrs } from '@/lib/text';
import { metricPassesFor, rowPassesFor, type FilteredItem, type SortBy } from '../../lib/filterRules';
import { metricHasPassThreshold } from '../../lib/runModel';
import { latencyLabel, metricCell, rowStatus } from '../../lib/rowDisplay';
import { useRunPage } from '../../RunContext';
import { verdictTone } from '../../lib/verdictMark';
import { showsPassStrip } from '../../lib/passStrip';
import { PassStrip } from './PassStrip';
import type { Row } from '../../types';
import { defaultPageSize } from '../../lib/itemsPaging';
import { isUnionRun } from '../../lib/heroModel';
import { datasetKeyParts, rowDatasetKey, rowRawItemId } from '../../lib/datasetFilter';
import { useItemsUi } from './ItemsUi';
import styles from './ItemsTable.module.css';

const PAGE_SIZE_KEY = 'qym:run-page-size';
const PAGE_SIZES = [20, 50, 100, 500];

function usePageSize(total: number): [number, (n: number) => void] {
  const [chosen, setChosen] = useState<number | null>(() => {
    const n = Number(readLocal(PAGE_SIZE_KEY));
    return PAGE_SIZES.includes(n) ? n : null;
  });
  return [
    chosen ?? defaultPageSize(total),
    (n) => {
      writeLocal(PAGE_SIZE_KEY, String(n));
      setChosen(n);
    },
  ];
}

function sortState(sort: SortBy): SortState {
  if (sort === 'index') return { key: 'index', direction: 'asc' };
  const [key, direction] = sort.split('_') as ['score' | 'latency', 'asc' | 'desc'];
  return { key, direction };
}

export interface ItemsTableProps {
  items: FilteredItem[];
  page: number;
  onPage: (page: number) => void;
  onSort: (sort: SortBy) => void;
  sort: SortBy;
  sectionRef: React.RefObject<HTMLElement | null>;
}

export function ItemsTable({ items, page, onPage, onSort, sort, sectionRef }: ItemsTableProps) {
  const { api, model, payload, hasGroup } = useRunPage();
  const textLoaded = hasGroup('text');
  const ui = useItemsUi();
  const { ctx, selectedMetric } = api;
  const [pageSize, setPageSize] = usePageSize(items.length);
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(Math.max(1, page), pageCount);
  const pageItems = useMemo(
    () => items.slice((current - 1) * pageSize, current * pageSize),
    [items, current, pageSize],
  );
  const scroller = useShellScroller();
  const wrapRef = useRef<HTMLDivElement>(null);
  const stickyOffset = useStickyOffset();

  // The analysis metric leads, so it is on screen when the sidebar narrows the table.
  const orderedMetrics = [...model.metricNames].sort(
    (a, b) => Number(b === selectedMetric) - Number(a === selectedMetric),
  );

  const hasTraces = pageItems.some((it) => it.row.trace_id);
  // the item opened last is the one the pane shows
  const openId = [...ui.expanded].pop() ?? null;
  const union = isUnionRun(payload.run);
  const strip = showsPassStrip(ctx);
  const columns: Column<FilteredItem>[] = [
    {
      id: 'index',
      header: '#',
      hint: 'Item number (click to restore the original order)',
      type: 'number',
      width: 64,
      // feedback 17 Nov D3: the # column scrolls with the row; only an identity column may pin
      hideable: false,
      sort: { key: 'index', first: 'asc' },
      priority: 1,
      cardTitle: true,
      cell: (it) => <span title={`ID: ${it.row.item_id}`}>#{it.row.index + 1}</span>,
    },
    ...(union
      ? ([
          {
            id: 'dataset',
            header: 'Dataset',
            width: 224,
            priority: 1,
            cell: ({ row }) => {
              const key = rowDatasetKey(row);
              if (!key) return <span aria-hidden="true">—</span>;
              const { name, version } = datasetKeyParts(key);
              return <DatasetTag name={name} version={version} />;
            },
          },
          {
            id: 'item',
            header: 'Item',
            width: 96,
            priority: 2,
            mono: true,
            cell: ({ row }) => <span title={`ID: ${row.item_id}`}>{rowRawItemId(row)}</span>,
          },
        ] satisfies Column<FilteredItem>[])
      : []),
    {
      id: 'status',
      header: 'Status',
      width: 110,
      priority: 1,
      // r27 (D7b): a repeat run's all-passes view shows the strip of the item's passes and no word; one pass (a
      // single-pass run, or ?pass=N) keeps its status tag. Both start at the cell's start edge.
      cell: ({ row }) => {
        if (strip) return <PassStrip ctx={ctx} row={row} metric={selectedMetric} />;
        const status = rowStatus(ctx, row, selectedMetric);
        return (
          <StateTag tone={verdictTone(status.kind)} title={status.title || undefined}>
            {status.label}
          </StateTag>
        );
      },
    },
    {
      id: 'input',
      header: 'Input',
      flex: true,
      minWidth: 220,
      wrap: true,
      priority: 1,
      cell: ({ row }) => {
        const title = row.input_full ?? row.input ?? row.input_preview ?? '';
        const text = promptPreview(title);
        // the item texts are a later row group: a bone holds the place until it arrives
        if (!text && !textLoaded) return <Skeleton kind="value" width="70%" label="Loading input" />;
        return (
          <span title={typeof title === 'string' ? title : JSON.stringify(title)} {...textDirAttrs(text)}>
            {text || '—'}
          </span>
        );
      },
    },
    ...orderedMetrics.map(
      (m, i) =>
        ({
          id: `metric:${m}`,
          header: m,
          group: 'Metrics',
          type: 'score' as const,
          align: 'center' as const,
          width: 120,
          priority: (m === selectedMetric || i === 0 ? 2 : 3) as 2 | 3,
          sort: m === selectedMetric ? { key: 'score', first: 'desc' as const } : undefined,
          cell: ({ row }: FilteredItem) => {
            const cell = metricCell(ctx, row, m);
            // a value with partial pass errors is judged as its status is (lower is better: an error fails it)
            const passes =
              metricHasPassThreshold(model, m) && cell.value !== null && !cell.error
                ? cell.marker
                  ? rowPassesFor(ctx, m, { score: cell.value, isError: true })
                  : metricPassesFor(ctx, m, cell.value)
                : null;
            return (
              <ScoreValue
                variant="plain"
                value={cell.value}
                type={cell.type}
                direction={cell.direction}
                error={cell.error}
                marker={cell.marker}
                text={cell.text}
                verdict={passes === null ? null : passes ? 'pass' : 'fail'}
              />
            );
          },
        }) satisfies Column<FilteredItem>,
    ),
    {
      id: 'latency',
      header: 'Latency',
      group: 'System',
      type: 'duration',
      width: 110,
      sort: { key: 'latency', first: 'desc' },
      priority: 2,
      cell: ({ row }) => {
        const retries = row.retry_count ?? 0;
        return (
          <span data-cell="latency">
            {latencyLabel(row.latency_ms)}
            {retries > 0 ? (
              <span className={styles.retry} title={`${retries} retr${retries === 1 ? 'y' : 'ies'}`}>
                {' '}
                ↻{retries}
              </span>
            ) : null}
          </span>
        );
      },
    },
    ...(hasTraces
      ? [
          {
            id: 'trace',
            header: 'Trace',
            hideLabel: true,
            width: 48,
            // feedback 17 Nov D3 (replaces cv4 Y17): an actions column never pins; it scrolls with the row
            align: 'center',
            resizable: false,
            hideable: false,
            cell: ({ row }) =>
              row.trace_id ? (
                <Tooltip content="Open trace">
                  <IconButton
                    label={`Open trace of item #${row.index + 1}`}
                    icon="trace"
                    tile
                    onPress={() => ui.openTrace(row.item_id, ctx.model.viewPass)}
                    data-trace-button
                  />
                </Tooltip>
              ) : (
                <span className={styles.noTrace} aria-hidden="true">
                  –
                </span>
              ),
          } satisfies Column<FilteredItem>,
        ]
      : []),
  ];

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- keys of a focused row: Space, Escape (C231)
    <div
      className={styles.wrap}
      ref={wrapRef}
      // the block a view change holds in place when the control pressed is in the stuck filter bar (viewAnchor)
      data-view-anchor=""
      onKeyDown={(e) => {
        const tr = e.target as HTMLElement;
        if (e.defaultPrevented || tr.tagName !== 'TR') return;
        const id = tr.dataset.itemId;
        if (!id) return;
        if (e.key === ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) {
          // the row opens its item as a button does: Space as well as Enter (the table has no row selection)
          e.preventDefault();
          ui.toggleExpanded(id);
          return;
        }
        // C231: Escape with focus on an open item's row closes the item (and drops ?item); focus stays on the row
        if (e.key !== 'Escape' || !ui.expanded.has(id)) return;
        e.preventDefault();
        ui.toggleExpanded(id, false);
      }}
    >
      <DataTable<FilteredItem>
        aria-label="Items"
        storageKey="run.items.v3"
        groupBand={false}
        columns={columns}
        rows={pageItems}
        rowKey={(it) => it.row.item_id}
        density="regular"
        densityLocked
        stripe="report"
        responsive="cards"
        empty="No items match these filters"
        sort={sortState(sort)}
        allowUnsorted
        onSortChange={(s) => {
          if (!s || s.key === 'index') onSort('index');
          else onSort(`${s.key}_${s.direction}` as SortBy);
        }}
        // a row opens its item in the pane at the side (ItemPane); the same row closes it. No row expands in place,
        // so the table has no chevron column. The item in the pane is the current row: the focused-row tone and
        // aria-current, as the dataset items table (cv4 X7). The # column is the row's primary text (cv4 F4).
        onRowOpen={(it) => ui.toggleExpanded(it.row.item_id)}
        rowOpenNow
        activeKey={openId}
        rowState={(it) => (rowStatus(ctx, it.row, selectedMetric).kind === 'error' ? 'error' : undefined)}
        rowProps={(it) => ({
          'data-item-id': it.row.item_id,
          'data-open': ui.expanded.has(it.row.item_id) ? 'true' : undefined,
          'data-highlight': ui.highlight === it.row.item_id ? 'true' : undefined,
          'data-status': rowStatus(ctx, it.row, selectedMetric).kind,
        })}
        rowClassName={(it) => (ui.highlight === it.row.item_id ? styles.highlight : undefined)}
        // Stress round: about 1,250 px of rows past each edge, so a fast wheel or a scrollbar drag does not show blank rows
        virtualize={{
          estimateRowHeight: 52,
          overscan: 24,
          scrollParent: scroller,
          scrollPaddingStart: stickyOffset,
        }}
        scrollToKey={ui.scrollTarget}
        onScrolledToKey={ui.clearScroll}
      >
        <DataTable.Footer
          // D11 B: the list count is the footer's (no count in the toolbar, DESIGN_LANGUAGE list toolbars)
          filterNote={
            items.length < payload.snapshot.rows.length
              ? `Filtered from ${payload.snapshot.rows.length.toLocaleString('en-US')} items`
              : undefined
          }
          pagination={{
            total: items.length,
            page: current,
            pageSize,
            noun: 'items',
            pageSizeOptions: PAGE_SIZES,
            onPageChange: onPage,
            onPageSizeChange: (n) => {
              setPageSize(n);
              onPage(1);
            },
            scrollTarget: sectionRef,
          }}
        />
      </DataTable>
    </div>
  );
}

export { PAGE_SIZES };
export type { Row };
