/**
 * The aligned item list (round 18, owner note 8): the run page's items table (DataTable: the # column, the Input
 * column, report stripes, the row ladder, the footer pager) with a set of columns for each shown metric and, in it, a
 * column for each compared run. Round 21: no group band; each head is the metric's name over the run's letter tile, and
 * a quiet start line opens each set after the first. A score reads as on the run page (`ScoreValue
 * plain`): green or red where the metric has a pass threshold, else the band colour; "Error" or the ⚠ marker in the
 * error tone. A run's cell also marks its change against the baseline on that item: ▲ better, ▼ worse, nothing when
 * equal; its tooltip gives the amount. A row opens its item in the pane at the side (ComparePane); the item in the
 * pane is the table's current row (`activeKey`).
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { DataTable, promptPreview, ScoreValue, type Column } from '@/ui';
import { keepInPlace, scrollParentOf } from '@/lib/keepInPlace';
import { readLocal, writeLocal } from '@/lib/storage';
import { textDirAttrs } from '@/lib/text';
import { rowMetricPasses } from '@/lib/metrics';
import { useCompare } from '../../CompareContext';
import { cellVerdict, columnCellFor, pillState } from '../../lib/rowCells';
import { chipDelta, deltaKind, type MetricColumn } from '../../lib/baseline';
import type { FilteredItem } from '../../lib/filters';
import { metricCtx, type MetricCtx } from '../../lib/scoring';
import { RunTag } from '../RunTag';
import { ComparePaneHost } from './pane/ComparePane';
import { useItemsUi } from './ItemsUi';
import styles from './ItemList.module.css';

export const PAGE_SIZE = 20;
export const PAGE_SIZES = [PAGE_SIZE, 50, 100, 500];
const PAGE_SIZE_KEY = 'qym:compare-page-size';

/** Items on one page of the list. The reader's choice stays for the next visit. */
export function usePageSize(): [number, (n: number) => void] {
  const [size, setSize] = useState(() => {
    const n = Number(readLocal(PAGE_SIZE_KEY));
    return PAGE_SIZES.includes(n) ? n : PAGE_SIZE;
  });
  return [
    size,
    (n) => {
      writeLocal(PAGE_SIZE_KEY, String(n));
      setSize(n);
    },
  ];
}

const WORD = { pass: 'Pass', fail: 'Fail', error: 'Error', none: 'No score' } as const;

/** A score column is 104px (a value with its change glyph fits, so 6 runs x 2 metrics stay as wide as before); a
 * long metric name widens it a little, so the head shows the whole name, then truncates it (the full name stays in
 * the head's tooltip). */
const SCORE_W = 104;
const SCORE_W_MAX = 136;
export function metricColumnWidth(metric: string): number {
  // the head's text is the table head recipe (11px uppercase, tracked): about 8px a character plus the cell padding
  return Math.min(SCORE_W_MAX, Math.max(SCORE_W, Math.ceil(metric.length * 8 + 16)));
}

/**
 * The head of one metric column: the metric's name, then the run's letter tile under it (the key above the table
 * names the runs). It is one cell of the table's ordinary header row, centred over the centred values; there is no
 * band over a metric's set of columns. The accessible name of the head is the column's `label`.
 */
function MetricHead({
  index,
  metric,
  title,
  setStart,
}: {
  index: number;
  metric: string;
  title: string;
  setStart: boolean;
}) {
  return (
    <span
      className={styles.colHead}
      data-part="metric-head"
      data-set-start={setStart ? '' : undefined}
      title={title}
    >
      <span className={styles.colName} data-part="metric-head-name">
        {metric}
      </span>
      <RunTag index={index} showName={false} title={title} />
    </span>
  );
}

/**
 * One compare column's score for one item on one metric, as the run page's items table shows it, plus its change
 * mark against the baseline column. A repeat run's "Run average" column averages the item's passes.
 */
