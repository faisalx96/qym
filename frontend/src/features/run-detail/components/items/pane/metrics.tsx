/**
 * The metrics of an item as one table: name, score (one column per pass in view and the mean for a multi-pass item),
 * the pass threshold and the reason, all on one line at every width: the pane grows to the table (up to 75% of the
 * page), then the table scrolls sideways with the arrow and the name pinned (I16). What a scorer recorded beside
 * the reason (its model, a rubric, a table of mismatches) shows under the metric over the full width of the table:
 * short facts first, then text, then tables. With several passes in view the reasons and the details show there too,
 * one column per pass. The details are closed until the reader opens one metric (its row) or all of them.
 */
import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  type UIEvent,
} from 'react';
import { keepInPlace } from '@/lib/keepInPlace';
import { keyWithBreaks } from '@/lib/keyBreaks';
import { SCORE_EDIT_HINTS, isInternalMetaKey, type MetricSpec } from '@/lib/metrics';
import { readLocal, writeLocal } from '@/lib/storage';
import { textDirAttrs } from '@/lib/text';
import { Button, ScoreValue, SectionBoundary, SegmentedControl, StateTag, Tag } from '@/ui';
import { useRunPage } from '../../../RunContext';
import type { Row } from '../../../types';
import { ScoreEditor } from '../ScoreEditor';
import { Act } from './actions';
import { PaneSection, PassGlyph } from './blocks';
import {
  editTooltip,
  extraMeta,
  metaOf,
  reasonOf,
  type ItemData,
  type ItemPass,
  type MetricRow,
} from './model';
import { FieldList } from './values';
import { usePaneGrow } from './width';
import s from './pane.module.css';

/* ---------- the "details open" preference (one for every pane) ---------- */

const DETAILS_KEY = 'qym:item-pane:details';
const detailSubs = new Set<() => void>();
let detailMemory: boolean | null = null;

export function useDetailsOpen(): [boolean, (open: boolean) => void] {
  const open = useSyncExternalStore(
    (f) => {
      detailSubs.add(f);
      return () => detailSubs.delete(f);
    },
    () => detailMemory ?? readLocal(DETAILS_KEY) === 'open',
  );
  const set = (next: boolean) => {
    detailMemory = next;
    writeLocal(DETAILS_KEY, next ? 'open' : null);
    detailSubs.forEach((f) => f());
  };
  return [open, set];
}

/** What a judge recorded beside the reason, without the platform's own bookkeeping keys. */
export function detailsOf(meta: Record<string, unknown>, hidden: Set<string>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(extraMeta(meta)).filter(
      ([k, v]) => !isInternalMetaKey(k) && !hidden.has(k) && v !== null && v !== undefined && v !== '',
    ),
  );
}

export function initialFor(cell: MetricRow['cells'][number]): string {
  if (cell.value === null) return '';
  if (cell.type === 'score') return String(Math.round(cell.value * 1000) / 10) + '%';
  if (cell.type === 'boolean')
    return cell.value >= 0.9999 ? 'true' : cell.value <= 0.0001 ? 'false' : String(cell.value);
  return String(cell.value);
}

export function Score({ cell, verdict }: { cell: MetricRow['cells'][number]; verdict: boolean | null }) {
  return (
    <ScoreValue
      variant="pill"
      value={cell.value}
      type={cell.type}
      direction={cell.direction}
      error={cell.error}
      marker={cell.marker}
      text={cell.text}
      verdict={verdict === null ? null : verdict ? 'pass' : 'fail'}
      className={s.score}
    />
  );
}

/* ---------- score edit ---------- */

/** What the score field takes, by the kind of the metric: one quiet line under the platform's score editor. */
export function ScoreHint({ spec }: { spec: MetricSpec | undefined }) {
  const kind = spec?.score_type && spec.score_type in SCORE_EDIT_HINTS ? spec.score_type : 'legacy';
  return <p className={s.hint}>{SCORE_EDIT_HINTS[kind]}</p>;
}

