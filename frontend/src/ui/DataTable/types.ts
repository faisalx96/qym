import type { ReactNode } from 'react';

/** Row identity (matches React Aria's Key so existing Set<Key> state keeps working). */
export type Key = string | number;

export type Density = 'compact' | 'regular' | 'comfortable';
export type CellType =
  'text' | 'id' | 'number' | 'score' | 'delta' | 'date' | 'duration' | 'status' | 'tags' | 'actions';

export interface SortState {
  key: string;
  direction: 'asc' | 'desc';
}

export interface SortSpec<R> {
  key: string;
  /** Direction of the first click (default asc). */
  first?: 'asc' | 'desc';
  /** Client-side comparator (ascending); used when the table sorts itself. */
  compare?: (a: R, b: R) => number;
}

export interface CellCtx {
  index: number;
  density: Density;
  /** True inside the stacked card layout (below 640 px). */
  card: boolean;
}

export interface Column<R> {
  id: string;
  header?: ReactNode;
  /** Plain-text name (card-mode keys, header aria-label, column menu) when `header` is not a string. */
  label?: string;
  /** HelpMarker-style hint rendered after the header text (title attribute). */
  hint?: string;
  /** Header band, e.g. 'Metrics'. Adjacent columns of one group share the band. */
  group?: string;
  type?: CellType;
  accessor?: (r: R) => unknown;
  cell?: (r: R, ctx: CellCtx) => ReactNode;
  /** Muted second line (forces at least the regular row height). */
  secondary?: (r: R) => ReactNode;
  sort?: string | SortSpec<R>;
  width?: number;
  minWidth?: number;
  maxWidth?: number;
  /** Absorbs leftover width unless the user resized it. */
  flex?: boolean;
  /**
   * `false`: the column keeps its content width (declared width without the content fit) when the table is wider than
   * its columns; the spare width goes to the other columns. Default: it takes a share in proportion to its width.
   */
  grow?: boolean;
  pin?: 'start' | 'end';
  /** The column keeps its declared position: not reorderable in the Columns menu, ignores the saved order. */
  lockOrder?: boolean;
  resizable?: boolean;
  hideable?: boolean;
  defaultHidden?: boolean;
  /** Card mode: 1 = headline, 2 = body grid, 3 = detail only. Unset = not shown in cards. */
  priority?: 1 | 2 | 3;
  /** Card mode: this column leads the card (default: the first priority-1 column). */
  cardTitle?: boolean;
  /**
   * The row's primary text (cv4 F4): the cell gets `data-row-primary`, so its text turns accent while the row is hovered
   * or holds keyboard focus. Default: in a clickable row (rowHref, onRowOpen, selectOnRowClick, expandOnRowClick) the
   * `cardTitle` column, else the first priority-1 column. `true` picks a column; `false` stops the default one.
   */
  primary?: boolean;
  truncate?: 'end' | 'middle';
  /**
   * Wrap the text and clamp it to the lines of the row density (cv4 X6): compact 1, regular 2, comfortable 5
   * (`WRAP_LINES` in DataTable.tsx). A comfortable row of a table with a wrapping column is at least four lines high. A number caps the
   * lines at every density. A wrapping column never forces one row height for all densities.
   */
  wrap?: boolean | number;
  summary?: ReactNode | ((rows: R[]) => ReactNode);
  /** A filter targets this column: dot in the header. */
  filtered?: boolean;
  /** Overrides the alignment derived from `type`. */
  align?: 'start' | 'center' | 'end';
  /** Overrides the mono default derived from `type`. */
  mono?: boolean;
  /** Icon/actions column: header text is visually hidden. */
  hideLabel?: boolean;
  /**
   * 'as-written' keeps the header in the case it is written, for a unit or a percentile (p50, p95, p99, ms), which the
   * stat rule writes in lower case (§3.3); the header keeps the rest of the header type. Default 'upper'.
   */
  headerCase?: 'upper' | 'as-written';
  /**
   * Fold a pinned-end column (an actions column) while the scroller still has columns past its end edge: each row
   * shows one small button with this accessible name that opens the cell in place, and the rest of the cell is
   * see-through. Scrolled to the end, or with no overflow, the column renders as usual. Return '' for a row with
   * nothing to act on (see-through, no handle).
   */
  foldLabel?: (row: R) => string;
  /**
   * A pinned-end column whose cell holds only the row's `RowMenu` handle (the runs Actions column, owner decision
   * Nov 1): like a fold column it is see-through while columns remain past the end (no line, no shade, clicks pass,
   * the title hidden), and it renders as usual at the end. The handle shows on the hovered or focused row.
   */
  menuColumn?: boolean;
}

export interface RowAction<R> {
  id: string;
  label: string;
  /** An Icon name or a node. */
  icon?: string | ReactNode;
  /** Primary actions render as icon buttons; the rest go to the overflow menu. */
  primary?: boolean;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
  onPress: (row: R) => void;
}

/** `off`: an item that is normally on is revoked, disabled or archived; the row's text steps down the ramp (§3.3). */
export type RowStateKind = 'error' | 'warn' | 'live' | 'new' | 'off';

export interface SelectionConfig<R> {
  selected: Set<Key>;
  onChange: (keys: Set<Key>) => void;
  mode?: 'multiple' | 'single';
  /** Rows that cannot be selected (the checkbox is disabled, the row stays otherwise usable). */
  isDisabled?: (row: R) => boolean;
  /** Partly selected (e.g. some passes of a repeat run): indeterminate checkbox. */
  isIndeterminate?: (row: R) => boolean;
  /** Server-paged tables: "Select all N matching" banner after a page is selected. */
  selectAllMatching?: { total: number; onSelectAll: () => void; noun?: string };
  /**
   * A selection kept across searches, filters and pages: how many selected rows are not on screen. The count reads
   * "5 selected (2 not shown)", and the "Select all N" banner compares N with the rows selected on screen.
   */
  notShown?: number;
}

export interface GroupByConfig<R> {
  key: (row: R) => string;
  label: (key: string, rows: R[]) => ReactNode;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
}

/** One physical body row after grouping/expansion. */
export type DisplayRow<R> =
  | { kind: 'group'; id: string; groupKey: string; rows: R[]; collapsed: boolean }
  | { kind: 'row'; id: string; key: Key; row: R; index: number }
  | {
      kind: 'child';
      id: string;
      key: Key;
      row: R;
      /** Index of the parent row among data rows (cells read it as their row index). */
      index: number;
      parentKey: Key;
      parentRow: R;
      /** 1-based position among the parent's children and the number of children (aria-posinset / setsize). */
      posinset: number;
      setsize: number;
    }
  | { kind: 'detail'; id: string; key: Key; row: R };

/**
 * Child rows of an expanded row: ordinary rows of the same table (same columns, order, widths, frozen set).
 * `detail` (default true) also draws the row's `renderExpanded` block after the last child.
 */
export interface ChildRows<R> {
  rows: R[];
  /** aria-setsize of the children when it is not rows.length (queued passes count). */
  setsize?: number;
  detail?: boolean;
}