function ScoreCell({
  item,
  col,
  metric,
  mctx,
  setStart,
}: {
  item: FilteredItem;
  col: MetricColumn;
  metric: string;
  mctx: MetricCtx;
  /** The first column of a metric's set (after the first set): its cell draws the set's start line. */
  setStart: boolean;
}) {
  const start = setStart ? '' : undefined;
  const { model, baseline } = useCompare();
  const cell = columnCellFor(model, col.runIdxs, item.rows, metric);
  if (!cell)
    return (
      <span
        className={styles.cell}
        data-part="item-score-chip"
        data-state="none"
        data-set-start={start}
        title={`${col.title} · ${metric}: no score`}
      >
        <ScoreValue variant="plain" value={null} text="—" />
      </span>
    );
  const verdict = cellVerdict(model, mctx, cell);
  const judged =
    cell.value === null
      ? null
      : rowMetricPasses(
          { score: cell.value, isError: !!cell.marker },
          mctx.threshold,
          mctx.direction,
          mctx.isBoolean,
        );
  const state = cell.error ? 'error' : judged === null ? 'none' : judged ? 'pass' : 'fail';
  const isBase = col.key === baseline.key;
  const baseCell = isBase ? null : columnCellFor(model, baseline.runIdxs, item.rows, metric);
  const paired =
    !!baseCell && cell.value !== null && baseCell.value !== null && !cell.error && !baseCell.error;
  const diff = paired ? cell.value! - baseCell.value! : 0;
  const move = paired ? deltaKind(diff, cell.direction) : null;
  const amount = paired ? chipDelta(diff, cell.type) : '';
  const moveWord =
    move === 'improved'
      ? `, better than the baseline (${amount})`
      : move === 'regressed'
        ? `, worse than the baseline (${amount})`
        : move === 'same'
          ? ', same as the baseline'
          : '';
  const said = cell.error ? 'Error' : `${cell.text}${verdict ? ` (${WORD[verdict]})` : ''}`;
  return (
    <span
      className={styles.cell}
      data-part="item-score-chip"
      data-state={state}
      data-set-start={start}
      data-baseline={isBase ? '' : undefined}
      data-move={move ?? undefined}
      title={`${col.title} · ${metric}: ${said}${cell.marker ? ` (${cell.marker.label})` : ''}${isBase ? ' (baseline)' : moveWord}`}
    >
      <ScoreValue
        variant="plain"
        value={cell.value}
        type={cell.type}
        direction={cell.direction}
        error={cell.error}
        marker={cell.marker}
        text={cell.text}
        verdict={verdict}
      />
      {move === 'improved' || move === 'regressed' ? (
        <span className={styles.move} data-move={move} data-part="item-chip-delta">
          {amount.slice(0, 1)}
          <span className={styles.srOnly}>{amount.slice(1)}</span>
        </span>
      ) : null}
    </span>
  );
}