/** The platform's score editor (same request, same checks, same buttons) with the hint line of the pane. */
export function ScoreEdit({
  row,
  item,
  metric,
  spec,
  initial,
  passNumber,
  edited,
  onDone,
}: {
  row: Row;
  item: ItemData;
  metric: string;
  spec: MetricSpec | undefined;
  initial: string;
  passNumber: number | null;
  edited: boolean;
  onDone: () => void;
}) {
  const { payload } = useRunPage();
  return (
    <div className={s.edit}>
      <ScoreEditor
        runId={item.runId}
        filePath={payload.run.file_path ?? payload.run.run_id}
        row={row}
        metric={metric}
        spec={spec}
        initial={initial}
        passNumber={passNumber}
        passVersion={item.model.passRevision}
        edited={edited}
        onDone={onDone}
      />
      <ScoreHint spec={spec} />
    </div>
  );
}

/* ---------- the table ---------- */

/** What decides the columns of the metrics table. */
export interface MetricColumnsInput {
  /** Several passes in view (a score column per pass, then the mean). */
  multi: boolean;
  /** The score columns: one, or the passes in view plus the mean. */
  scores: number;
  /** A metric of the item has a pass threshold: the Pass if column. */
  passIf: boolean;
  /** A reason column (one pass in view and a reason or a scorer error to show). */
  reason: boolean;
  /** The width in px the longest metric name needs on one line (measured); the name column is at least this wide. */
  name?: number;
  /** The smallest score column in px (the compare pane: the pill and its change against the baseline). */
  scoreMin?: number;
  /**
   * The compare pane: the name column gives way first. Its floor is this many px (a longer name wraps, the measured
   * width is not kept) and it takes a small share of the free width, so the run names in the score heads keep theirs.
   */
  nameFloor?: number;
}

/** The one column layout of the table (pane.module.css `.mgrid`): every metric is one line at every width (I16). */
export interface MetricColumns {
  /** The complete `grid-template-columns`. */
  template: string;
  /** How many tracks the template makes (the sheet puts its column gap between them). */
  tracks: number;
  /** The smallest width of all the tracks together, in px: below it (plus gaps and padding) the table scrolls. */
  min: number;
}

/** The arrow column and the action column at the two ends of a row (the sheet pins the arrow and the name by it). */
const EDGE = 24;
/** The smallest width of the metric name column. */
const NAME_MIN = 148;
/** The widest the longest name may make the column; only a name longer than this wraps (never cut). */
const NAME_MAX = 360;
/** A score column: the widest score pill (`100.0%`) and its tint. */
const SCORE_PILL = 68;
const PASS_IF = 64;
/** The reason column: a few words a line, so a short reason stays short. */
const REASON_MIN = 200;

/**
 * The column template as a complete track list (I13, the malformed metrics table): every track is written out here,
 * with the number of score columns in the text, so no template depends on a custom property that may be empty or
 * missing. An optional column built in CSS (`var(--c-reason)` with no value: React 18 trims a blank inline value
 * and drops the property) made the template invalid, and every cell of a row stacked in one column.
 *
 * One layout for every width (I16, "i want that in one line"): the arrow, the name, a score per pass in view and the
 * mean, Pass if, the reason and the edit button share one line. Every track has a smallest width; the pane grows to
 * the sum (`min`), and past 75% of the page the table scrolls sideways with the arrow and the name pinned.
 */
export function metricColumns({
  multi,
  scores,
  passIf,
  reason,
  name,
  scoreMin,
  nameFloor,
}: MetricColumnsInput): MetricColumns {
  const n = Number.isFinite(scores) && scores >= 1 ? Math.floor(scores) : 1;
  const SCORE_MIN =
    scoreMin !== undefined && Number.isFinite(scoreMin)
      ? Math.max(SCORE_PILL, Math.ceil(scoreMin))
      : SCORE_PILL;
  const yields = nameFloor !== undefined && Number.isFinite(nameFloor) && nameFloor >= SCORE_PILL;
  // the longest name stays on one line (the pane grows for it), up to NAME_MAX; on the compare pane it gives way first
  const nameMin = yields
    ? Math.ceil(nameFloor)
    : Math.min(NAME_MAX, Math.max(NAME_MIN, Number.isFinite(name) ? Math.ceil(name as number) : 0));
  const nameShare = yields ? '0.5fr' : '1.4fr';
  const passIfTrack = passIf ? ` ${PASS_IF}px` : '';
  const template =
    multi && !reason
      ? // several passes and no reason column: the score columns share the free width, near their names
        `${EDGE}px minmax(${nameMin}px, ${nameShare}) repeat(${n}, minmax(${SCORE_MIN}px, 1fr))${passIfTrack} ${EDGE}px`
      : `${EDGE}px minmax(${nameMin}px, 0.8fr) repeat(${n}, ${SCORE_MIN}px)${passIfTrack}` +
        `${reason ? ` minmax(${REASON_MIN}px, 2fr)` : ''} ${EDGE}px`;
  return {
    template,
    tracks: 3 + n + (passIf ? 1 : 0) + (reason ? 1 : 0),
    min: 2 * EDGE + nameMin + n * SCORE_MIN + (passIf ? PASS_IF : 0) + (reason ? REASON_MIN : 0),
  };
}

