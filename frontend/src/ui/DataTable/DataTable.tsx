/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/mouse-events-have-key-events, jsx-a11y/click-events-have-key-events --
   This is the grid widget: rows are roving-focus stops with the key handler delegated on <tbody>,
   the scroller is a keyboard-scrollable region, and the overflow title is a progressive hint. */
import {
  type CSSProperties,
  Children,
  Fragment,
  isValidElement,
  useCallback,
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  memo,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { keepInPlace } from '@/lib/keepInPlace';
import { Checkbox } from '../Checkbox';
import { DropdownMenu, type MenuItemSpec } from '../DropdownMenu';
import { EmptyState } from '../EmptyState';
import { ErrorState } from '../ErrorState';
import { Icon } from '../Icon';
import { Tooltip } from '../Tooltip';
import { ActionTile, IconButton } from '../IconButton';
import { ScoreValue } from '../ScoreValue';
import { Select } from '../Select';
import { Button } from '../Button';
import { EnterContext, ENTER_MS } from '../motion';
import { Bone } from '../Skeleton/Bone';
import { DataTableContext } from './context';
import {
  alignOf,
  buildDisplayRows,
  effectivePin,
  groupBands,
  headerMinWidth,
  headerOf,
  headerText,
  isMono,
  middleTruncate,
  nextSort,
  pinOffsets,
  rangeKeys,
  sortKeyOf,
  sortRows,
  suspendedPins,
  fitColumnWidths,
  DECLARED_WIDTH_TYPES,
  DEFAULT_MIN_WIDTH,
  FIT_MAX_WIDTH,
  FIT_PAD,
  FLEX_MIN_WIDTH,
} from './model';
import { FoldCell } from './FoldCell';
import { Footer, SelectionBar, Toolbar } from './parts';
import { RelativeTime, DurationCell, NumberCell } from './cells';
import { useDataTableModel, type DataTableModel } from './useDataTableModel';
import { useStickyShift } from './useStickyShift';
import { useWindowedRows } from './useWindowedRows';
import type {
  CellCtx,
  Column,
  ChildRows,
  Density,
  DisplayRow,
  GroupByConfig,
  Key,
  RowAction,
  RowStateKind,
  SelectionConfig,
  SortState,
} from './types';
import styles from './DataTable.module.css';

export type { Column, Density, SortState, RowAction, CellType, CellCtx, Key, ChildRows } from './types';

export interface DataTableProps<R> {
  'aria-label': string;
  columns: Column<R>[];
  rows: R[];
  rowKey: (row: R) => Key;
  storageKey?: string;
  /** Per-user layout: saved under `<storageKey>:<storageScope>` (the user id). */
  storageScope?: string;
  /** Columns menu lists drag handles and freeze toggles; header menu gains Freeze / Move. */
  reorderable?: boolean;
  /** Largest share of the scroller the frozen (pinned-start) block may take; the rest scroll. Default 0.5. */
  maxPinShare?: number;
  /** Called with the hidden column ids whenever they change (and once on mount). */
  onHiddenChange?: (hidden: Set<string>) => void;
  className?: string;

  density?: Density;
  /** Align the first text baselines at the top of multi-line rows; default rows stay vertically centred. */
  cellAlign?: 'middle' | 'first-line';
  /** 'first-line-center' centres the first line in a density row and lets extra lines grow downwards. */
  verticalAlign?: 'middle' | 'top' | 'first-line-center';
  /** The page fixes the density; hides the density menu. */
  densityLocked?: boolean;
  /** Stripes every second row; on by default ('auto' and true are the same); only false turns them off (D-01). */
  zebra?: boolean | 'auto';
  /** 'report': the fainter stripe of a table inside a run, compare or experiment report section. */
  stripe?: 'page' | 'report';
  /** The row under the pointer lights its edge in the accent (round 10: the first qym's By pass table). */
  hoverEdge?: boolean;
  variant?: 'card' | 'embedded';
  /** Match the first/last cells and footer to a standard Card header in a flush body. */
  edgePadding?: 'cell' | 'card';
  stickyHeader?: boolean;
  /**
   * The page scroller the header should stick to (a table that is not height-capped). The header cells
   * are translated to stay below `stickyTop` (px, or a function measuring the bars above the table).
   */
  stickyParent?: HTMLElement | null;
  stickyTop?: number | (() => number);
  scrollCues?: boolean;
  minWidth?: number;
  /** Header kebab menu (sort, pin, hide, autosize). Default on, off for embedded. */
  columnMenu?: boolean;
  /**
   * Draw the column `group` band above the header (default true). Off: the groups still label and order the
   * Columns menu, but the header is one line.
   */
  groupBand?: boolean;

  /**
   * Skeleton rows under the real header. true and 'quiet' render the same rows: their bones stay invisible for the first
   * 300 ms (the shared bone clock), so a fast load never flashes and a slow one never jumps.
   */
  loading?: boolean | 'quiet';
  /** How many skeleton rows to draw while loading: the rows the loaded table usually shows (default 8). */
  skeletonRows?: number;
  refreshing?: boolean;
  error?: unknown;
  onRetry?: () => void;
  errorTitle?: string;
  empty?: ReactNode;
  filteredEmpty?: ReactNode;
  isFiltered?: boolean;

  sort?: SortState | null;
  onSortChange?(sort: SortState | null): void;
  /** Click cycle ends in "unsorted". Default: true when the table sorts itself. */
  allowUnsorted?: boolean;

  rowHref?: (row: R) => string | undefined;
  onRowOpen?: (row: R) => void;
  /**
   * Open on the click itself. For a row that opens a pane beside the table: the table stays in view, so the open
   * needs no wait. A row that leaves the page (`rowHref`) keeps the wait of one double-click interval, so a double
   * click on a word still selects it.
   */
  rowOpenNow?: boolean;
  rowState?: (row: R) => RowStateKind | undefined;
  rowActions?: (row: R) => RowAction<R>[];
  /** Extra attributes for a row (test ids, data attributes). */
  rowProps?: (row: R) => Record<string, string | undefined>;
  /** Extra class on a row (feature highlights); keep it to outlines and rails. */
  rowClassName?: (row: R) => string | undefined;

  selection?: SelectionConfig<R>;
  /** Keep the select column in the table, 0px wide, while `selection` is off: turning select mode on then changes no
   *  column set, so the table measures nothing (C020). */
  reserveSelection?: boolean;
  bulkActions?: ReactNode;
  /** `bulkActions` already show their own count and Clear (the runs list counts executions). */
  bulkOwnSummary?: boolean;
  /** Show the bulk cluster even with nothing selected (select mode, cohort picking). */
  bulkAlways?: boolean;
  /** Accessible name of a row's checkbox (default "Select row"). */
  rowLabel?: (row: R) => string;
  /** Accessible name of the header checkbox (default "Select all rows"). */
  selectAllLabel?: string;
  /** A row click toggles selection (select mode on the runs list). */
  selectOnRowClick?: boolean;

  renderExpanded?: (row: R) => ReactNode;
  /**
   * How wide an expanded detail may be. `viewport` (default): never wider than the visible part of the
   * scroller, pinned to its start edge while the columns scroll sideways (--scroller-w). `table`: the whole
   * table width (the legacy behaviour).
   */
  detailFit?: 'viewport' | 'table';
  expanded?: Set<Key>;
  onExpandedChange?: (keys: Set<Key>) => void;
  expandOnRowClick?: boolean;
  /** Accessible name of a row's expand button (default "Expand row" / "Collapse row"). */
  expandLabel?: (row: R, open: boolean) => string;
  /** Render the leading chevron column (default true); false when a cell hosts its own toggle. */
  expandColumn?: boolean;
  /** Rows that cannot expand (no chevron). */
  canExpand?: (row: R) => boolean;
  /**
   * Child rows of an expanded row. They are rows of this table (same columns, order, widths, frozen set and
   * scroll), emitted right after their parent in the display list; `renderExpanded` follows them as one
   * full-width row. Return undefined for a row without children.
   */
  childRows?: (row: R) => ChildRows<R> | undefined;
  /** Accessible name of a child row. */
  childLabel?: (row: R, parent: R) => string;
  /** Accessible name of the full-width block after the children. */
  detailLabel?: (row: R) => string;
  /** Card mode: accessible name of the list of a card's child lines. */
  childGroupLabel?: (row: R) => string;
  /** Card mode: column ids shown on the second line of a child line (e.g. the selected metric). */
  cardChildColumns?: string[];

  groupBy?: GroupByConfig<R>;

  responsive?: 'scroll' | 'cards';
  /**
   * Column widths. `content` (default): while the columns fit the scroller, each column is as wide as its content and
   * the spare width is shared in proportion to it, so no single column takes all of it; when they do not fit (or the
   * rows are windowed) the declared widths apply. `declared`: always the declared widths, the flex column takes the
   * spare width. A width the user set by dragging always wins.
   */
  fit?: 'content' | 'declared';
  /**
   * Names the row set the content fit belongs to (for example the filters of the rows on screen). When it changes,
   * the table measures the content widths afresh from the new rows, so a column can also become narrower. Sort, page
   * and poll keep the key, so they keep the widths. Give the key of the rows that are shown, not of a request in
   * flight.
   */
  refitKey?: string;

  /**
   * Window the rows (spacer rows above and below). `true` or an object turns it on; by default it is on
   * above 200 display rows. `scrollParent` = an ancestor that scrolls the page (e.g. the shell content)
   * instead of the table's own scroller.
   */
  virtualize?:
    | boolean
    | {
        estimateRowHeight?: number;
        overscan?: number;
        scrollParent?: HTMLElement | null;
        /** Height that sticks above the table (bars) so scrolled-to rows land below it. */
        scrollPaddingStart?: number;
      };
  /** Bring this row into view (deep links); `onScrolledToKey` fires once it has landed. */
  scrollToKey?: Key | null;
  onScrolledToKey?: () => void;

  /** Group collapse driven from outside (Expand all / Collapse all). */
  groupCollapsed?: Set<string>;
  onGroupCollapsedChange?: (keys: Set<string>) => void;

  /** Roving focus, controlled (runs list keeps its own cursor). */
  focusedKey?: Key | null;
  onFocusedKeyChange?: (key: Key | null) => void;
  /**
   * The page's current row (cv4 X7), such as the item an open side pane shows: it takes the focused-row highlight
   * (`data-focused`, plus `data-active` and `aria-current`) and is the Tab stop while no other row was focused. It
   * never moves DOM focus. null or unset = the focused row is highlighted, as usual.
   */
  activeKey?: Key | null;

  /**
   * One Tab stop for the body (the grid pattern, runs list C089): the controls inside rows leave the Tab order; arrows
   * and j/k move between rows, Enter opens, F2 moves focus into the focused row's controls (Tab then walks them) and
   * Escape returns to the row. A 'Skip to pagination' button opens the body for keyboard users.
   */
  singleTabStop?: boolean;

  children?: ReactNode;
}

type TableEntry<R> = Extract<DisplayRow<R>, { kind: 'row' | 'child' }>;

/**
 * Keyboard focus on a row or a header cell: scroll only as far as it takes to show it. A plain `focus()` centres a
 * row that is off screen (the page jumps by half a viewport per j/k step) and scrolls a wide row back to its start.
 */
function focusNearest(el: HTMLElement) {
  el.focus({ preventScroll: true });
  el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

type PseudoColumn = Column<never> & { pseudo: 'select' | 'expand' | 'actions'; collapsed?: boolean };

const OpenHref = createContext<(href: string) => void>((href) => window.location.assign(href));

function RouterOpen({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const open = useCallback((href: string) => navigate(href), [navigate]);
  return <OpenHref.Provider value={open}>{children}</OpenHref.Provider>;
}

function useMedia(query: string): boolean {
  const get = () =>
    typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false;
  const [m, setM] = useState(get);
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mq = window.matchMedia(query);
    const on = () => setM(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return m;
}

const VIRTUAL_AFTER = 200;
/** Rows read for the content fit of a column set (C020): enough for a fair width, few enough for one cheap layout. */
const FIT_SAMPLE_ROWS = 20;
const ROW_PX: Record<Density, number> = { compact: 36, regular: 44, comfortable: 56 };
/** Text lines of a wrapping column (`Column.wrap`) at each density (cv4 X6). */
const WRAP_LINES: Record<Density, number> = { compact: 1, regular: 2, comfortable: 5 };
const wrapLines = (wrap: boolean | number | undefined, density: Density): number | undefined =>
  wrap ? Math.min(WRAP_LINES[density], typeof wrap === 'number' ? wrap : Infinity) : undefined;
/** First-guess height of a display row before it is measured: the density height, 45 for a full-width block. */
const estimateHeight = (kind: DisplayRow<unknown>['kind'] | undefined, density: Density): number =>
  kind === 'detail' ? 45 : ROW_PX[density];
const VIRTUAL_FALLBACK = 30;

const INTERACTIVE =
  'a, button, input, label, select, textarea, [role="button"], [role="checkbox"], [role="menuitem"]';

const TABBABLE = 'a[href], button, input, select, textarea, [tabindex]';

/** singleTabStop: take a row's controls out of the Tab order (their own tabindex is kept to restore). */
function lockRow(tr: HTMLElement): void {
  for (const el of tr.querySelectorAll<HTMLElement>(TABBABLE)) {
    if (el.hasAttribute('data-dt-locked') || el.getAttribute('tabindex') === '-1') continue;
    el.setAttribute('data-dt-prev-tabindex', el.getAttribute('tabindex') ?? '');
    el.setAttribute('data-dt-locked', '');
    el.setAttribute('tabindex', '-1');
  }
}

/** Put a locked row's controls back in the Tab order; returns the first of them. */
function unlockRow(tr: HTMLElement): HTMLElement | null {
  for (const el of tr.querySelectorAll<HTMLElement>('[data-dt-locked]')) {
    const prev = el.getAttribute('data-dt-prev-tabindex');
    if (prev) el.setAttribute('tabindex', prev);
    else el.removeAttribute('tabindex');
    el.removeAttribute('data-dt-locked');
    el.removeAttribute('data-dt-prev-tabindex');
  }
  return tr.querySelector<HTMLElement>(`:is(${TABBABLE}):not([tabindex="-1"]):not([disabled])`);
}

interface DataCellProps<R> {
  col: Column<R>;
  row: R;
  index: number;
  density: Density;
  pin: 'start' | 'end' | null;
  offset: number | undefined;
  edge: 'start' | 'end' | undefined;
  header: boolean;
  /** The row's primary text column (cv4 F4): the cell carries `data-row-primary`. */
  primary: boolean;
}

/**
 * One data cell. Memoised on (column, row, index, density, pin, offset, edge): freezing a column re-renders only the
 * cells whose pin state or offset changed, and a re-render of the table for any other reason skips every cell whose
 * inputs are the same (perf round 6, A8). A column whose `cell` closes over changing state must change identity
 * (memoise the column list with that state in its dependencies), as for any memoised column list.
 */
/** The row actions fold behind a handle only while the column is pinned at the end (see FoldCell). */
function ActionsFold({ fold, children }: { fold: boolean; children: ReactNode }) {
  return fold ? <FoldCell label="Row actions">{children}</FoldCell> : <>{children}</>;
}

const DataCell = memo(function DataCell<R>({
  col,
  row,
  index,
  density,
  pin,
  offset,
  edge,
  header,
  primary,
}: DataCellProps<R>) {
  const ctx: CellCtx = { index, density, card: false };
  const cellContent = col.cell ? col.cell(row, ctx) : defaultCell(col, row);
  const lines = wrapLines(col.wrap, density);
  const fold = pin === 'end' && col.foldLabel ? col.foldLabel(row) : null;
  const content = fold !== null ? <FoldCell label={fold}>{cellContent}</FoldCell> : cellContent;
  const menuFold = pin === 'end' && col.menuColumn === true;
  const sec = col.secondary?.(row);
  return (
    <td
      className={styles.td}
      data-col={col.id}
      data-fold={fold !== null || menuFold ? '' : undefined}
      data-pin={pin ?? undefined}
      data-pin-edge={edge}
      style={{
        insetInlineStart: pin === 'start' ? offset : undefined,
        insetInlineEnd: pin === 'end' ? offset : undefined,
      }}
      role={header ? 'rowheader' : 'gridcell'}
      data-align={alignOf(col)}
      data-mono={isMono(col) ? '' : undefined}
      data-type={col.type}
    >
      <div
        className={styles.cell}
        data-cell=""
        data-row-primary={primary ? '' : undefined}
        data-wrap={lines ? '' : undefined}
        data-truncate={col.truncate}
        style={lines ? ({ '--lines': lines } as React.CSSProperties) : undefined}
      >
        {sec ? (
          <span className={styles.twoLine}>
            <span className={styles.primaryLine}>{content}</span>
            <span className={styles.secondaryLine}>{sec}</span>
          </span>
        ) : (
          content
        )}
      </div>
    </td>
  );
}) as <R>(props: DataCellProps<R>) => React.ReactElement;

function defaultCell<R>(col: Column<R>, row: R): ReactNode {
  const raw = col.accessor ? col.accessor(row) : (row as Record<string, unknown>)[col.id];
  if (raw === null || raw === undefined || raw === '') return col.type === 'text' || !col.type ? '' : '—';
  switch (col.type) {
    case 'number':
      return typeof raw === 'number' ? <NumberCell value={raw} /> : String(raw);
    case 'duration':
      return typeof raw === 'number' ? <DurationCell ms={raw} /> : String(raw);
    case 'score':
      return typeof raw === 'number' ? <ScoreValue value={raw} variant="plain" /> : String(raw);
    case 'date':
      return <RelativeTime iso={String(raw)} />;
    case 'id':
      return col.truncate === 'middle' ? middleTruncate(String(raw)) : String(raw);
    default:
      return typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
  }
}

/**
 * One skeleton cell, shaped like what the column holds: a status pill, a short number or date, a tag, or a line of text
 * whose width varies row to row (stable between renders). Synthetic columns (select, expand, actions) stay empty.
 */
function boneCell<R>(c: Column<R>, row: number, col: number): ReactNode {
  if (c.id.startsWith('__')) return null;
  const seed = row * 7 + col * 3 + c.id.length;
  switch (c.type) {
    case 'status':
      return <Bone w={`${8 + (seed % 3)}ch`} h="1.3em" round />;
    case 'number':
    case 'score':
    case 'delta':
    case 'duration':
      return <Bone w={`${4 + (seed % 3)}ch`} />;
    case 'date':
      return <Bone w={`${9 + (seed % 4)}ch`} />;
    case 'tags':
      return <Bone w={`${7 + (seed % 5)}ch`} h="1.3em" />;
    case 'actions':
      return null;
    case 'id':
      return <Bone w={`${50 + ((seed * 37) % 35)}%`} />;
    default:
      return <Bone w={`${40 + ((seed * 37) % 45)}%`} />;
  }
}

/**
 * DataTable v2: own `<table>` markup (see docs/internal/ui-migration/redesign/tables.md §Decisions).
 * Typed columns, density, zebra, column bands, pinned columns, header menu,
 * selection + bulk bar, expansion, grouping, row actions, states, the scroll rail
 * and a card layout on narrow screens. Plain by default: a three-column list
 * is just a header and rows.
 */
export function DataTable<R>(props: DataTableProps<R>) {
  const inRouter = useInRouterContext();
  const body = <DataTableInner {...props} />;
  return inRouter ? <RouterOpen>{body}</RouterOpen> : body;
}
DataTable.Toolbar = Toolbar;
DataTable.Footer = Footer;

function DataTableInner<R>({
  columns,
  rows,
  rowKey,
  storageKey,
  storageScope,
  reorderable,
  maxPinShare = 0.6,
  onHiddenChange,
  className,
  density: densityProp,
  cellAlign,
  verticalAlign = 'middle',
  densityLocked,
  zebra = 'auto',
  stripe = 'page',
  hoverEdge = false,
  variant = 'card',
  edgePadding = 'cell',
  stickyHeader = true,
  stickyParent,
  stickyTop,
  scrollCues = true,
  minWidth,
  columnMenu,
  groupBand = true,
  loading,
  skeletonRows = 8,
  refreshing,
  error,
  onRetry,
  errorTitle,
  empty,
  filteredEmpty,
  isFiltered,
  sort: sortProp,
  onSortChange,
  allowUnsorted,
  rowHref,
  onRowOpen,
  rowOpenNow,
  rowState,
  rowActions,
  rowProps,
  rowClassName,
  selection,
  reserveSelection,
  bulkActions,
  bulkOwnSummary,
  bulkAlways,
  rowLabel,
  selectAllLabel = 'Select all rows',
  selectOnRowClick,
  renderExpanded,
  detailFit = 'viewport',
  expanded: expandedProp,
  onExpandedChange,
  expandOnRowClick,
  expandLabel,
  expandColumn = true,
  canExpand,
  childRows,
  childLabel,
  detailLabel,
  childGroupLabel,
  cardChildColumns,
  groupBy,
  responsive = 'cards',
  fit = 'content',
  refitKey,
  virtualize,
  scrollToKey,
  onScrolledToKey,
  groupCollapsed,
  onGroupCollapsedChange,
  focusedKey: focusedProp,
  activeKey,
  onFocusedKeyChange,
  singleTabStop = false,
  children,
  ...rest
}: DataTableProps<R>) {
  const embedded = variant === 'embedded';
  const model = useDataTableModel({
    columns,
    storageKey,
    storageScope,
    density: densityProp ?? (embedded ? 'compact' : 'regular'),
    densityLocked: densityLocked || embedded,
  });
  const openHref = useContext(OpenHref);
  const tableRef = useRef<HTMLTableElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const rowElement = (key: Key) =>
    cardRef.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(String(key))}"]`) ?? null;

  /* sort: controlled when onSortChange is given, otherwise the table sorts itself */
  const [ownSort, setOwnSort] = useState<SortState | null>(null);
  const controlledSort = Boolean(onSortChange);
  const sort = controlledSort ? (sortProp ?? null) : (sortProp ?? ownSort);
  const sortable = (c: Column<R>) =>
    Boolean(sortKeyOf(c)) && (controlledSort || !!c.accessor || typeof c.sort === 'object' || !c.cell);
  const unsortedOk = allowUnsorted ?? !controlledSort;
  const setSort = (next: SortState | null) => {
    if (controlledSort) onSortChange?.(next);
    else setOwnSort(next);
  };
  const sortedRows = useMemo(
    () => (controlledSort ? rows : sortRows(rows, columns, sort)),
    [controlledSort, rows, columns, sort],
  );

  /* expansion */
  const [ownExpanded, setOwnExpanded] = useState<Set<Key>>(new Set());
  const expanded = expandedProp ?? ownExpanded;
  const setExpanded = (next: Set<Key>) => {
    if (onExpandedChange) onExpandedChange(next);
    if (!expandedProp) setOwnExpanded(next);
  };
  const rowCanExpand = (r: R) =>
    (Boolean(renderExpanded) || Boolean(childRows)) && (canExpand ? canExpand(r) : true);
  const toggleExpanded = (r: R) => {
    if (!rowCanExpand(r)) return;
    const key = rowKey(r);
    const next = new Set(expanded);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    // the row holds its place on screen: a detail that closes above it (one open row at a time) must not pull it up
    keepInPlace(rowElement(key), () => setExpanded(next));
  };

  /* display rows */
  const collapsedGroups = useMemo(() => {
    if (groupCollapsed) return groupCollapsed;
    if (!groupBy?.defaultCollapsed) return model.collapsed;
    const all = new Set(sortedRows.map((r) => groupBy.key(r)));
    for (const k of model.collapsed) {
      if (all.has(k)) all.delete(k);
      else all.add(k);
    }
    return all;
  }, [groupBy, groupCollapsed, model.collapsed, sortedRows]);
  const toggleGroupKey = (key: string) => {
    if (groupCollapsed && onGroupCollapsedChange) {
      const next = new Set(groupCollapsed);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      onGroupCollapsedChange(next);
    } else model.toggleGroup(key);
  };
  const display = useMemo(
    () =>
      buildDisplayRows(sortedRows, rowKey, {
        groupBy,
        collapsed: collapsedGroups,
        expanded,
        canExpand: Boolean(renderExpanded),
        children: childRows,
      }),
    [sortedRows, rowKey, groupBy, collapsedGroups, expanded, renderExpanded, childRows],
  );
  const vcfg = typeof virtualize === 'object' ? virtualize : null;
  const virtual =
    virtualize === true || vcfg !== null || (virtualize === undefined && display.length > VIRTUAL_AFTER);
  const scrollParent = vcfg?.scrollParent ?? null;
  const [scrollMargin, setScrollMargin] = useState(0);
  // Selectable / focusable entries: run rows and their child rows, in display order.
  const entries = display.filter((d): d is TableEntry<R> => d.kind === 'row' || d.kind === 'child');
  // Data marks (ScoreBar fills) grow in once, during the table's first paint of data; rows that scroll in
  // later (virtualised remounts), sort or page never replay the entrance.
  const [entering, setEntering] = useState(true);
  const hasDisplayRows = display.length > 0;
  useEffect(() => {
    if (!hasDisplayRows) return undefined;
    const id = window.setTimeout(() => setEntering(false), ENTER_MS);
    return () => window.clearTimeout(id);
  }, [hasDisplayRows]);
  const virtualizer = useWindowedRows<HTMLElement, HTMLElement>({
    enabled: virtual,
    count: virtual ? display.length : 0,
    getScrollElement: () => scrollParent ?? scrollerRef.current,
    estimateSize: (i) => vcfg?.estimateRowHeight ?? estimateHeight(display[i]?.kind, model.density),
    overscan: vcfg?.overscan ?? 8,
    scrollMargin,
    // turning virtualisation on mid-session (a long list opens) must not reset the scroller to the top
    initialOffset: () => (scrollParent ?? scrollerRef.current)?.scrollTop ?? 0,
    scrollPaddingStart: vcfg?.scrollPaddingStart ?? 0,
    getItemKey: (i) => display[i]?.id ?? i,
  });

  /* columns incl. pseudo columns */
  const multi = Boolean(selection) && (selection?.mode ?? 'multiple') === 'multiple';
  const actionsOf = rowActions;
  // reserved: the column stays (0px, empty) while selection is off, so select mode keeps the column set (C020)
  const selectCol = multi || Boolean(reserveSelection && !selection);
  const leading: PseudoColumn[] = [];
  if (selectCol)
    leading.push({
      id: '__select',
      pseudo: 'select',
      width: multi ? 40 : 0,
      pin: 'start',
      resizable: false,
      collapsed: !multi,
    } as PseudoColumn);
  if (renderExpanded && expandColumn)
    leading.push({
      id: '__expand',
      pseudo: 'expand',
      width: 32,
      pin: 'start',
      resizable: false,
    } as PseudoColumn);
  // Width follows the busiest row (icon buttons + one overflow button); no actions anywhere = no column.
  const actionSlots = actionsOf
    ? Math.max(
        0,
        ...rows.map((r) => {
          const a = actionsOf(r);
          const primary = a.filter((x) => x.primary).slice(0, 2).length;
          return primary + (a.length - primary > 0 ? 1 : 0);
        }),
      )
    : 0;
  const trailing: PseudoColumn[] =
    actionsOf && actionSlots > 0
      ? [
          {
            id: '__actions',
            pseudo: 'actions',
            foldLabel: () => 'Row actions',
            width: 16 + 26 * actionSlots,
            // feedback 17 Nov D3: an actions column never pins; it scrolls with its row (the fold applies only when a
            // reader pins it at the end from the column menu)
            resizable: false,
            header: 'Actions',
            hideLabel: true,
          } as PseudoColumn,
        ]
      : [];
  const visible = model.visible;
  const hasExpander = Boolean(renderExpanded) && expandColumn;
  const hasActions = actionSlots;
  const renderCols = useMemo(
    () => [...(leading as unknown as Column<R>[]), ...visible, ...(trailing as unknown as Column<R>[])],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visible, multi, selectCol, hasExpander, hasActions],
  );
  const pseudoOf = (c: Column<R>) => (c as unknown as PseudoColumn).pseudo;
  const hasBands = groupBand && visible.some((c) => c.group);
  // A two-line (secondary) cell needs the comfortable height; a wrapping column follows the density instead (cv4 X6).
  const tall = visible.some((c) => c.secondary);
  const wrapTall = model.density === 'comfortable' && visible.some((c) => c.wrap);
  const cardMode =
    useMedia('(max-width: 639px)') && responsive !== 'scroll' && visible.some((c) => c.priority);

  /* content fit (the `fit` prop): natural width per column, measured below; widths are derived in render */
  const fitAllowed = fit === 'content' && !virtual && !cardMode;
  const [measuredFit, setNatural] = useState<Record<string, number> | null>(null);
  // a table without the content fit (fit off, virtual rows, cards) ignores what was measured
  const natural = fitAllowed ? measuredFit : null;

  /* pin offsets from measured header widths */
  const [measured, setMeasured] = useState<Record<string, number>>({});
  const [scrollerWidth, setScrollerWidth] = useState(0);
  // The set of columns, whatever their order: freezing a column reorders them but changes no width, so it needs no new measure.
  const colSig = useMemo(
    () =>
      renderCols
        .map((c) => c.id)
        .sort()
        .join('\u0001'),
    [renderCols],
  );
  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!table) return undefined;
    const measure = () => {
      const next: Record<string, number> = {};
      table.querySelectorAll<HTMLElement>('thead th[data-col]').forEach((th) => {
        next[th.dataset.col!] = th.getBoundingClientRect().width;
      });
      // clientWidth rounds; at a fractional zoom (125%) columns fitted to the rounded width overflowed by a fraction of a
      // pixel and showed a horizontal scrollbar (round 10), so fit to the floor of the real width.
      const el = scrollerRef.current;
      const sw = el
        ? Math.max(0, Math.floor(el.getBoundingClientRect().width) - (el.offsetWidth - el.clientWidth))
        : 0;
      setScrollerWidth((p) => (p === sw ? p : sw));
      setMeasured((prev) => {
        const keys = Object.keys(next);
        if (
          keys.length === Object.keys(prev).length &&
          keys.every((k) => Math.abs((prev[k] ?? -1) - next[k]!) < 0.5)
        )
          return prev;
        return next;
      });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(table);
    // Fitted columns set the table's width, so a narrower scroller does not resize the table: watch the scroller too.
    if (scrollerRef.current) ro.observe(scrollerRef.current);
    return () => ro.disconnect();
    // `natural`: a content fit changes the column widths but not the table's, so the observer would not see it
  }, [colSig, model.widths, model.density, natural]);

  // Content widths in one pass: the cells go to max-content under `data-measure`, every width is read in one layout,
  // the attribute is removed. Runs when the rows, the column set or the density change (not on scroll, not on
  // resize: the widths scale from the stored content widths), and once more when the web fonts have loaded.
  const [fontsTick, setFontsTick] = useState(0);
  useEffect(() => {
    let live = true;
    void document.fonts?.ready.then(() => live && setFontsTick((t) => t + 1));
    return () => {
      live = false;
    };
  }, []);
  const shown = scrollerWidth > 0;
  // Measured once per column set and density, from the first FIT_SAMPLE_ROWS rows, and kept: search, sort, page and
  // poll change the rows but never toggle `data-measure` (a full-table layout) or move a column (C020). A new column
  // set or density measures afresh; the same set measured again (fonts loaded, first rows after an empty list) only
  // widens. A new `refitKey` (the caller's row set changed: a filter) also measures afresh, with the widths of the
  // row set before it kept while the new one has no rows to read.
  const fitKey = `${colSig}\u0002${model.density}`;
  const fitCache = useRef<{
    key: string;
    refit: string | undefined;
    fonts: number;
    widths: Record<string, number>;
  } | null>(null);
  const hasRows = rows.length > 0;
  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!fitAllowed) return;
    const cached = fitCache.current?.key === fitKey ? fitCache.current : null;
    const sameRows = cached?.refit === refitKey;
    if (cached && sameRows && cached.fonts === fontsTick) {
      setNatural((p) => (p === cached.widths ? p : cached.widths));
      return;
    }
    if (loading || !shown || !table || !hasRows) {
      setNatural((p) => (p === (cached?.widths ?? null) ? p : (cached?.widths ?? null)));
      return;
    }
    table.setAttribute('data-measure', '');
    const next: Record<string, number> = { ...(sameRows ? cached?.widths : undefined) };
    table
      .querySelectorAll<HTMLElement>(
        `tbody tr:nth-child(-n+${FIT_SAMPLE_ROWS}) td[data-col] > [data-cell], thead th[data-col] [data-th-label]:not([data-hidden])`,
      )
      .forEach((el) => {
        const id = el.closest<HTMLElement>('[data-col]')?.dataset.col;
        if (id) next[id] = Math.max(next[id] ?? 0, Math.ceil(el.scrollWidth));
      });
    table.removeAttribute('data-measure');
    fitCache.current = { key: fitKey, refit: refitKey, fonts: fontsTick, widths: next };
    setNatural(next);
  }, [fitAllowed, loading, shown, fitKey, refitKey, fontsTick, hasRows]);
  // Freeze cap: trailing frozen columns that would take more than `maxPinShare` of the scroller scroll instead.
  // Computed from the measured widths in the same render as the pin change (no second pass).
  const suspended = useMemo(() => {
    const starts = renderCols.filter((c) => effectivePin(c, model.pins) === 'start');
    const lead = starts.filter((c) => (c as unknown as PseudoColumn).pseudo);
    return suspendedPins(
      starts.filter((c) => !(c as unknown as PseudoColumn).pseudo).map((c) => c.id),
      (id) => measured[id] ?? 0,
      scrollerWidth,
      maxPinShare,
      lead.reduce((n, c) => n + (measured[c.id] ?? 0), 0),
    );
  }, [renderCols, model.pins, measured, scrollerWidth, maxPinShare]);
  const pins = useMemo(
    () =>
      suspended.length
        ? { ...model.pins, ...Object.fromEntries(suspended.map((id) => [id, null])) }
        : model.pins,
    [model.pins, suspended],
  );
  const offsets = useMemo(
    () =>
      pinOffsets(
        renderCols,
        (id) => measured[id] ?? model.widths[id] ?? renderCols.find((c) => c.id === id)?.width ?? 120,
        pins,
      ),
    [renderCols, measured, model.widths, pins],
  );
  const lastStart = [...renderCols].reverse().find((c) => effectivePin(c, pins) === 'start')?.id;
  const firstEnd = renderCols.find((c) => effectivePin(c, pins) === 'end')?.id;

  /* scroll state: only `overflow` is React state (it changes with layout, rarely); the scrolled-at-start /
     scrolled-at-end flags are data attributes written straight from the scroll event, so scrolling never renders. */
  const [overflow, setOverflow] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return undefined;
    let sw = 0;
    let cw = 0;
    let foldW = 0;
    let start = false;
    let end = false;
    let fold = false;
    const flags = () => {
      const over = sw > cw + 1;
      const abs = Math.abs(el.scrollLeft);
      const rest = sw - (abs + cw);
      const nStart = over && abs > 1;
      const nEnd = over && rest > 1;
      // cv4 X8: a fold column folds only while the columns past the end are at least as wide as the column itself.
      // With less, the see-through cell would show the column's own empty slot (a dark strip), so it stays open.
      const nFold = nEnd && rest >= foldW - 1;
      if (nStart !== start) {
        start = nStart;
        el.toggleAttribute('data-scrolled-x', nStart);
        hostRef.current?.toggleAttribute('data-scroll-start', nStart);
      }
      if (nEnd !== end) {
        end = nEnd;
        el.toggleAttribute('data-scrolled-end', nEnd);
      }
      if (nFold !== fold) {
        fold = nFold;
        hostRef.current?.toggleAttribute('data-scroll-end', nFold);
      }
    };
    // Sizes are read where layout is already clean (here and in the ResizeObserver), never per scroll event.
    const measureSizes = () => {
      sw = el.scrollWidth;
      cw = el.clientWidth;
      foldW = el.querySelector<HTMLElement>('thead th[data-fold]')?.offsetWidth ?? 0;
      setOverflow((p) => (p === sw > cw + 1 ? p : sw > cw + 1));
      flags();
    };
    measureSizes();
    el.addEventListener('scroll', flags, { passive: true });
    if (typeof ResizeObserver === 'undefined') return () => el.removeEventListener('scroll', flags);
    const ro = new ResizeObserver(measureSizes);
    ro.observe(el);
    if (tableRef.current) ro.observe(tableRef.current);
    return () => {
      el.removeEventListener('scroll', flags);
      ro.disconnect();
    };
    // The observer sees the table grow or shrink with its rows; only a new column set needs a fresh read (C020).
  }, [colSig, cardMode]);

  /* mirrored horizontal scrollbar rail */
  const railRef = useRef<HTMLDivElement>(null);
  const railInnerRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const sc = scrollerRef.current;
    const rail = railRef.current;
    const inner = railInnerRef.current;
    if (!sc || !rail || !inner) return undefined;
    inner.style.width = `${sc.scrollWidth}px`;
    let lock = false;
    const fromScroller = () => {
      if (lock) return;
      lock = true;
      rail.scrollLeft = sc.scrollLeft;
      lock = false;
    };
    const fromRail = () => {
      if (lock) return;
      lock = true;
      sc.scrollLeft = rail.scrollLeft;
      lock = false;
    };
    sc.addEventListener('scroll', fromScroller, { passive: true });
    rail.addEventListener('scroll', fromRail, { passive: true });
    return () => {
      sc.removeEventListener('scroll', fromScroller);
      rail.removeEventListener('scroll', fromRail);
    };
  }, [overflow, measured]);

  /* focus */
  const [ownFocus, setOwnFocus] = useState<Key | null>(null);
  const focusedKey = focusedProp !== undefined ? focusedProp : ownFocus;
  const setFocusedKey = (k: Key | null) => {
    onFocusedKeyChange?.(k);
    if (focusedProp === undefined) setOwnFocus(k);
  };

  // A controlled focus cursor moves DOM focus to its row (the page drives j/k across pages).
  useEffect(() => {
    if (focusedProp === undefined || focusedProp === null) return;
    const el = bodyRef.current?.querySelector<HTMLElement>(
      `tr[data-row-id="${CSS.escape(`${uid}:${String(focusedProp)}`)}"]`,
    );
    if (el && !el.contains(document.activeElement)) focusNearest(el);
  }, [focusedProp, uid]);

  // Page-scroller sticky header: translate the header cells so they stay under the bars above the table.
  const headParent = stickyParent ?? vcfg?.scrollParent ?? null;
  useStickyShift({
    container: tableRef,
    head: (t) => (t as HTMLTableElement).tHead,
    parent: headParent,
    top: stickyTop ?? vcfg?.scrollPaddingStart ?? 0,
    // an expanded detail is not laid out in the columns: the header is held above it (round 3 P4)
    details: renderExpanded
      ? (t) => Array.from(t.querySelectorAll<HTMLElement>('tr[data-detail-row]'))
      : undefined,
    shiftTarget: (t) => (t as HTMLTableElement).tHead,
    enabled: stickyHeader && !embedded,
  });

  // Where the first body row starts inside the scrolling ancestor (react-virtual scrollMargin).
  useEffect(() => {
    if (!virtual) return undefined;
    const body = bodyRef.current;
    const parent = scrollParent ?? scrollerRef.current;
    if (!body || !parent) return undefined;
    const measure = () => {
      const top = body.getBoundingClientRect().top - parent.getBoundingClientRect().top + parent.scrollTop;
      setScrollMargin((prev) => (Math.abs(prev - top) > 1 ? top : prev));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(parent);
    for (let n: HTMLElement | null = body; n && n !== parent; n = n.parentElement) ro.observe(n);
    return () => ro.disconnect();
  }, [virtual, scrollParent]);

  // A requested row (deep link) is brought into view once; measured heights settle, so align twice. Once it has
  // landed, a row set that changes under a key the page has not cleared yet (an expand, a poll) does not pull the
  // page back to it.
  const landedKey = useRef<Key | null>(null);
  useEffect(() => {
    if (scrollToKey === null || scrollToKey === undefined) {
      landedKey.current = null;
      return undefined;
    }
    if (landedKey.current === scrollToKey) return undefined;
    const idx = display.findIndex((d) => d.kind === 'row' && d.key === scrollToKey);
    if (idx < 0) return undefined;
    const go = () => {
      if (virtual && bodyRef.current) virtualizer.scrollToIndex(idx, { align: 'start' });
      else
        cardRef.current
          ?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(String(scrollToKey))}"]`)
          ?.scrollIntoView({ block: 'start' });
    };
    go();
    const t = setTimeout(() => {
      go();
      landedKey.current = scrollToKey;
      onScrolledToKey?.();
    }, 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the requested key (or the row set) changes
  }, [scrollToKey, display.length]);

  /* selection */
  const selected = selection?.selected ?? new Set<Key>();
  const selectable = (r: R) => !selection?.isDisabled?.(r);
  const orderKeys = entries.filter((d) => selectable(d.row)).map((d) => d.key);
  const anchor = useRef<Key | null>(null);
  const shiftRef = useRef(false);
  const toggleSelect = (r: R, on?: boolean) => {
    if (!selection || !selectable(r)) return;
    const key = rowKey(r);
    const next = new Set(selected);
    if (selection.mode === 'single') {
      selection.onChange(new Set([key]));
      return;
    }
    const target = on ?? !next.has(key);
    if (shiftRef.current && anchor.current !== null && anchor.current !== key) {
      for (const k of rangeKeys(orderKeys, anchor.current, key))
        if (target) next.add(k);
        else next.delete(k);
    } else if (target) next.add(key);
    else next.delete(key);
    anchor.current = key;
    shiftRef.current = false;
    // the first pick adds the selection bar above the rows (the last one removes it): the row stays put
    keepInPlace(rowElement(key), () => selection.onChange(next));
  };
  const allSelected = orderKeys.length > 0 && orderKeys.every((k) => selected.has(k));
  const someSelected = !allSelected && orderKeys.some((k) => selected.has(k));
  const toggleAll = (on: boolean) => {
    if (!selection) return;
    const next = new Set(selected);
    for (const k of orderKeys)
      if (on) next.add(k);
      else next.delete(k);
    // the selection bar and the select-all banner come and go above the rows: the rows stay put
    keepInPlace(bodyRef.current, () => selection.onChange(next));
  };

  const open = (r: R, e?: { metaKey?: boolean; ctrlKey?: boolean }) => {
    const href = rowHref?.(r);
    if (href) {
      if (e?.metaKey || e?.ctrlKey) window.open(href, '_blank', 'noopener');
      else openHref(href);
      return true;
    }
    if (onRowOpen) {
      onRowOpen(r);
      return true;
    }
    return false;
  };
  const openable = Boolean(rowHref || onRowOpen);
  // cv4 F4: the column whose text turns accent on row hover or keyboard focus (Column.primary)
  const primaryCol = useMemo(() => {
    const chosen = visible.find((c) => c.primary === true);
    if (chosen) return chosen.id;
    if (!openable && !selectOnRowClick && !expandOnRowClick) return null;
    const lead = visible.find((c) => c.cardTitle) ?? visible.find((c) => c.priority === 1);
    return lead && lead.primary !== false ? lead.id : null;
  }, [visible, openable, selectOnRowClick, expandOnRowClick]);

  /* keyboard */
  const pendingNav = useRef<number | null>(null);
  // singleTabStop: the row whose controls are in the Tab order after F2 (null: every row is locked)
  const enteredRow = useRef<HTMLElement | null>(null);
  const rowEls = () => Array.from(bodyRef.current?.querySelectorAll<HTMLElement>('tr[data-row-id]') ?? []);
  const onBodyKeyDown = (e: ReactKeyboardEvent<HTMLTableSectionElement>) => {
    const tr = (e.target as HTMLElement).closest<HTMLElement>('tr[data-row-id]');
    if (!tr) return;
    const inside = e.target !== tr;
    if (inside) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (singleTabStop) lockRow(tr);
        tr.focus({ preventScroll: true });
      }
      return;
    }
    if (singleTabStop && e.key === 'F2') {
      // into the row: its controls join the Tab order until focus leaves the row (see the lock effect)
      const first = unlockRow(tr);
      if (first) {
        e.preventDefault();
        enteredRow.current = tr;
        first.focus();
      }
      return;
    }
    const els = rowEls();
    const rowDisplayIdx = display.flatMap((d, ix) => (d.kind === 'row' || d.kind === 'child' ? [ix] : []));
    const i = virtual ? rowDisplayIdx.indexOf(Number(tr.dataset.index)) : els.indexOf(tr);
    const total = virtual ? rowDisplayIdx.length : els.length;
    const goto = (n: number, edge = false) => {
      // Stepping past either end is left to the page (paged tables move to the next page).
      if (!edge && (n < 0 || n >= total)) return;
      const target = Math.max(0, Math.min(total - 1, n));
      if (virtual) {
        const di = rowDisplayIdx[target];
        if (di === undefined) return;
        e.preventDefault();
        const mounted = bodyRef.current?.querySelector<HTMLElement>(`tr[data-index="${di}"]`);
        if (mounted) {
          // already in the window: focus it at once, scrolled just into view
          focusNearest(mounted);
          pendingNav.current = null;
          return;
        }
        pendingNav.current = target;
        virtualizer.scrollToIndex(di, { align: 'auto' });
        let tries = 0;
        const focusIt = () => {
          const el = bodyRef.current?.querySelector<HTMLElement>(`tr[data-index="${di}"]`);
          if (el) {
            el.focus({ preventScroll: true });
            if (pendingNav.current === target) pendingNav.current = null;
          } else if (++tries < 20) requestAnimationFrame(focusIt);
          else pendingNav.current = null;
        };
        requestAnimationFrame(focusIt);
        return;
      }
      const el = els[target];
      if (el) {
        focusNearest(el);
        e.preventDefault();
      }
    };
    const k = e.key;
    const vim = Boolean(rowHref) && !e.metaKey && !e.ctrlKey && !e.altKey;
    const entry = entries.find((d) => `${uid}:${String(d.key)}` === tr.dataset.rowId);
    if (k === 'ArrowDown' || (vim && k === 'j')) goto(i + 1);
    else if (k === 'ArrowUp' || (vim && k === 'k')) goto(i - 1);
    else if (k === 'Home') goto(0, true);
    else if (k === 'End') goto(total - 1, true);
    else if (k === 'PageDown') goto(i + 10, true);
    else if (k === 'PageUp') goto(i - 10, true);
    else if (entry && k === 'Enter') {
      if (open(entry.row, e)) e.preventDefault();
      else if (rowCanExpand(entry.row)) {
        e.preventDefault();
        toggleExpanded(entry.row);
      }
    } else if (entry && (k === ' ' || k === 'x') && selection) {
      e.preventDefault();
      shiftRef.current = e.shiftKey;
      toggleSelect(entry.row);
    } else if (entry?.kind === 'child' && (k === 'ArrowLeft' || k === 'ArrowRight')) {
      // treegrid: Left on a child row returns to its parent row
      const rtl = getComputedStyle(tr).direction === 'rtl';
      if ((k === 'ArrowLeft') !== rtl) {
        const pdi = display.findIndex((d) => d.kind === 'row' && d.key === entry.parentKey);
        const target = rowDisplayIdx.indexOf(pdi);
        if (target >= 0) goto(target);
      }
    } else if (
      entry &&
      entry.kind === 'row' &&
      (renderExpanded || childRows) &&
      rowCanExpand(entry.row) &&
      (k === 'ArrowRight' || k === 'ArrowLeft')
    ) {
      const isOpen = expanded.has(entry.key);
      const rtl = getComputedStyle(tr).direction === 'rtl';
      const wantOpen = (k === 'ArrowRight') !== rtl;
      if (wantOpen !== isOpen) {
        e.preventDefault();
        toggleExpanded(entry.row);
      }
    } else if (k === '/') {
      const search = cardRef.current?.querySelector<HTMLInputElement>('[data-dt-toolbar] input');
      if (search) {
        e.preventDefault();
        search.focus();
      }
    }
  };

  // A click that ends a text selection or a drag must not open the row; a plain single click
  // waits one double-click interval so double-clicking a word still selects it.
  const downAt = useRef<{ x: number; y: number } | null>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(openTimer.current), []);
  const onRowClick = (e: ReactMouseEvent, r: R, key: Key) => {
    if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
    const moved = downAt.current
      ? Math.hypot(e.clientX - downAt.current.x, e.clientY - downAt.current.y) > 4
      : false;
    const sel = window.getSelection();
    const selectedText = sel && !sel.isCollapsed && sel.toString().trim() !== '';
    clearTimeout(openTimer.current);
    if (moved || selectedText || e.detail > 1) return;
    setFocusedKey(key);
    if (selection && (selectOnRowClick || selection.mode === 'single')) {
      shiftRef.current = e.shiftKey;
      toggleSelect(r);
      return;
    }
    if (openable) {
      if (e.metaKey || e.ctrlKey || e.shiftKey) {
        open(r, e);
        return;
      }
      if (rowOpenNow && !rowHref) {
        open(r);
        return;
      }
      openTimer.current = setTimeout(() => {
        const cur = window.getSelection();
        if (cur && !cur.isCollapsed && cur.toString().trim() !== '') return;
        open(r);
      }, 220);
      return;
    }
    if (expandOnRowClick) toggleExpanded(r);
  };

  /* overflow tooltip: set a title the first time a clipped cell is hovered */
  const onBodyMouseOver = (e: ReactMouseEvent<HTMLTableSectionElement>) => {
    const cell = (e.target as HTMLElement).closest<HTMLElement>('[data-cell]');
    if (!cell || cell.title || cell.dataset.noTip !== undefined) return;
    if (cell.scrollWidth > cell.clientWidth + 1 || cell.scrollHeight > cell.clientHeight + 1) {
      const text = cell.textContent?.trim();
      if (text) cell.title = text;
    }
  };

  /* resize */
  const startResize = (col: Column<R>, e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const th = (e.currentTarget as HTMLElement).closest('th')!;
    const startX = e.clientX;
    const startW = th.getBoundingClientRect().width;
    const rtl = getComputedStyle(th).direction === 'rtl' ? -1 : 1;
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    let last = startW;
    const move = (ev: PointerEvent) => {
      last = startW + (ev.clientX - startX) * rtl;
      model.setWidth(col.id, last, false);
    };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      model.setWidth(col.id, last, true);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };
  const onResizerKey = (col: Column<R>, e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const th = (e.currentTarget as HTMLElement).closest('th')!;
    const w = th.getBoundingClientRect().width;
    const rtl = getComputedStyle(th).direction === 'rtl' ? -1 : 1;
    model.setWidth(col.id, w + (e.key === 'ArrowRight' ? 16 : -16) * rtl, true);
  };
  const autosize = (col: Column<R>) => {
    const table = tableRef.current;
    if (!table) return;
    let max = 0;
    const probe = (el: HTMLElement) => {
      const prev = el.style.width;
      const prevMax = el.style.maxWidth;
      el.style.width = 'max-content';
      el.style.maxWidth = 'none';
      max = Math.max(max, el.scrollWidth);
      el.style.width = prev;
      el.style.maxWidth = prevMax;
    };
    table
      .querySelectorAll<HTMLElement>(`tbody td[data-col="${CSS.escape(col.id)}"] [data-cell]`)
      .forEach(probe);
    table
      .querySelectorAll<HTMLElement>(`thead th[data-col="${CSS.escape(col.id)}"] [data-th-label]`)
      .forEach(probe);
    model.setWidth(col.id, max + 28, true);
  };

  /* column order: the neighbour a column swaps with (same frozen block, never a locked column) */
  const [announcement, setAnnouncement] = useState('');
  const orderIds = model.ordered.map((c) => c.id);
  const neighbourOf = (id: string, dir: -1 | 1): Column<R> | null => {
    const vis = model.visible;
    const i = vis.findIndex((c) => c.id === id);
    const me = vis[i];
    const other = vis[i + dir];
    if (!me || !other || me.lockOrder || other.lockOrder) return null;
    return effectivePin(me, model.pins) === effectivePin(other, model.pins) ? other : null;
  };
  const moveBy = (col: Column<R>, dir: number) => {
    if (col.lockOrder) return;
    const vis = model.visible;
    const i = vis.findIndex((c) => c.id === col.id);
    let target: Column<R> | null;
    if (dir === -Infinity) {
      const pin = effectivePin(col, model.pins);
      target = vis.find((c) => !c.lockOrder && effectivePin(c, model.pins) === pin) ?? null;
    } else target = neighbourOf(col.id, dir as -1 | 1);
    if (!target || target.id === col.id || i < 0) return;
    model.moveColumn(col.id, orderIds.indexOf(target.id));
    const now = vis.filter((c) => c.id !== col.id);
    const pos = now.findIndex((c) => c.id === target!.id) + (dir > 0 ? 1 : 0) + 1;
    setAnnouncement(`${headerText(col)} moved to position ${Math.max(1, pos)} of ${vis.length}`);
    requestAnimationFrame(() => focusHead(col.id));
  };

  /* header roving focus: one tab stop for the header row (spec 5.7) */
  const [headFocus, setHeadFocus] = useState<string | null>(null);
  const headIds = renderCols.filter((c) => !pseudoOf(c)).map((c) => c.id);
  const headStop = headFocus && headIds.includes(headFocus) ? headFocus : (headIds[0] ?? null);
  const focusHead = (id: string | undefined) => {
    if (!id) return;
    setHeadFocus(id);
    requestAnimationFrame(() => {
      const th = tableRef.current?.querySelector<HTMLElement>(`thead th[data-col="${CSS.escape(id)}"]`);
      if (th) focusNearest(th);
    });
  };
  const onHeadKeyDown = (col: Column<R>, e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return;
    const i = headIds.indexOf(col.id);
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const key = e.key;
    if (reorderable && e.altKey && e.shiftKey && (key === 'ArrowLeft' || key === 'ArrowRight')) {
      e.preventDefault();
      moveBy(col, (key === 'ArrowRight' ? 1 : -1) * (rtl ? -1 : 1));
    } else if (e.altKey && (key === 'ArrowLeft' || key === 'ArrowRight')) {
      e.preventDefault();
      const w = e.currentTarget.getBoundingClientRect().width;
      const dir = (key === 'ArrowRight' ? 1 : -1) * (rtl ? -1 : 1);
      model.setWidth(col.id, w + 16 * dir, true);
    } else if (key === 'ArrowRight' || key === 'ArrowLeft') {
      e.preventDefault();
      focusHead(headIds[i + ((key === 'ArrowRight') !== rtl ? 1 : -1)]);
    } else if (key === 'Home') {
      e.preventDefault();
      focusHead(headIds[0]);
    } else if (key === 'End') {
      e.preventDefault();
      focusHead(headIds[headIds.length - 1]);
    } else if (key === 'Enter' || key === ' ') {
      if (sortKeyOf(col) && sortable(col)) {
        e.preventDefault();
        setSort(nextSort(sort, col, unsortedOk));
      }
    } else if (key === 'ContextMenu' || (key === 'F10' && e.shiftKey)) {
      if (menuEnabled) {
        e.preventDefault();
        setMenuCol(col.id);
      }
    }
  };

  /* column menu */
  const [menuCol, setMenuCol] = useState<string | null>(null);
  const menuEnabled = columnMenu ?? !embedded;
  const headerMenuItems = (col: Column<R>): MenuItemSpec[] => {
    const items: MenuItemSpec[] = [];
    const key = sortKeyOf(col);
    if (key && sortable(col)) {
      items.push({ id: 'sort-asc', label: 'Sort ascending' }, { id: 'sort-desc', label: 'Sort descending' });
      if (sort?.key === key)
        items.push({ id: 'sort-clear', label: 'Clear sort', disabled: !unsortedOk && !controlledSort });
    }
    const pin = effectivePin(col, model.pins);
    if (reorderable) {
      const locked = Boolean(col.lockOrder);
      const nb = (dir: -1 | 1) => neighbourOf(col.id, dir);
      items.push(
        {
          id: 'pin-start',
          label: pin === 'start' ? 'Unfreeze' : 'Freeze column',
          separatorBefore: items.length > 0,
        },
        ...(locked
          ? []
          : [
              { id: 'move-left', label: 'Move left', disabled: !nb(-1) },
              { id: 'move-right', label: 'Move right', disabled: !nb(1) },
              { id: 'move-start', label: 'Move to start', disabled: !nb(-1) },
            ]),
      );
    } else
      items.push(
        { id: 'pin-start', label: pin === 'start' ? 'Unpin' : 'Pin left', separatorBefore: items.length > 0 },
        ...(pin === 'start' ? [] : [{ id: 'pin-end', label: pin === 'end' ? 'Unpin' : 'Pin right' }]),
      );
    if (col.hideable !== false) items.push({ id: 'hide', label: 'Hide column', separatorBefore: true });
    items.push(
      { id: 'autosize', label: 'Autosize column', separatorBefore: col.hideable === false },
      { id: 'reset', label: 'Reset all columns' },
    );
    return items;
  };
  const onHeaderMenu = (col: Column<R>, id: string) => {
    const key = sortKeyOf(col);
    if (id === 'sort-asc' && key) setSort({ key, direction: 'asc' });
    else if (id === 'sort-desc' && key) setSort({ key, direction: 'desc' });
    else if (id === 'sort-clear') setSort(null);
    else if (id === 'pin-start')
      model.setPin(col.id, effectivePin(col, model.pins) === 'start' ? null : 'start');
    else if (id === 'move-left') moveBy(col, -1);
    else if (id === 'move-right') moveBy(col, 1);
    else if (id === 'move-start') moveBy(col, -Infinity as number);
    else if (id === 'pin-end') model.setPin(col.id, effectivePin(col, model.pins) === 'end' ? null : 'end');
    else if (id === 'hide') model.setHidden(col.id, true);
    else if (id === 'autosize') autosize(col);
    else if (id === 'reset') model.resetColumns();
  };

  /* layout */
  const headMin = (c: Column<R>) => (pseudoOf(c) ? 0 : headerMinWidth(c, sortable(c)));
  const fixedWidth = (c: Column<R>) => {
    const w = model.widths[c.id] ?? c.width;
    if (c.flex && model.widths[c.id] === undefined) return undefined;
    return Math.max(w ?? 120, headMin(c));
  };
  const floorWidth = (c: Column<R>) => fixedWidth(c) ?? Math.max(c.minWidth ?? 0, headMin(c), FLEX_MIN_WIDTH);
  const minTotal = renderCols.reduce((n, c) => n + floorWidth(c), 0);
  /* A flex column takes the slack of a table wider than its scroller (`minWidth`). Frozen, it could then grow past the
     scroller: a sticky cell stays inside its row, so a frozen column wider than the viewport scrolls away with the content
     (the Experiments list at 660 px: a 680 px name in a 588 px scroller stopped sticking at scrollLeft 320). The frozen flex
     column is capped at `maxPinShare` of the scroller, like the frozen block, and the slack goes to the other columns as
     explicit widths (a fixed table layout would otherwise hand the largest share of it back to the widest column). */
  const frozenFlex =
    scrollerWidth > 0
      ? renderCols.find(
          (c) => c.flex && model.widths[c.id] === undefined && effectivePin(c, pins) === 'start',
        )
      : undefined;
  const capped = (() => {
    if (!frozenFlex) return null;
    const others = renderCols.reduce((n, x) => (x.id === frozenFlex.id ? n : n + floorWidth(x)), 0);
    const tableW = Math.max(minWidth ?? 0, minTotal, scrollerWidth);
    const natural = tableW - others;
    const cap = Math.floor(scrollerWidth * maxPinShare);
    if (natural <= cap) return null;
    const pinnedW = Math.max(cap, frozenFlex.minWidth ?? 0, headMin(frozenFlex));
    const extra = Math.max(0, tableW - pinnedW - others);
    return { pinnedW, share: others > 0 ? extra / others : 0 };
  })();
  /* content fit: the content width of every column the user has not sized, plus a proportional share of the spare
     width; the frame columns (select, expand, actions) and dragged widths stay as they are */
  const fitWidths = (() => {
    if (!natural || !(scrollerWidth > 0) || (minWidth ?? 0) > scrollerWidth) return null;
    let fixed = 0;
    const want: { id: string; w: number; min?: number; grow?: boolean }[] = [];
    for (const c of renderCols) {
      const user = model.widths[c.id];
      if (pseudoOf(c)) fixed += fixedWidth(c) ?? floorWidth(c);
      else if (user !== undefined) fixed += Math.max(user, headMin(c));
      else {
        const content =
          c.type && DECLARED_WIDTH_TYPES.has(c.type)
            ? (c.width ?? FLEX_MIN_WIDTH)
            : (natural[c.id] ?? 0) + FIT_PAD;
        const floor = Math.max(c.minWidth ?? 0, headMin(c), DEFAULT_MIN_WIDTH);
        const w = Math.max(floor, Math.min(content, c.maxWidth ?? FIT_MAX_WIDTH));
        // a flex column may give width back (down to its floor) so the rest still fit their content
        want.push(c.flex ? { id: c.id, w, min: floor, grow: c.grow } : { id: c.id, w, grow: c.grow });
      }
    }
    return fitColumnWidths(want, scrollerWidth - fixed);
  })();
  /* declared widths (no content fit: rows windowed or loading) in a table wider than its columns: the fixed layout would
     stretch every column, a `grow: false` one too, so the spare width is shared here among the others */
  const spreadWidths = (() => {
    if (fitWidths || capped || !(scrollerWidth > 0) || (minWidth ?? 0) > scrollerWidth) return null;
    if (!renderCols.some((c) => c.grow === false)) return null;
    let fixed = 0;
    const want: { id: string; w: number; grow?: boolean }[] = [];
    for (const c of renderCols) {
      const w = fixedWidth(c);
      if (pseudoOf(c)) fixed += w ?? floorWidth(c);
      // a flex column has no declared width and takes the spare width itself
      else if (w === undefined) return null;
      else want.push({ id: c.id, w, grow: c.grow });
    }
    return fitColumnWidths(want, scrollerWidth - fixed);
  })();
  const widthStyle = (c: Column<R>) => {
    if (fitWidths) return fitWidths[c.id] ?? fixedWidth(c);
    if (spreadWidths) return spreadWidths[c.id] ?? fixedWidth(c);
    if (!capped) return fixedWidth(c);
    if (c.id === frozenFlex!.id) return capped.pinnedW;
    const w = floorWidth(c);
    return w + w * capped.share;
  };
  const zebraOn = zebra !== false;

  /* visible width of the scroller, for detailFit="viewport" */
  const [scrollerW, setScrollerW] = useState(0);
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el || !renderExpanded || detailFit !== 'viewport') return undefined;
    const read = () => setScrollerW((p) => (p === el.clientWidth ? p : el.clientWidth));
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailFit, Boolean(renderExpanded), cardMode]);
  const isEmpty = !loading && !error && rows.length === 0;
  // Bones only stand in for rows the table has never had: a reload with rows on screen (a filter, sort or page whose
  // query keeps its previous data) keeps them, under the refresh bar, so the table never collapses to the skeleton
  // height and the page above it never jumps.
  const bones = Boolean(loading) && rows.length === 0;
  const showFilteredEmpty = isEmpty && isFiltered && filteredEmpty !== undefined;
  const emptyNode = showFilteredEmpty ? filteredEmpty : empty;

  /* compound slots */
  const kids = Children.toArray(children);
  const toolbarNode = kids.find((k) => isValidElement(k) && k.type === Toolbar);
  const footerNode = kids.find((k) => isValidElement(k) && k.type === Footer);
  const otherKids = kids.filter((k) => k !== toolbarNode && k !== footerNode);

  const hiddenKey = [...model.hidden].sort().join('\u0000');
  useEffect(() => {
    onHiddenChange?.(new Set(model.hidden));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fires when the hidden set's content changes
  }, [hiddenKey]);

  const ctxValue = {
    model: model as unknown as DataTableModel,
    columns: columns as unknown as Column<never>[],
    selectedCount: selected.size,
    selectedNotShown: selection?.notShown ?? 0,
    clearSelection: () => selection?.onChange(new Set()),
    bulkActions: bulkActions ?? null,
    bulkOwnSummary: Boolean(bulkOwnSummary),
    bulkAlways: Boolean(bulkAlways),
    isFiltered: Boolean(isFiltered),
    reorderable: Boolean(reorderable),
    suspended,
    announce: setAnnouncement,
  };

  const banner =
    selection?.selectAllMatching &&
    multi &&
    allSelected &&
    selection.selectAllMatching.total > selected.size - (selection.notShown ?? 0) ? (
      <div className={styles.banner} role="status">
        {selected.size} selected.
        <Button variant="neutral" onPress={selection.selectAllMatching.onSelectAll}>
          Select all {selection.selectAllMatching.total} {selection.selectAllMatching.noun ?? 'rows'}
        </Button>
      </div>
    ) : null;

  const tableLabel = rest['aria-label'];
  const colCount = renderCols.length;

  const thFor = (col: Column<R>) => {
    const pseudo = (col as unknown as PseudoColumn).pseudo;
    const collapsed = Boolean((col as unknown as PseudoColumn).collapsed);
    const pin = effectivePin(col, pins);
    const key = sortKeyOf(col);
    const canSort = !pseudo && key && sortable(col);
    const active = canSort && sort?.key === key;
    const ariaSort = active
      ? sort!.direction === 'asc'
        ? 'ascending'
        : 'descending'
      : canSort
        ? 'none'
        : undefined;
    const align = pseudo ? 'start' : alignOf(col);
    const style = {
      insetInlineStart: pin === 'start' ? offsets[col.id] : undefined,
      insetInlineEnd: pin === 'end' ? offsets[col.id] : undefined,
    };
    const label = pseudo === 'select' ? null : headerOf(col);
    const text = pseudo ? String(headerOf(col) ?? col.id) : headerText(col);
    return (
      <th
        key={col.id}
        scope="col"
        role="columnheader"
        className={styles.th}
        data-col={col.id}
        data-align={align}
        data-header-case={col.headerCase === 'as-written' ? 'as-written' : undefined}
        data-pin={pin ?? undefined}
        data-fold={pin === 'end' && (col.foldLabel || col.menuColumn) ? '' : undefined}
        data-pin-edge={col.id === lastStart ? 'start' : col.id === firstEnd ? 'end' : undefined}
        data-sorted={active ? sort!.direction : undefined}
        data-sortable={canSort ? '' : undefined}
        data-pseudo={pseudo ?? undefined}
        data-collapsed={collapsed ? '' : undefined}
        aria-hidden={collapsed || undefined}
        data-band={hasBands ? '' : undefined}
        aria-sort={ariaSort}
        aria-label={pseudo === 'select' ? undefined : text}
        tabIndex={pseudo ? undefined : col.id === headStop ? 0 : -1}
        onFocus={(e) => {
          if (e.target === e.currentTarget && !pseudo) setHeadFocus(col.id);
        }}
        onKeyDown={pseudo ? undefined : (e) => onHeadKeyDown(col, e)}
        style={style}
        onContextMenu={
          menuEnabled && !pseudo
            ? (e) => {
                e.preventDefault();
                setMenuCol(col.id);
              }
            : undefined
        }
      >
        {pseudo === 'select' ? (
          collapsed ? null : (
            <Checkbox
              aria-label={selectAllLabel}
              hideLabel
              isSelected={allSelected}
              isIndeterminate={someSelected}
              onChange={toggleAll}
            />
          )
        ) : pseudo === 'expand' ? (
          <span className={styles.srOnly}>Expand</span>
        ) : (
          <div className={styles.thInner}>
            {canSort ? (
              <AriaButton
                className={styles.sortButton}
                excludeFromTabOrder
                onPress={() => setSort(nextSort(sort, col, unsortedOk))}
              >
                <span
                  className={styles.thLabel}
                  data-th-label=""
                  data-hidden={col.hideLabel ? '' : undefined}
                  title={col.hint ?? text}
                >
                  {label}
                </span>
                <span className={styles.sortGlyph} aria-hidden="true" data-active={active ? '' : undefined}>
                  {active ? (sort!.direction === 'asc' ? '↑' : '↓') : '↕'}
                </span>
              </AriaButton>
            ) : (
              <span
                className={styles.thLabel}
                data-th-label=""
                data-hidden={col.hideLabel ? '' : undefined}
                title={col.hint ?? (typeof label === 'string' ? label : undefined)}
              >
                {label}
              </span>
            )}
            {col.filtered ? <span className={styles.filterDot} role="img" aria-label="Filtered" /> : null}
            {menuEnabled && !pseudo ? (
              <span className={styles.kebab}>
                <DropdownMenu
                  label={`${text} column menu`}
                  isOpen={menuCol === col.id}
                  onOpenChange={(o) => setMenuCol(o ? col.id : null)}
                  trigger={<IconButton label={`${text} column menu`} icon="more" excludeFromTabOrder />}
                  items={headerMenuItems(col)}
                  onAction={(id) => onHeaderMenu(col, id)}
                />
              </span>
            ) : null}
            {!pseudo && col.resizable !== false ? (
              <span
                className={styles.resizer}
                role="separator"
                aria-orientation="vertical"
                aria-valuenow={Math.round(measured[col.id] ?? model.widths[col.id] ?? 0)}
                aria-label={`Resize ${text}`}
                tabIndex={-1}
                onPointerDown={(e) => startResize(col, e)}
                onDoubleClick={() => autosize(col)}
                onKeyDown={(e) => onResizerKey(col, e)}
              />
            ) : null}
          </div>
        )}
      </th>
    );
  };

  const renderTd = (col: Column<R>, r: R, entry: TableEntry<R>, ci: number) => {
    const pseudo = (col as unknown as PseudoColumn).pseudo;
    const pin = effectivePin(col, pins);
    const style = {
      insetInlineStart: pin === 'start' ? offsets[col.id] : undefined,
      insetInlineEnd: pin === 'end' ? offsets[col.id] : undefined,
    };
    const common = {
      className: styles.td,
      'data-col': col.id,
      'data-pin': pin ?? undefined,
      'data-pin-edge': col.id === lastStart ? 'start' : col.id === firstEnd ? 'end' : undefined,
      style,
    } as const;
    if (pseudo === 'select' && (col as unknown as PseudoColumn).collapsed) {
      return (
        <td
          key={col.id}
          {...common}
          role="gridcell"
          data-pseudo="select"
          data-collapsed=""
          aria-hidden="true"
        />
      );
    }
    if (pseudo === 'select') {
      return (
        <td
          key={col.id}
          {...common}
          role="gridcell"
          data-pseudo="select"
          onClickCapture={(e) => (shiftRef.current = e.shiftKey)}
        >
          <Checkbox
            aria-label={rowLabel?.(r) ?? 'Select row'}
            hideLabel
            isSelected={selected.has(entry.key)}
            isIndeterminate={!selected.has(entry.key) && Boolean(selection?.isIndeterminate?.(r))}
            isDisabled={!selectable(r)}
            onChange={(on) => toggleSelect(r, on)}
          />
        </td>
      );
    }
    if (pseudo === 'expand') {
      const can = rowCanExpand(r);
      const isOpen = expanded.has(entry.key);
      return (
        <td key={col.id} {...common} role="gridcell" data-pseudo="expand">
          {can ? (
            <IconButton
              label={expandLabel ? expandLabel(r, isOpen) : isOpen ? 'Collapse row' : 'Expand row'}
              icon={<Icon name={isOpen ? 'chevron-down' : 'chevron-right'} size={12} />}
              aria-expanded={isOpen}
              onPress={() => toggleExpanded(r)}
            />
          ) : null}
        </td>
      );
    }
    if (pseudo === 'actions') {
      const acts = actionsOf?.(r) ?? [];
      const shown = acts.filter((a) => a.primary).slice(0, 2);
      const rest = acts.filter((a) => !shown.includes(a));
      // A ⋯ menu that would hold one action with a glyph (or a delete) hides it behind a click: show it as an icon
      // (round 10). A lone action with no glyph stays in the menu, so an icon never stands for an unnamed action.
      const lone = rest.length === 1 && (rest[0]!.icon || rest[0]!.danger) ? rest[0]! : null;
      const primary = lone ? [...shown, lone] : shown;
      const more = lone ? [] : rest;
      return (
        <td
          key={col.id}
          {...common}
          role="gridcell"
          data-pseudo="actions"
          data-fold={pin === 'end' ? '' : undefined}
        >
          <ActionsFold fold={pin === 'end'}>
            <span className={styles.rowActions}>
              {primary.map((a) => {
                const button = (
                  <IconButton
                    key={a.id}
                    label={a.label}
                    icon={a.icon ?? (a.danger ? 'trash' : 'more')}
                    tone={a.danger ? 'danger' : 'default'}
                    tile
                    isDisabled={a.disabled}
                    disabledReason={a.disabled ? a.hint : undefined}
                    onPress={() => a.onPress(r)}
                  />
                );
                // A locked action with a hint shows it in the reason box (A-22), not a tooltip.
                return a.disabled && a.hint ? (
                  button
                ) : (
                  <Tooltip key={a.id} content={a.hint ?? a.label}>
                    {button}
                  </Tooltip>
                );
              })}
              {more.length ? (
                <DropdownMenu
                  label="Row actions"
                  trigger={<IconButton label="Row actions" icon="more" />}
                  items={more.map((a) => ({
                    id: a.id,
                    label: a.label,
                    icon: a.icon ? (
                      <ActionTile icon={a.icon} tone={a.danger ? 'danger' : 'default'} />
                    ) : undefined,
                    tone: a.danger ? ('danger' as const) : undefined,
                    disabled: a.disabled,
                    description: a.hint,
                  }))}
                  onAction={(id) => more.find((a) => a.id === id)?.onPress(r)}
                />
              ) : null}
            </span>
          </ActionsFold>
        </td>
      );
    }
    return (
      <DataCell<R>
        key={col.id}
        col={col}
        row={r}
        index={entry.index}
        density={model.density}
        pin={pin}
        offset={pin === 'start' || pin === 'end' ? offsets[col.id] : undefined}
        edge={col.id === lastStart ? 'start' : col.id === firstEnd ? 'end' : undefined}
        header={ci === 0 && !selection && !renderExpanded && !childRows}
        primary={col.id === primaryCol}
      />
    );
  };

  const vItems = virtual ? virtualizer.getVirtualItems() : [];
  const winFrom = virtual ? (vItems[0]?.index ?? 0) : 0;
  const winTo = virtual
    ? vItems.length
      ? vItems[vItems.length - 1]!.index
      : Math.min(display.length, VIRTUAL_FALLBACK) - 1
    : display.length - 1;
  const padTop = virtual && vItems.length ? Math.max(0, vItems[0]!.start - scrollMargin) : 0;
  const padBottom = virtual
    ? vItems.length
      ? Math.max(0, virtualizer.getTotalSize() - (vItems[vItems.length - 1]!.end - scrollMargin))
      : Math.max(0, display.length - 1 - winTo) * (vcfg?.estimateRowHeight ?? ROW_PX[model.density])
    : 0;
  const renderedKeys = new Set<Key>();
  for (let i = winFrom; i <= winTo; i += 1) {
    const d = display[i];
    if (d?.kind === 'row' || d?.kind === 'child') renderedKeys.add(d.key);
  }
  const firstRenderedKey = [...renderedKeys][0];
  const bodyRows: ReactNode[] = [];
  const rowStyleMeta = (d: TableEntry<R>) => {
    const st = rowState?.(d.row);
    return st;
  };
  display.forEach((d, di) => {
    if (virtual && (di < winFrom || di > winTo)) return;
    const measure = virtual ? { ref: virtualizer.measureElement, 'data-index': di } : {};
    if (d.kind === 'group') {
      const hasSummary = visible.some((c) => c.summary);
      const lead = leading.length + 1; // pseudo columns + the first data column carry the label
      const label = (
        <div className={styles.groupInner}>
          {groupBy?.collapsible ? (
            <AriaButton
              className={styles.groupToggle}
              aria-expanded={!d.collapsed}
              aria-label={`${d.collapsed ? 'Expand' : 'Collapse'} group ${d.groupKey}`}
              onPress={(e) => keepInPlace(e.target, () => toggleGroupKey(d.groupKey))}
            >
              <Icon name={d.collapsed ? 'chevron-right' : 'chevron-down'} size={12} />
            </AriaButton>
          ) : null}
          <span className={styles.groupLabel}>{groupBy?.label(d.groupKey, d.rows)}</span>
          <span className={styles.groupCount}>{d.rows.length}</span>
        </div>
      );
      bodyRows.push(
        <tr key={d.id} className={styles.groupRow} data-group-row="" role="row" {...measure}>
          <td colSpan={hasSummary ? lead : colCount} role="gridcell" className={styles.groupCell}>
            {label}
          </td>
          {hasSummary
            ? renderCols.slice(lead).map((c) => (
                <td
                  key={c.id}
                  role="gridcell"
                  className={styles.groupCell}
                  data-align={alignOf(c)}
                  data-mono={isMono(c) ? '' : undefined}
                >
                  {typeof c.summary === 'function' ? c.summary(d.rows) : c.summary}
                </td>
              ))
            : null}
        </tr>,
      );
      return;
    }
    if (d.kind === 'detail') {
      bodyRows.push(
        <tr
          key={d.id}
          className={[styles.detailRow, childRows ? styles.detailGroup : ''].filter(Boolean).join(' ')}
          data-detail-row=""
          data-strip-row={childRows ? '' : undefined}
          aria-level={childRows ? 2 : undefined}
          aria-label={childRows ? detailLabel?.(d.row) : undefined}
          aria-rowindex={di + 2}
          {...measure}
        >
          <td colSpan={colCount} role="gridcell" className={styles.detailCell}>
            {detailFit === 'viewport' && scrollerW > 0 ? (
              <div
                className={styles.detailHold}
                data-detail-hold=""
                style={{ '--scroller-w': `${scrollerW}px` } as CSSProperties}
              >
                {renderExpanded?.(d.row)}
              </div>
            ) : (
              renderExpanded?.(d.row)
            )}
          </td>
        </tr>,
      );
      return;
    }
    const r = d.row;
    const isChild = d.kind === 'child';
    const isSel = selected.has(d.key);
    const isOpen = !isChild && expanded.has(d.key) && rowCanExpand(r);
    const st = rowStyleMeta(d);
    const rid = `${uid}:${String(d.key)}`;
    const isFocusStop =
      focusedKey === d.key ||
      ((focusedKey === null || !renderedKeys.has(focusedKey)) &&
        d.key === (activeKey != null && renderedKeys.has(activeKey) ? activeKey : firstRenderedKey));
    const isActive = activeKey != null && activeKey === d.key;
    bodyRows.push(
      <tr
        key={d.id}
        role="row"
        className={[styles.tr, isChild ? styles.childRow : '', rowClassName?.(r)].filter(Boolean).join(' ')}
        data-row-id={rid}
        data-row-key={String(d.key)}
        data-zebra={zebraOn && !isChild && d.index % 2 === 1 ? '' : undefined}
        data-child={isChild ? '' : undefined}
        data-group-open={isOpen && childRows ? '' : undefined}
        aria-level={childRows ? (isChild ? 2 : 1) : undefined}
        aria-posinset={isChild ? d.posinset : undefined}
        aria-setsize={isChild ? d.setsize : undefined}
        aria-label={isChild ? childLabel?.(r, d.parentRow) : undefined}
        data-selected={isSel ? '' : undefined}
        data-focused={(activeKey != null ? isActive : focusedKey === d.key) ? '' : undefined}
        data-active={isActive ? '' : undefined}
        aria-current={isActive ? 'true' : undefined}
        data-state={st}
        data-href={rowHref?.(r) ? '' : undefined}
        data-clickable={openable || selectOnRowClick || expandOnRowClick ? '' : undefined}
        aria-selected={selection ? isSel : undefined}
        aria-expanded={(renderExpanded || childRows) && rowCanExpand(r) ? isOpen : undefined}
        aria-rowindex={di + 2}
        {...measure}
        tabIndex={isFocusStop ? 0 : -1}
        onFocus={(e) => {
          if (e.target === e.currentTarget && focusedKey !== d.key) setFocusedKey(d.key);
        }}
        onClick={(e) => onRowClick(e, r, d.key)}
        onPointerDown={(e) => {
          downAt.current = { x: e.clientX, y: e.clientY };
        }}
        onMouseDown={(e) => {
          // shift-click in select mode ranges rows; it must not also start a native text selection
          if (e.shiftKey && selection) e.preventDefault();
        }}
        {...(rowProps?.(r) ?? {})}
      >
        {renderCols.map((c, ci) => renderTd(c, r, d, ci))}
      </tr>,
    );
  });

  const progress = refreshing || (Boolean(loading) && !bones);

  // singleTabStop: keep every control inside a body row out of the Tab order, except in the row entered with F2. A
  // MutationObserver re-locks rows that mount or re-render (virtual windows, child rows, live updates).
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!singleTabStop || cardMode || !body) return undefined;
    const lockAll = () => {
      for (const tr of body.querySelectorAll<HTMLElement>('tr[data-row-id]'))
        if (tr !== enteredRow.current) lockRow(tr);
    };
    lockAll();
    let frame = 0;
    const mo = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(lockAll);
    });
    mo.observe(body, { childList: true, subtree: true });
    const onOut = (e: FocusEvent) => {
      const row = enteredRow.current;
      if (row && !row.contains(e.relatedTarget as Node | null)) {
        lockRow(row);
        enteredRow.current = null;
      }
    };
    body.addEventListener('focusout', onOut);
    return () => {
      mo.disconnect();
      cancelAnimationFrame(frame);
      body.removeEventListener('focusout', onOut);
    };
  });
  const skipToPagination = () => {
    const target = cardRef.current?.querySelector<HTMLElement>(
      '[data-dt-footer] nav :is(input, select, button:not([disabled]))',
    );
    target?.focus();
  };

  const spacer = (key: string, height: number) => (
    <tr key={`spacer-${key}`} className={styles.spacer} aria-hidden="true" data-spacer={key}>
      <td colSpan={colCount} style={{ height }} />
    </tr>
  );

  const tableEl = (
    <table
      ref={tableRef}
      className={styles.table}
      role={renderExpanded || childRows ? 'treegrid' : 'grid'}
      aria-label={tableLabel}
      aria-rowcount={display.length + 1}
      aria-busy={loading ? true : undefined}
      data-sticky={stickyHeader && !embedded && !headParent ? '' : undefined}
      data-shift={stickyHeader && !embedded && headParent ? '' : undefined}
      data-tall={tall ? '' : undefined}
      data-wrap-tall={wrapTall ? '' : undefined}
      data-cell-align={cellAlign}
      data-vertical-align={verticalAlign}
      data-fit={fitWidths ? '' : undefined}
      style={{ minWidth: fitWidths ? undefined : Math.max(minWidth ?? 0, minTotal) || undefined }}
    >
      <colgroup>
        {renderCols.map((c) => (
          <col key={c.id} style={{ width: widthStyle(c) }} />
        ))}
      </colgroup>
      <thead className={styles.thead}>
        {hasBands ? (
          <tr className={styles.bandRow} role="row">
            {renderBands(renderCols, styles, pins, offsets, lastStart, firstEnd)}
          </tr>
        ) : null}
        <tr role="row">{renderCols.map((c) => thFor(c))}</tr>
      </thead>
      <EnterContext.Provider value={entering}>
        <tbody ref={bodyRef} className={styles.tbody} onKeyDown={onBodyKeyDown} onMouseOver={onBodyMouseOver}>
          {bones
            ? Array.from({ length: skeletonRows }, (_, i) => (
                <tr key={`sk-${i}`} className={styles.tr} aria-hidden="true" data-skeleton-row="">
                  {renderCols.map((c, ci) => (
                    <td key={c.id} className={styles.td} data-col={c.id} data-align={alignOf(c)}>
                      {boneCell(c, i, ci)}
                    </td>
                  ))}
                </tr>
              ))
            : [
                // Stress round: while windowed, both spacers stay mounted (0px when empty). A spacer that unmounted as
                // the window reached the top or the end moved its start point, which Chrome counts as a layout shift.
                virtual || padTop > 0 ? spacer('top', padTop) : null,
                ...bodyRows,
                virtual || padBottom > 0 ? spacer('bottom', padBottom) : null,
              ]}
        </tbody>
      </EnterContext.Provider>
      {visible.some((c) => c.summary) && !groupBy && !bones && rows.length > 0 ? (
        <tfoot className={styles.tfoot}>
          <tr>
            {renderCols.map((c) => (
              <td key={c.id} className={styles.td} data-col={c.id} data-align={alignOf(c)}>
                {typeof c.summary === 'function' ? c.summary(rows) : c.summary}
              </td>
            ))}
          </tr>
        </tfoot>
      ) : null}
    </table>
  );

  const stateBlock = loading ? null : error ? (
    <div className={styles.state}>
      <ErrorState error={error} compact onRetry={onRetry} title={errorTitle} />
    </div>
  ) : isEmpty ? (
    <div className={styles.state}>
      {emptyNode && typeof emptyNode === 'object' ? (
        emptyNode
      ) : (
        <EmptyState compact title={(emptyNode as string) || 'Nothing to show'} />
      )}
    </div>
  ) : null;

  return (
    <DataTableContext.Provider value={ctxValue}>
      <div
        ref={cardRef}
        className={[styles.card, className].filter(Boolean).join(' ')}
        data-variant={variant}
        data-padding={edgePadding === 'card' ? 'card' : undefined}
        data-density={model.density}
        data-zebra={zebraOn ? '' : undefined}
        data-stripe={stripe === 'report' ? 'report' : undefined}
        data-hover-edge={hoverEdge ? '' : undefined}
        data-testid="data-table"
      >
        <span className={styles.srOnly} aria-live="polite" data-dt-announce="">
          {announcement}
        </span>
        {toolbarNode ? null : <SelectionBar />}
        {toolbarNode}
        {otherKids}
        {banner}
        <div ref={hostRef} className={styles.bodyHost} data-cues={scrollCues ? '' : undefined}>
          {singleTabStop && !cardMode && footerNode ? (
            <button type="button" className={styles.skipLink} onClick={skipToPagination}>
              Skip to pagination
            </button>
          ) : null}
          {progress ? <div className={styles.progress} role="progressbar" aria-label="Refreshing" /> : null}
          {cardMode ? (
            <CardList
              display={display}
              columns={visible}
              rowKey={rowKey}
              selection={selection}
              selected={selected}
              toggleSelect={toggleSelect}
              onOpen={(r, e) => open(r, e)}
              openable={openable}
              rowActions={rowActions}
              renderExpanded={renderExpanded}
              expanded={expanded}
              toggleExpanded={toggleExpanded}
              rowCanExpand={rowCanExpand}
              sort={sort}
              setSort={setSort}
              unsortedOk={unsortedOk}
              sortable={sortable}
              loading={bones}
              skeletonRows={skeletonRows}
              ariaLabel={tableLabel}
              rowState={rowState}
              rowLabel={rowLabel}
              rowProps={rowProps}
              expandLabel={expandLabel}
              expandOnRowClick={expandOnRowClick}
              groupBy={groupBy}
              toggleGroupKey={toggleGroupKey}
              hasChildRows={Boolean(childRows)}
              hostChevron={expandColumn}
              childLabel={childLabel}
              childGroupLabel={childGroupLabel}
              childColumns={cardChildColumns}
            />
          ) : (
            <div
              ref={scrollerRef}
              data-dt-scroller=""
              className={styles.scroller}
              data-rail={overflow && scrollCues ? '' : undefined}
              style={{ '--dt-scroller-width': `${scrollerWidth}px` } as React.CSSProperties}
              tabIndex={overflow ? 0 : undefined}
              role={overflow ? 'region' : undefined}
              aria-label={overflow ? `${tableLabel} (scrollable)` : undefined}
            >
              {tableEl}
              {stateBlock}
            </div>
          )}
          {cardMode ? stateBlock : null}
        </div>
        {overflow && scrollCues && !cardMode ? (
          <div ref={railRef} className={styles.rail} aria-hidden="true" data-testid="table-scroll-rail">
            <div ref={railInnerRef} className={styles.railInner} />
          </div>
        ) : null}
        {footerNode}
      </div>
    </DataTableContext.Provider>
  );
}