export function ItemList() {
  const { model, items, c, ctx, columns: runColumns } = useCompare();
  const ui = useItemsUi();
  const page = c.view.page;
  const [pageSize, setPageSize] = usePageSize();
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const clamped = Math.min(page, pageCount);
  const slice = useMemo(
    () => items.slice((clamped - 1) * pageSize, clamped * pageSize),
    [items, clamped, pageSize],
  );
  const numberOf = useMemo(() => new Map(model.itemIds.map((id, i) => [id, i + 1])), [model.itemIds]);
  const positionOf = useMemo(
    () => new Map(slice.map((it, n) => [it.itemId, (clamped - 1) * pageSize + n + 1])),
    [slice, clamped, pageSize],
  );
  const wrapRef = useRef<HTMLDivElement>(null);
  // A shared ?item= link lands on its page, then scrolls to the row once. Only the link the page opened with: an
  // item the reader opened later must not pull the list back to its page (paging away, a filter) or scroll to it.
  useEffect(() => {
    const target = ui.deepLink.current;
    if (!target) return;
    const at = items.findIndex((i) => i.itemId === target);
    if (at < 0) return;
    const wanted = Math.floor(at / pageSize) + 1;
    if (wanted !== clamped) {
      c.setView({ page: wanted }, { keepPage: true });
      return;
    }
    ui.toggleExpanded(target, true);
    // Land once; the second pass only corrects a layout shift (details loading) and
    // never fights a reader who has scrolled since.
    // The page scrolls in the shell scroller, not the window (window.scrollY stays 0).
    let landedAt: number | null = null;
    const row = () => document.getElementById(`item-${target}`);
    const land = () => {
      const el = row();
      el?.scrollIntoView({ block: 'start' });
      landedAt = scrollParentOf(el)?.scrollTop ?? null;
    };
    requestAnimationFrame(land);
    window.setTimeout(() => {
      const top = scrollParentOf(row())?.scrollTop;
      if (landedAt === null || top === undefined || Math.abs(top - landedAt) < 2) land();
    }, 400);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, clamped, pageSize]);

  // the item opened last is the one the pane shows
  const openId = [...ui.expanded].pop() ?? null;
  // When the pane closes and takes the focus with it, the focus goes back to the item's row.
  const lastOpen = useRef<string | null>(openId);
  useEffect(() => {
    const was = lastOpen.current;
    lastOpen.current = openId;
    if (!was || openId) return;
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body && document.contains(active)) return;
      wrapRef.current
        ?.querySelector<HTMLElement>(`tr[data-item-id="${CSS.escape(was)}"]`)
        ?.focus({ preventScroll: true });
    });
  }, [openId]);

  const onToggle = (id: string, open?: boolean) => ui.toggleExpanded(id, open);
  // The pager in the footer (src/ui Pagination's nav), held while a page swaps.
  const pager = () => wrapRef.current?.querySelector('nav[aria-label="items pagination"]') ?? wrapRef.current;

  const ctxs = useMemo(
    () =>
      new Map(ui.shownMetrics.map((m) => [m, m === ctx.metric ? ctx : metricCtx(model, m, c.thresholds)])),
    [ui.shownMetrics, ctx, model, c.thresholds],
  );

  if (!items.length) return null;

  // r7: the item number has one slot for the page (the widest number on it), so every text starts on one line
  const noWidth = `${Math.max(...slice.map((it) => numberOf.get(it.itemId) ?? positionOf.get(it.itemId) ?? 0)).toString().length + 1}ch`;

  const hasError = (it: FilteredItem) =>
    model.runs.some((run, i) => pillState(run, it.rows[i] ?? null, ctx).state === 'error');

  const columns: Column<FilteredItem>[] = [
    {
      id: 'index',
      header: '#',
      hint: 'Item number',
      type: 'number',
      width: 64,
      hideable: false,
      priority: 1,
      cardTitle: true,
      cell: (it) => {
        const n = numberOf.get(it.itemId) ?? positionOf.get(it.itemId) ?? 0;
        return (
          <span data-part="item-index" title={`ID: ${it.itemId}`}>
            #{n}
          </span>
        );
      },
    },
    {
      id: 'input',
      header: 'Input',
      flex: true,
      minWidth: 220,
      wrap: true,
      hideable: false,
      priority: 1,
      cell: (it) => {
        // the item's text as the run page's Input column shows it (the prompt of a JSON input, not its braces)
        const first = it.rows.find((r) => r);
        const raw = first?.input_full ?? first?.input ?? first?.input_preview ?? '';
        const text = promptPreview(raw) || it.itemId;
        return (
          // r7: the text takes its own direction (an Arabic question ends with its question mark on the left)
          <span
            data-part="item-title"
            title={typeof raw === 'string' ? raw : JSON.stringify(raw)}
            {...textDirAttrs(text)}
          >
            {text}
          </span>
        );
      },
    },
    // a set of columns for each shown metric, a column for each compared column (a run, a pass, or a repeat run's
    // average). No group band over a set (owner, round 21: "I hate this eyebrow"): each head names its own column,
    // the run's letter tile (as in the key above the table) then the metric, in the table's one header line; a quiet
    // start line opens each set after the first.
    ...ui.shownMetrics.flatMap((m, mi) =>
      runColumns.map((col, ci) => {
        const idx = col.runIdxs[0] ?? 0;
        const setStart = mi > 0 && ci === 0;
        return {
          id: `metric:${m}:${col.key}`,
          header: <MetricHead index={idx} metric={m} title={`${m} · ${col.title}`} setStart={setStart} />,
          label: `${m} · ${col.label}`,
          // the run page's recipe: the groups order and label the Columns menu, the table has no band (groupBand off)
          group: m,
          type: 'score' as const,
          align: 'center' as const,
          width: metricColumnWidth(m),
          hideable: false,
          priority: (mi === 0 ? 2 : 3) as 2 | 3,
          cell: (it: FilteredItem) => (
            <ScoreCell item={it} col={col} metric={m} mctx={ctxs.get(m) ?? ctx} setStart={setStart} />
          ),
        } satisfies Column<FilteredItem>;
      }),
    ),
  ];

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- keys of a focused row: Space, Escape (as the run page)
    <div
      ref={wrapRef}
      className={styles.list}
      style={{ '--item-no-w': noWidth } as CSSProperties}
      data-testid="item-list"
      data-part="item-list"
      onKeyDown={(e) => {
        const tr = e.target as HTMLElement;
        if (e.defaultPrevented || tr.tagName !== 'TR') return;
        const id = tr.dataset.itemId;
        if (!id) return;
        if (e.key === ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) {
          // the row opens its item as a button does: Space as well as Enter
          e.preventDefault();
          onToggle(id);
          return;
        }
        // Escape with focus on an open item's row closes the item (and drops ?item); focus stays on the row
        if (e.key !== 'Escape' || !ui.expanded.has(id)) return;
        e.preventDefault();
        onToggle(id, false);
      }}
    >
      <DataTable<FilteredItem>
        aria-label="Items across the compared runs"
        storageKey="compare.items.v1"
        // one header line, as the run page's items table (C253): each metric head names its run and its metric
        groupBand={false}
        columns={columns}
        rows={slice}
        rowKey={(it) => it.itemId}
        density="regular"
        densityLocked
        // as the run page (its rows are windowed, so its declared widths apply): Input takes the spare width, every
        // score column keeps its own
        fit="declared"
        stripe="report"
        responsive="cards"
        empty="No items match these filters"
        // a row opens its item in the pane at the side (ComparePane); the same row closes it
        onRowOpen={(it) => onToggle(it.itemId)}
        rowOpenNow
        activeKey={openId}
        rowState={(it) => (hasError(it) ? 'error' : undefined)}
        rowProps={(it) => ({
          id: `item-${it.itemId}`,
          'data-testid': 'item-row',
          'data-part': 'item-row',
          'data-item-id': it.itemId,
          'data-open': ui.expanded.has(it.itemId) ? 'true' : undefined,
          'data-error': hasError(it) ? '' : undefined,
        })}
      >
        <DataTable.Footer
          // D11 B: the list count is the footer's (no count in the toolbar, DESIGN_LANGUAGE list toolbars)
          filterNote={
            items.length < model.itemIds.length
              ? `Filtered from ${model.itemIds.length.toLocaleString('en-US')} items`
              : undefined
          }
          pagination={{
            total: items.length,
            page: clamped,
            pageSize,
            noun: 'items',
            pageSizeOptions: PAGE_SIZES,
            // Pagination holds the pager for a page change itself; a page size change is held here.
            onPageChange: (p) => c.setView({ page: p }, { keepPage: true }),
            onPageSizeChange: (n) =>
              keepInPlace(pager(), () => {
                // keep the first row of the page in view
                c.setView({ page: Math.floor(((clamped - 1) * pageSize) / n) + 1 }, { keepPage: true });
                setPageSize(n);
              }),
            scrollTarget: wrapRef,
          }}
        />
      </DataTable>
      <ComparePaneHost pageSize={pageSize} />
    </div>
  );
}