/** The template as the inline custom property the sheet reads (always set and never empty). */
export function columnStyle(cols: MetricColumns): CSSProperties {
  return { ['--m-cols' as string]: cols.template } as CSSProperties;
}

/**
 * The pane width the table needs to show on one line without a sideways scroll: the smallest width of its tracks, the
 * sheet's gaps and padding (read from the head row), and what lies between the pane's edges and the table.
 */
export function neededPaneWidth(cols: MetricColumns, grid: HTMLElement, pane: HTMLElement): number | null {
  const head = grid.firstElementChild;
  if (!(head instanceof HTMLElement) || !grid.clientWidth) return null;
  const css = getComputedStyle(head);
  const px = (v: string) => Number.parseFloat(v) || 0;
  const table =
    cols.min + px(css.columnGap) * (cols.tracks - 1) + px(css.paddingInlineStart) + px(css.paddingInlineEnd);
  return Math.ceil(table + pane.getBoundingClientRect().width - grid.clientWidth);
}

/**
 * The width the longest metric name needs on one line: its text in the name's own font, plus a tag beside it. Measured
 * again when the names change and when the fonts have loaded. Undefined where the text cannot be measured.
 */
function useNameWidth(grid: RefObject<HTMLDivElement | null>, key: string): number | undefined {
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el || typeof CanvasRenderingContext2D === 'undefined') return undefined;
    let live = true;
    const measure = () => {
      const names = el.querySelectorAll<HTMLElement>('[data-part="metric-name"]');
      const ctx = document.createElement('canvas').getContext('2d');
      if (!live || !names.length || !ctx) return;
      const css = getComputedStyle(names[0]!);
      ctx.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
      let max = 0;
      names.forEach((n) => {
        const tag = n.nextElementSibling;
        const extra = tag ? tag.getBoundingClientRect().width + (Number.parseFloat(css.fontSize) || 12) : 0;
        max = Math.max(max, ctx.measureText(n.textContent ?? '').width + extra);
      });
      setWidth(Math.ceil(max) + 2);
    };
    measure();
    void document.fonts?.ready.then(measure);
    return () => {
      live = false;
    };
  }, [grid, key]);
  return width;
}

/**
 * Tell a growing pane (the run page's item pane) the width the table needs, now and whenever the table's box
 * changes. The need is withdrawn when the layout changes (a pass leaves the view) or the table goes away.
 */
function useGrowToTable(cols: MetricColumns, grid: RefObject<HTMLDivElement | null>, active: boolean) {
  const grow = usePaneGrow();
  const { template } = cols;
  const latest = useRef(cols);
  useLayoutEffect(() => {
    latest.current = cols;
  });
  useLayoutEffect(() => {
    const el = grid.current;
    if (!grow || !el || !active) return undefined;
    const measure = () => {
      const pane = grow.pane();
      const need = pane ? neededPaneWidth(latest.current, el, pane) : null;
      if (need !== null) grow.need(template, need);
    };
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      grow.need(template, null);
    };
  }, [grow, grid, template, active]);
}

/** Marks the table while it is scrolled sideways: the pinned name then shows its edge (also the compare pane). */
export function markScrolled(e: UIEvent<HTMLElement>) {
  const el = e.currentTarget;
  el.toggleAttribute('data-scrolled', Math.abs(el.scrollLeft) > 0);
}