function renderBands<R>(
  cols: Column<R>[],
  s: Record<string, string>,
  pins: Record<string, 'start' | 'end' | null>,
  offsets: Record<string, number>,
  lastStart: string | undefined,
  firstEnd: string | undefined,
) {
  // Pseudo (select/expand/actions) columns never carry a group.
  return groupBands(cols, (c) => effectivePin(c, pins)).map((b) => (
    <th
      key={b.key}
      colSpan={b.span}
      scope="colgroup"
      role={b.label ? 'columnheader' : 'presentation'}
      className={s.bandCell}
      data-labelled={b.label ? '' : undefined}
      data-pin={b.pin ?? undefined}
      data-pin-edge={
        b.pin === 'start' && b.lastId === lastStart
          ? 'start'
          : b.pin === 'end' && b.firstId === firstEnd
            ? 'end'
            : undefined
      }
      style={{
        insetInlineStart: b.pin === 'start' ? offsets[b.firstId] : undefined,
        insetInlineEnd: b.pin === 'end' ? offsets[b.lastId] : undefined,
      }}
    >
      {b.label}
    </th>
  ));
}

/* ── Card layout (narrow screens) ──────────────────────────────────────── */

function CardList<R>({
  display,
  columns,
  rowKey,
  selection,
  selected,
  toggleSelect,
  onOpen,
  openable,
  rowActions,
  renderExpanded,
  expanded,
  toggleExpanded,
  rowCanExpand,
  sort,
  setSort,
  unsortedOk,
  sortable,
  loading,
  skeletonRows = 6,
  ariaLabel,
  rowState,
  rowLabel,
  rowProps,
  expandLabel,
  expandOnRowClick,
  groupBy,
  toggleGroupKey,
  hasChildRows,
  hostChevron = true,
  childLabel,
  childGroupLabel,
  childColumns,
}: {
  /** The card draws the expand chevron itself (false when a cell hosts its own toggle). */
  hostChevron?: boolean;
  childGroupLabel?: (row: R) => string;
  hasChildRows?: boolean;
  childLabel?: (row: R, parent: R) => string;
  detailLabel?: (row: R) => string;
  childColumns?: string[];
  display: DisplayRow<R>[];
  columns: Column<R>[];
  rowKey: (r: R) => Key;
  selection?: SelectionConfig<R>;
  selected: Set<Key>;
  toggleSelect: (r: R, on?: boolean) => void;
  onOpen: (r: R, e?: { metaKey?: boolean; ctrlKey?: boolean }) => boolean;
  openable: boolean;
  rowActions?: (r: R) => RowAction<R>[];
  renderExpanded?: (r: R) => ReactNode;
  expanded: Set<Key>;
  toggleExpanded: (r: R) => void;
  rowCanExpand: (r: R) => boolean;
  sort: SortState | null;
  setSort: (s: SortState | null) => void;
  unsortedOk: boolean;
  sortable: (c: Column<R>) => boolean;
  loading?: boolean;
  skeletonRows?: number;
  ariaLabel: string;
  rowState?: (r: R) => RowStateKind | undefined;
  rowLabel?: (r: R) => string;
  rowProps?: (r: R) => Record<string, string | undefined>;
  expandLabel?: (r: R, open: boolean) => string;
  expandOnRowClick?: boolean;
  groupBy?: GroupByConfig<R>;
  toggleGroupKey?: (key: string) => void;
}) {
  const [more, setMore] = useState<Set<Key>>(new Set());
  const sortCols = columns.filter((c) => sortKeyOf(c) && sortable(c));
  const headline = columns.filter((c) => c.priority === 1);
  const body = columns.filter((c) => c.priority === 2);
  const detail = columns.filter((c) => c.priority === 3);
  const lead = headline.find((c) => c.cardTitle) ?? headline[0];
  const restHead = headline.filter((c) => c !== lead);
  // The sort row shows while cards load too, so the first cards do not push the list down (skeleton redesign).
  const sortBar = sortCols.length ? (
    <div className={styles.cardSort}>
      <Select
        label="Sort by"
        triggerVariant="bar"
        showValue="always"
        items={[
          { key: '', label: 'Default' },
          ...sortCols.map((c) => ({ key: sortKeyOf(c) as string, label: headerText(c) })),
        ]}
        value={sort?.key ?? ''}
        onChange={(k) => {
          const col = sortCols.find((c) => sortKeyOf(c) === k);
          setSort(col ? nextSort(null, col, unsortedOk) : null);
        }}
      />
      {sort ? (
        <Button
          variant="neutral"
          onPress={() => setSort({ ...sort, direction: sort.direction === 'asc' ? 'desc' : 'asc' })}
        >
          {sort.direction === 'asc' ? 'Ascending' : 'Descending'}
        </Button>
      ) : null}
    </div>
  ) : null;
  if (loading)
    return (
      <div className={styles.cardsHost}>
        {sortBar}
        <ul className={styles.cards} aria-busy="true" aria-label={ariaLabel}>
          {Array.from({ length: Math.min(skeletonRows, 6) }, (_, i) => (
            <li key={i} className={styles.card2} aria-hidden="true" data-skeleton-row="">
              <div className={styles.cardHead}>
                <div className={styles.cardTitle}>
                  <Bone w={`${45 + ((i * 37) % 35)}%`} />
                </div>
              </div>
              {body.length ? (
                <dl className={styles.cardGrid}>
                  {body.map((c) => (
                    <Fragment key={c.id}>
                      <dt>{headerText(c)}</dt>
                      <dd>
                        <Bone w={`${5 + ((i + c.id.length) % 6)}ch`} />
                      </dd>
                    </Fragment>
                  ))}
                </dl>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <div className={styles.cardsHost}>
      {sortBar}
      <ul className={styles.cards} aria-label={ariaLabel}>
        {display.map((d, di) => {
          if (d.kind === 'child') return null; // drawn inside its parent's card
          if (d.kind === 'group') {
            const sums = columns.filter((c) => c.summary && c.priority && c.priority <= 2);
            return (
              <li key={d.id} className={styles.cardGroup}>
                <span className={styles.cardGroupHead}>
                  {groupBy?.collapsible ? (
                    <AriaButton
                      className={styles.groupToggle}
                      aria-expanded={!d.collapsed}
                      aria-label={`${d.collapsed ? 'Expand' : 'Collapse'} group ${d.groupKey}`}
                      onPress={(e) => keepInPlace(e.target, () => toggleGroupKey?.(d.groupKey))}
                    >
                      <Icon name={d.collapsed ? 'chevron-right' : 'chevron-down'} size={12} />
                    </AriaButton>
                  ) : null}
                  {groupBy ? groupBy.label(d.groupKey, d.rows) : d.groupKey}
                </span>
                {sums.length ? (
                  <span className={styles.cardGroupSums}>
                    {sums.map((c) => (
                      <span key={c.id}>
                        <span className={styles.cardGroupSumLabel}>{headerText(c)}</span>{' '}
                        {typeof c.summary === 'function' ? c.summary(d.rows) : c.summary}
                      </span>
                    ))}
                  </span>
                ) : null}
              </li>
            );
          }
          if (d.kind === 'detail' && hasChildRows) return null; // the strip is drawn inside its card
          if (d.kind === 'detail')
            return (
              <li key={d.id} className={styles.cardDetail}>
                {renderExpanded?.(d.row)}
              </li>
            );
          const r = d.row;
          const kids: Array<Extract<DisplayRow<R>, { kind: 'child' }>> = [];
          let strip: Extract<DisplayRow<R>, { kind: 'detail' }> | null = null;
          if (hasChildRows) {
            let j = di + 1;
            for (; display[j]?.kind === 'child'; j += 1)
              kids.push(display[j] as Extract<DisplayRow<R>, { kind: 'child' }>);
            const after = display[j];
            if (after?.kind === 'detail') strip = after;
          }
          const lineCols = (childColumns ?? [])
            .map((id) => columns.find((c) => c.id === id))
            .filter((c): c is Column<R> => Boolean(c));
          const acts = rowActions?.(r) ?? [];
          const isMore = more.has(d.key);
          const ctx: CellCtx = { index: d.index, density: 'regular', card: true };
          const cellOf = (c: Column<R>) => (c.cell ? c.cell(r, ctx) : defaultCell(c, r));
          return (
            <li
              key={d.id}
              className={styles.card2}
              data-selected={selected.has(d.key) ? '' : undefined}
              data-state={rowState?.(r)}
              data-row-key={String(d.key)}
              data-group-open={kids.length || strip ? '' : undefined}
              aria-level={hasChildRows ? 1 : undefined}
              {...(rowProps?.(r) ?? {})}
              data-clickable={openable ? '' : undefined}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
                if (openable) onOpen(r, e);
                else if (expandOnRowClick) toggleExpanded(r);
              }}
            >
              <div className={styles.cardHead}>
                {selection && (selection.mode ?? 'multiple') === 'multiple' ? (
                  <Checkbox
                    aria-label={rowLabel?.(r) ?? 'Select row'}
                    hideLabel
                    isSelected={selected.has(d.key)}
                    isIndeterminate={!selected.has(d.key) && Boolean(selection.isIndeterminate?.(r))}
                    isDisabled={selection.isDisabled?.(r)}
                    onChange={(on) => toggleSelect(r, on)}
                  />
                ) : null}
                <div className={styles.cardTitle}>{lead ? cellOf(lead) : String(rowKey(r))}</div>
                {renderExpanded && hostChevron && rowCanExpand(r) ? (
                  <IconButton
                    label={
                      expandLabel
                        ? expandLabel(r, expanded.has(d.key))
                        : expanded.has(d.key)
                          ? 'Collapse row'
                          : 'Expand row'
                    }
                    icon={<Icon name={expanded.has(d.key) ? 'chevron-down' : 'chevron-right'} size={12} />}
                    aria-expanded={expanded.has(d.key)}
                    onPress={() => toggleExpanded(r)}
                  />
                ) : null}
                {acts.length ? (
                  <DropdownMenu
                    label="Row actions"
                    trigger={<IconButton label="Row actions" icon="more" />}
                    items={acts.map((a) => ({
                      id: a.id,
                      label: a.label,
                      tone: a.danger ? ('danger' as const) : undefined,
                      disabled: a.disabled,
                    }))}
                    onAction={(id) => acts.find((a) => a.id === id)?.onPress(r)}
                  />
                ) : null}
              </div>
              {restHead.length ? (
                <div className={styles.cardMeta}>
                  {restHead.map((c) => (
                    <span key={c.id}>{cellOf(c)}</span>
                  ))}
                </div>
              ) : null}
              {body.length ? (
                <dl className={styles.cardGrid}>
                  {body.map((c) => (
                    <Fragment key={c.id}>
                      <dt>{headerText(c)}</dt>
                      <dd>{cellOf(c)}</dd>
                    </Fragment>
                  ))}
                </dl>
              ) : null}
              {kids.length ? (
                <div
                  className={styles.cardPassesGroup}
                  role="group"
                  aria-label={childGroupLabel?.(r)}
                  onClick={(e) => e.stopPropagation()}
                >
                  <ul className={styles.cardPasses}>
                    {kids.map((k) => {
                      const kctx: CellCtx = { index: k.index, density: 'regular', card: true };
                      const kcell = (c: Column<R>) => (c.cell ? c.cell(k.row, kctx) : defaultCell(c, k.row));
                      const lineHead = headline.filter((c) => c.id !== 'actions');
                      return (
                        <li
                          key={k.id}
                          className={styles.cardPass}
                          data-child=""
                          data-selected={selected.has(k.key) ? '' : undefined}
                          data-row-key={String(k.key)}
                          aria-level={2}
                          aria-posinset={k.posinset}
                          aria-setsize={k.setsize}
                          aria-label={childLabel?.(k.row, r)}
                          {...(rowProps?.(k.row) ?? {})}
                        >
                          <span className={styles.cardPassHead}>
                            {selection && (selection.mode ?? 'multiple') === 'multiple' ? (
                              <Checkbox
                                aria-label={rowLabel?.(k.row) ?? 'Select row'}
                                hideLabel
                                isSelected={selected.has(k.key)}
                                isDisabled={selection.isDisabled?.(k.row)}
                                onChange={(on) => toggleSelect(k.row, on)}
                              />
                            ) : null}
                            {lineHead.map((c) => (
                              <span key={c.id}>{kcell(c)}</span>
                            ))}
                          </span>
                          <span className={styles.cardPassActions}>
                            {headline
                              .filter((c) => c.id === 'actions')
                              .map((c) => (
                                <span key={c.id}>{kcell(c)}</span>
                              ))}
                          </span>
                          {lineCols.length ? (
                            <span className={styles.cardScore}>
                              {lineCols.map((c) => (
                                <Fragment key={c.id}>
                                  {c.id.startsWith('metric-') ? (
                                    <span className={styles.cardScoreLabel}>{headerText(c)}</span>
                                  ) : null}
                                  {kcell(c)}
                                </Fragment>
                              ))}
                            </span>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}
              {strip ? <div className={styles.cardStrip}>{renderExpanded?.(strip.row)}</div> : null}
              {detail.length ? (
                <>
                  {isMore ? (
                    <dl className={styles.cardGrid}>
                      {detail.map((c) => (
                        <Fragment key={c.id}>
                          <dt>{headerText(c)}</dt>
                          <dd>{cellOf(c)}</dd>
                        </Fragment>
                      ))}
                    </dl>
                  ) : null}
                  <Button
                    variant="neutral"
                    aria-expanded={isMore}
                    onPress={(e) => {
                      const toggle = () =>
                        setMore((s) => {
                          const n = new Set(s);
                          if (n.has(d.key)) n.delete(d.key);
                          else n.add(d.key);
                          return n;
                        });
                      // Less removes the fields above the button: hold the button so the card does not jump up
                      if (isMore) keepInPlace(e.target, toggle);
                      else toggle();
                    }}
                  >
                    {isMore ? 'Less' : 'More'}
                  </Button>
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