export interface MetricsProps {
  row: Row;
  item: ItemData;
  /** The passes in view (the pass toggles of the pane); a single-pass item has one. */
  open: number[];
}

/** A click on a row opens it, unless it lands on a control, inside the opened details or ends a text selection. */
function rowClickToggles(e: MouseEvent<HTMLElement>): boolean {
  const target = e.target as Element;
  if (
    target.closest(
      'button, a, input, textarea, select, [role="button"], [role="radio"], [data-part="metric-details"]',
    )
  )
    return false;
  if (target.closest('[data-editing]')) return false;
  const selection = typeof window === 'undefined' ? null : window.getSelection();
  return !(selection && !selection.isCollapsed && selection.toString().trim());
}

/** One column of the opened row of a metric: the reason and the details of one pass (run page) or one run (compare). */
export interface MetricDetailColumn {
  key: string;
  /** What the column is: the pass with its verdict glyph, or the run with its tag. */
  head: ReactNode;
  /** Its name in words ("pass 2", or the run's label): the group and its details are named with it. */
  name: string;
  /** The task failed: no score and no reason. */
  taskError: boolean;
  reason: string;
  failing: boolean;
  error: boolean;
  details: Record<string, unknown>;
}

/** One metric of the table, ready to draw. */
export interface MetricGridRow {
  metric: string;
  /** The page metric: it decides the item's Pass or Fail. */
  isPage: boolean;
  /** The title of the "edited" tag; null when no score of the metric was edited. */
  edited: string | null;
  /** A score of the metric is below its threshold: the row takes the failing wash. */
  failing: boolean;
  /** One node per score column, in the order of the heads. */
  scores: ReactNode[];
  /** "≥ 70%"; empty when the metric has no pass threshold. */
  passIf: string;
  /** One column in view (`single`): the reason in the reason column. */
  reason: { text: string; failing: boolean; error: boolean } | null;
  /** What opens under the row: a column per pass or run in view (`single`: the details of the one in view). */
  details: MetricDetailColumn[];
  expandable: boolean;
  /** The name of the edit button; null when no score of the metric can be edited here. */
  editLabel: string | null;
  /** The score editor, with what picks the pass or the run it writes to; `done` closes it. */
  editor: (done: () => void) => ReactNode;
}

export interface MetricGridProps {
  /** The name of the table for a screen reader. */
  label: string;
  /** Several passes or runs in view: a score column for each, then the mean. */
  multi: boolean;
  /** One pass or run in view: its reason has a column, its details open under the row as one list. */
  single: boolean;
  /** The heads of the score columns, in order. */
  heads: Array<{ key: string; node: ReactNode }>;
  /** The head of the reason column (`single` and a reason to show); null: no reason column. */
  reasonHead: string | null;
  rows: MetricGridRow[];
  /** Why the item has no scores to show; the table then shows this line only. */
  none: string | null;
  /** After the title of the section: a result or a problem count. */
  description: ReactNode;
  /** The smallest score column in px (`metricColumns`). */
  scoreMin?: number;
  /** The name column gives way first, down to this many px (`metricColumns`; the compare pane). */
  nameFloor?: number;
}

/**
 * The metrics table of an item pane, drawn from rows that are ready to show: the run page (a column per pass) and the
 * compare page (a column per run, the baseline first) both draw it, so the two read and work the same way: value
 * pills, the mean, Pass if, a row that opens to the reasons and what the scorer recorded, Expand all, one edit button
 * per metric.
 */
export function MetricGrid({
  label,
  multi,
  single,
  heads,
  reasonHead,
  rows,
  none,
  description,
  scoreMin,
  nameFloor,
}: MetricGridProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useDetailsOpen();
  // a metric closed or opened on its own, until the header button moves them all again
  const [own, setOwn] = useState<Record<string, boolean>>({});
  const expandable = rows.filter((r) => r.expandable);
  const isOpen = (metric: string) => own[metric] ?? detailsOpen;
  const allOpen = expandable.length > 0 && expandable.every((r) => isOpen(r.metric));
  const anyPassIf = rows.some((r) => r.passIf);
  const anyReason = reasonHead !== null;
  const toggle = (metric: string, next: boolean) => setOwn((cur) => ({ ...cur, [metric]: next }));
  // one line per metric at every width (I16): the pane grows to the table, then the table scrolls in its block
  const gridRef = useRef<HTMLDivElement>(null);
  const nameKey = rows.map((r) => `${r.metric}${r.edited !== null ? '*' : ''}`).join('|');
  const nameWidth = useNameWidth(gridRef, nameKey);
  const cols = metricColumns({
    multi,
    scores: heads.length,
    passIf: anyPassIf,
    reason: anyReason,
    name: nameWidth,
    scoreMin,
    nameFloor,
  });
  useGrowToTable(cols, gridRef, none === null);

  const head: ReactNode = (
    <div className={s.mhead} role="row">
      <span role="columnheader" className={s.leadCell} />
      <span role="columnheader" className={s.mtitle}>
        Metric
      </span>
      {none !== null ? null : (
        <>
          {heads.map((h) => (
            <span key={h.key} role="columnheader" data-center="">
              {h.node}
            </span>
          ))}
          {anyPassIf ? (
            <span role="columnheader" data-center="">
              Pass if
            </span>
          ) : null}
          {anyReason ? (
            <span role="columnheader" className={s.reasonHead}>
              {reasonHead}
            </span>
          ) : null}
          <span role="columnheader" className={s.actionCell} />
        </>
      )}
    </div>
  );

  return (
    <PaneSection
      title="Metrics"
      part="metrics-section"
      collapsible
      description={none !== null ? null : description}
      aside={
        // the details of every metric open or close at once: a labelled button, not an arrow
        expandable.length && none === null ? (
          <Button
            size="sm"
            variant="neutral"
            aria-expanded={allOpen}
            onPress={(e) =>
              keepInPlace(e.target, () => {
                setDetailsOpen(!allOpen);
                setOwn({});
              })
            }
          >
            {allOpen ? 'Collapse all' : 'Expand all'}
          </Button>
        ) : undefined
      }
    >
      <section className={s.block} data-tone="neutral" data-part="metrics" aria-label="Metrics">
        <div
          ref={gridRef}
          className={s.mgrid}
          data-multi={multi ? '' : undefined}
          data-noreason={anyReason ? undefined : ''}
          role="table"
          aria-label={label}
          // the complete column template: one line per metric at every width
          style={columnStyle(cols)}
          onScroll={markScrolled}
        >
          {head}
          {none !== null ? (
            <p className={s.mnone}>{none}</p>
          ) : (
            rows.map((r) => {
              const isEditing = editing === r.metric;
              const opened = r.expandable && isOpen(r.metric);
              const lone = single ? (r.details[0] ?? null) : null;
              return (
                // the whole row opens its details; the arrow that leads it is the same control for the keyboard
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- the lead arrow is the keyboard control of the row
                <div
                  key={r.metric}
                  className={s.mrow}
                  role="row"
                  data-failing={r.failing ? '' : undefined}
                  data-editing={isEditing ? '' : undefined}
                  data-expandable={r.expandable ? '' : undefined}
                  data-open={opened ? '' : undefined}
                  onClick={r.expandable ? (e) => rowClickToggles(e) && toggle(r.metric, !opened) : undefined}
                >
                  {/* the arrow leads the row, as a disclosure: it opens what the scorer recorded for the metric */}
                  <span role="cell" className={s.leadCell}>
                    {r.expandable ? (
                      <Act
                        label={`${opened ? 'Hide' : 'Show'} the details of ${r.metric}`}
                        icon={opened ? 'chevron-down' : 'chevron-right'}
                        aria-expanded={opened}
                        onPress={() => toggle(r.metric, !opened)}
                      />
                    ) : null}
                  </span>
                  <span role="cell" className={s.nameCell}>
                    <span
                      className={s.metricName}
                      data-part="metric-name"
                      data-page={r.isPage ? '' : undefined}
                      title={r.isPage ? 'The page metric: it decides Pass or Fail' : undefined}
                    >
                      {keyWithBreaks(r.metric)}
                    </span>
                    {r.edited !== null ? (
                      <Tag kind="accent" tone="warning" title={r.edited}>
                        edited
                      </Tag>
                    ) : null}
                  </span>
                  {r.scores.map((node, n) => (
                    <span key={heads[n]?.key ?? n} role="cell" data-center="">
                      <span className={s.cellScore}>{node}</span>
                    </span>
                  ))}
                  {anyPassIf ? (
                    <span role="cell" data-center="" className={s.passIf}>
                      {r.passIf}
                    </span>
                  ) : null}
                  {anyReason || isEditing ? (
                    <div role="cell" className={s.reasonCell}>
                      {isEditing ? (
                        <div className={s.editStack}>{r.editor(() => setEditing(null))}</div>
                      ) : r.reason ? (
                        <ReasonText text={r.reason.text} failing={r.reason.failing} error={r.reason.error} />
                      ) : null}
                    </div>
                  ) : null}
                  <span role="cell" className={s.actionCell}>
                    {r.editLabel !== null ? (
                      <Act
                        tile
                        label={r.editLabel}
                        icon="edit"
                        active={isEditing}
                        onPress={() => setEditing(isEditing ? null : r.metric)}
                      />
                    ) : null}
                  </span>
                  {opened ? (
                    <div
                      role="cell"
                      className={s.mdetail}
                      data-part="metric-details"
                      data-cols={single ? undefined : r.details.length}
                    >
                      {/* a crash in what one scorer recorded stays in its details (I14), never blanks the table */}
                      <SectionBoundary name={`the details of ${r.metric}`}>
                        {single ? (
                          <FieldList data={lone?.details ?? {}} label={`Details of ${r.metric}`} detail />
                        ) : (
                          r.details.map((x) => <DetailColumn key={x.key} metric={r.metric} x={x} />)
                        )}
                      </SectionBoundary>
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </section>
    </PaneSection>
  );
}

export function MetricTable({ row, item, open }: MetricsProps) {
  const [editPass, setEditPass] = useState<number | null>(null);
  const { passes, multi } = item;
  // the passes in view, in pass order, with their place in the cells of a metric
  const inView = passes.map((p, i) => ({ p, i })).filter(({ p }) => !multi || open.includes(p.pass));
  if (!inView.length) inView.push({ p: passes[0]!, i: 0 });
  const one = inView.length === 1 ? inView[0]! : null;
  const hidden = item.ui.hiddenMetricFields;

  const rows = item.metrics.map((m) => {
    const perPass = inView.map(({ p, i }) => {
      const meta = metaOf(p.scoped, m.metric);
      return {
        p,
        i,
        meta,
        reason: p.taskError ? '' : reasonOf(meta),
        details: p.taskError ? {} : detailsOf(meta, hidden),
        cell: m.cells[i]!,
        failing: m.verdicts[i] === false,
      };
    });
    const failing = perPass.some((x) => x.failing);
    // one pass in view: its reason has a column, its details open under the row
    // several: the reasons and the details open under the row, one column per pass
    const expandable = one
      ? Object.keys(perPass[0]!.details).length > 0
      : perPass.some((x) => x.reason || x.cell.error || Object.keys(x.details).length > 0);
    return { m, perPass, failing, expandable };
  });
  const below = rows.filter((r) => r.failing).length;
  // the reason column shows only when a metric has a reason (or a scorer error to report); Pass if, a threshold
  const anyReason =
    !!one && !one.p.taskError && rows.some((r) => r.perPass[0]!.reason || r.perPass[0]!.cell.error);
  // a pass whose task failed has no reasons: the block says so once, the Output block shows the error
  const taskError = one?.p.taskError ? 'Task error' : null;
  // the pass a score edit writes to: the one in view, or the one picked above the editor
  const firstBad = inView.find(({ p }) => p.kind !== 'pass')?.p.pass;
  const editTarget = one
    ? one.p.pass
    : editPass !== null && inView.some(({ p }) => p.pass === editPass)
      ? editPass
      : (firstBad ?? inView[0]!.p.pass);
  const passHead = (p: ItemPass) => (
    <span className={s.passOpt}>
      Pass {p.pass}
      <PassGlyph pass={p} />
    </span>
  );
  const heads = multi
    ? [
        ...inView.map(({ p }) => ({ key: `pass-${p.pass}`, node: passHead(p) })),
        { key: 'mean', node: 'Mean' },
      ]
    : [{ key: 'score', node: 'Score' }];

  const gridRows = rows.map(({ m, perPass, failing, expandable }): MetricGridRow => {
    const lone = one ? perPass[0]! : null;
    const target = perPass.find((x) => x.p.pass === editTarget) ?? perPass[0]!;
    return {
      metric: m.metric,
      isPage: m.isPage,
      edited: perPass.some((x) => x.cell.edited) ? editTooltip(target.meta) : null,
      failing,
      scores: multi
        ? [
            ...perPass.map((x) => <Score key={x.p.pass} cell={x.cell} verdict={m.verdicts[x.i] ?? null} />),
            <Score key="mean" cell={m.mean} verdict={m.meanVerdict} />,
          ]
        : [<Score key="score" cell={lone!.cell} verdict={m.verdicts[lone!.i] ?? null} />],
      passIf: m.passIf,
      reason:
        anyReason && lone && !lone.p.taskError
          ? { text: lone.reason, failing: lone.failing, error: !!lone.cell.error }
          : null,
      details: perPass.map((x) => ({
        key: String(x.p.pass),
        head: passHead(x.p),
        name: `pass ${x.p.pass}`,
        taskError: x.p.taskError,
        reason: x.reason,
        failing: x.failing,
        error: !!x.cell.error,
        details: x.details,
      })),
      expandable,
      editLabel: item.canEdit
        ? `Edit the ${m.metric} score${multi && one ? ` of pass ${one.p.pass}` : ''}`
        : null,
      editor: (done) => (
        <>
          {one ? null : (
            <SegmentedControl
              label="Pass to edit"
              value={String(editTarget)}
              onChange={(v) => setEditPass(Number(v))}
              options={perPass.map((x) => ({
                value: String(x.p.pass),
                label: `Pass ${x.p.pass}`,
              }))}
            />
          )}
          <ScoreEdit
            key={editTarget}
            row={row}
            item={item}
            metric={m.metric}
            spec={item.model.metricSpecs[m.metric]}
            initial={initialFor(target.cell)}
            passNumber={multi ? editTarget : item.model.viewPass}
            edited={target.cell.edited}
            onDone={done}
          />
        </>
      ),
    };
  });

  return (
    <MetricGrid
      label="Metrics"
      multi={multi}
      single={!!one}
      heads={heads}
      reasonHead={anyReason ? (multi ? `Reason, pass ${one!.p.pass}` : 'Reason') : null}
      rows={gridRows}
      none={
        item.restricted
          ? 'Scores are hidden for this run'
          : item.noScores
            ? 'No scores: this item gave no output to score'
            : null
      }
      description={
        // a result is a StateTag; a problem count is a count tag in its tone (§3.3)
        taskError ? (
          <StateTag tone="danger">{taskError}</StateTag>
        ) : below ? (
          <Tag kind="count" tone="danger" data-count="failed">
            {below} failed
          </Tag>
        ) : null
      }
    />
  );
}

function ReasonText({ text, failing, error }: { text: string; failing: boolean; error: boolean }) {
  const fallback = error ? 'The scorer failed on this metric' : 'No reason was recorded';
  return (
    <p
      className={s.reason}
      data-strong={failing ? '' : undefined}
      data-empty={text ? undefined : ''}
      {...textDirAttrs(text)}
    >
      {text || fallback}
    </p>
  );
}

/** The reason and the details of one metric for one pass (or run) in view: one column of the opened row. */
function DetailColumn({ metric, x }: { metric: string; x: MetricDetailColumn }) {
  return (
    <div className={s.passDetail} role="group" aria-label={`${metric}, ${x.name}`}>
      <div className={s.passDetailHead}>{x.head}</div>
      {x.taskError ? (
        <p className={s.reason} data-empty="">
          Task error: no score
        </p>
      ) : (
        <>
          <ReasonText text={x.reason} failing={x.failing} error={x.error} />
          {Object.keys(x.details).length ? (
            <FieldList data={x.details} label={`Details of ${metric}, ${x.name}`} detail />
          ) : null}
        </>
      )}
    </div>
  );
}
