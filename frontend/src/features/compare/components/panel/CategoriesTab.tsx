/**
 * Performance by category (brief 05 J4). r19 (owner note 5, rejected twice: "too visually noisy", then "ugly, not the
 * right layout"): the section is the run page's Categories Compare view (`run-detail/components/panels/CategoriesTab`
 * KeyCard), one key at a time: the same "Category" picker (`CategoryKeyPicker`, the section nav's metric control
 * recipe: a muted label, then segments or one Select), the same card (the key as its title, the "Overall average" tick
 * key), the same header and rows (`.cols` / `.row` of the run page stylesheet), the same bar cell (`CategoryBar`, band
 * coloured, the tick at the run's overall average) and the same "Show N more" in the card. The one addition a compare
 * needs is a column group per compared run: its head (letter tile, name on one line, the Baseline tag) over the run
 * page's Average, Items and Latency (r26, S3: the run page's order), then the Change against the baseline (▲ / ▼ only
 * beyond the 95% noise band). r27 (S10): when every run counts the same items for every value, one Items column
 * follows Value (pinned with it) and the run groups drop theirs; any difference brings back an Items column per run.
 * Every row is one line. r23 (owner image 36, five runs): when the runs do not fit, the
 * table scrolls inside the card; Value stays pinned as an opaque cell with the DataTable's freeze shade at its edge
 * once content is under it, the far edge fades while
 * columns remain past it, and each run name stays in view over its own columns. Pressing a value filters the items.
 */
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { formatLatency, formatNumericValue, formatPercent, metricBand } from '@/lib/metrics';
import { useSearchParamsState } from '@/lib/url-state';
import { keepInPlace } from '@/lib/keepInPlace';
import { Button, CardTitle, EmptyState, isBareRunId, ReportSection, Text, useScrollCue } from '@/ui';
import { DEFAULT_VISIBLE_VALUES, barFraction, visibleValues } from '@/features/run-detail/lib/categoryModel';
import { useColumnStep } from '@/features/run-detail/lib/columnStep';
import { filteredItemsNote, withFilterNote } from '@/features/run-detail/lib/filterNote';
import { CategoryBar, OverallAverageLegend } from '@/features/run-detail/components/panels/CategoriesTab';
import { CategoryKeyPicker } from '@/features/run-detail/components/panels/CategoryKeyPicker';
import rd from '@/features/run-detail/components/panels/Categories.module.css';
import {
  formatBand,
  formatDelta,
  columnItemScores,
  type BaselineStats,
  type MetricColumn,
} from '../../lib/baseline';
import { categoryDelta, categoryGroups, categoryKeys, type CategoryGroup } from '../../lib/breakdown';
import { useCompare } from '../../CompareContext';
import { columnName } from '../../lib/columnName';
import { columnNoun, comparesPasses } from '../../lib/labels';
import { changeMark } from '../../lib/noise';
import { keepSectionInPlace, scrollToSection, sectionDomId } from '../sectionIds';
import { BaselineTag, RunLetter, useRunMark } from '../RunTag';
import styles from './Categories.module.css';

/* ── the change against the baseline ── */

type ChangeTone = 'up' | 'down' | 'beyond' | 'flat';

/**
 * The change of a category cell against the baseline (C161, round 7): ▲ or ▼ in the verdict colour beyond the 95%
 * noise band; within it (or without a band, or at zero) no glyph and the muted colour, so a large number never reads
 * as "about". The note is the title and the screen-reader text.
 */
export function categoryChange(
  d: BaselineStats | null,
  type: string,
): { mark: '▲' | '▼' | ''; text: string; tone: ChangeTone; note: string } | null {
  if (!d || d.mean === null) return null;
  const text = formatDelta(d.mean, type);
  const band = d.halfWidth !== null ? ` (95% noise band ${formatBand(d.halfWidth, type)})` : '';
  if (d.mean === 0) return { mark: '', text, tone: 'flat', note: `No change${band}` };
  if (d.verdict === null) return { mark: '', text, tone: 'flat', note: 'Too few items for a noise band' };
  if (d.verdict === 'within_noise')
    return { mark: '', text, tone: 'flat', note: `Within the noise band${band}` };
  return {
    mark: changeMark(d.mean, true),
    text,
    tone: d.verdict === 'improved' ? 'up' : d.verdict === 'regressed' ? 'down' : 'beyond',
    note: `Beyond the noise band${band}`,
  };
}

/** The Change cell of a compared run: one line, the mark and the signed change. */
export function CategoryChange({ stats, type }: { stats: BaselineStats | null; type: string }) {
  const change = categoryChange(stats, type);
  if (!change)
    return (
      <span className={styles.change} data-tone="flat">
        —
      </span>
    );
  return (
    <span className={styles.change} data-tone={change.tone} data-part="category-change" title={change.note}>
      {change.mark ? <span aria-hidden="true">{change.mark} </span> : null}
      {change.text}
      <span className={styles.srOnly}>, {change.note}</span>
    </span>
  );
}

/* ── the column template ── */

/**
 * Tracks of the table: the run page's Value, then per run the run page's order (Average (the bar), Items, Latency)
 * with the Change against the baseline last (r26, S3: the run page's column order on both pages).
 */
export const VALUE_TRACK = 'minmax(120px, 220px)';
export const ITEMS_TRACK = '64px';
/** r23: the bar cell's narrowest (a 64px track, the gap, the 40px value), so five runs fit a wide card. */
export const AVERAGE_MIN = 112;
export const CHANGE_WIDTH = 96;
export const LATENCY_WIDTH = 72;
/** The run page's row gap (`--space-md`) and inline padding (`--space-sm`). */
const GAP = 14;
const PAD = 8;
/** Extra room before each run group (`--space-xl`, r26: spacing, not lines, sets the groups apart). */
const GROUP_GAP = 32;

/**
 * One `grid-template-columns` for the header and every row, so each column lines up down the table. The pinned cell
 * of a row is the Value track. r27 (S10): with `sharedItems` (every run counts the same items for every value) the
 * Items column is one track after Value, pinned with it, and the run groups drop theirs.
 */
export function categoryTemplate(groups: ReadonlyArray<{ change: boolean }>, sharedItems = false): string {
  const run = (change: boolean) =>
    [
      `minmax(${averageMin(change, sharedItems)}px, 1fr)`,
      sharedItems ? null : ITEMS_TRACK,
      `${LATENCY_WIDTH}px`,
      change ? `${CHANGE_WIDTH}px` : null,
    ]
      .filter(Boolean)
      .join(' ');
  const lead = sharedItems ? [VALUE_TRACK, ITEMS_TRACK] : [VALUE_TRACK];
  return [...lead, ...groups.map((g) => run(g.change))].join(' ');
}

/**
 * The narrowest Average of a run group. r27 (S10): a group with no Change (the baseline) keeps the room of the Items
 * it gave up, so its head (letter, name and the Baseline tag) is not cut when the table is at its narrowest.
 */
function averageMin(change: boolean, sharedItems: boolean): number {
  return AVERAGE_MIN + (sharedItems && !change ? 64 + GAP : 0);
}

/** The tracks of one run group: Average, Items (unless shared), Latency, and Change against the baseline. */
export function categoryGroupSpan(change: boolean, sharedItems = false): number {
  return (change ? 4 : 3) - (sharedItems ? 1 : 0);
}

/** The narrowest the table can be before it scrolls inside its card. */
export function categoryMinWidth(groups: ReadonlyArray<{ change: boolean }>, sharedItems = false): number {
  const items = 64;
  const tracks =
    1 + (sharedItems ? 1 : 0) + groups.reduce((n, g) => n + categoryGroupSpan(g.change, sharedItems), 0);
  const runs = groups.reduce(
    (w, g) =>
      w +
      averageMin(g.change, sharedItems) +
      (sharedItems ? 0 : items) +
      LATENCY_WIDTH +
      (g.change ? CHANGE_WIDTH : 0) +
      GROUP_GAP,
    0,
  );
  return 120 + (sharedItems ? items : 0) + runs + (tracks - 1) * GAP + 2 * PAD;
}

/**
 * r27 (S10): true when every compared run counts the same items for every value, so one Items column says it for
 * all of them. Read over every value (not only the ones shown), so "Show N more" never moves the columns; a run
 * with no item for a value (its "—") is a difference.
 */
export function sharedItemCounts(groups: readonly CategoryGroup[]): boolean {
  return groups.every((g) => g.cells.every((cell) => cell.itemIds.size === g.cells[0]?.itemIds.size));
}

/* ── the section ── */

export function CategoriesSection() {
  const { model, columns, baseline, items, ctx, metric, c } = useCompare();
  const [rootRef, , width] = useColumnStep<HTMLDivElement>(1100);
  const ids = useMemo(() => items.map((i) => i.itemId), [items]);
  const idSet = useMemo(() => new Set(ids), [ids]);
  const keys = useMemo(() => categoryKeys(model, idSet), [model, idSet]);
  const f = c.view.filters;
  const baseIdx = Math.max(0, columns.indexOf(baseline));
  const direction = model.directions[metric] ?? null;
  // The run page opens the key with the widest best-to-worst spread; here the spread of the baseline's averages.
  // As on the run page, the ranking is computed once from every compared item (not the filtered ones), so a press
  // on a value (which filters the items) never makes the picker jump to another key.
  const ranked = useMemo(() => {
    const all = model.itemIds;
    return categoryKeys(model, new Set(all))
      .map(({ key }) => {
        const scores = categoryGroups(model, key, columns, all, ctx)
          .map((g) => g.cells[baseIdx]?.score ?? null)
          .filter((s): s is number => s !== null);
        return { key, spread: scores.length ? Math.max(...scores) - Math.min(...scores) : 0 };
      })
      .sort((a, b) => b.spread - a.spread)
      .map((k) => k.key);
  }, [model, columns, ctx, baseIdx]);
  const fallbackKey = ranked.find((key) => keys.some((k) => k.key === key)) ?? keys[0]?.key ?? null;
  const { params, replaceUrlQuery } = useSearchParamsState();
  const asked = params.get('category');
  const selectedKey = asked && keys.some((k) => k.key === asked) ? asked : fallbackKey;
  const choose = (key: string) => replaceUrlQuery({ category: key }, { preventScrollReset: true });
  const groups = useMemo(
    () => (selectedKey ? categoryGroups(model, selectedKey, columns, ids, ctx, f.domain) : []),
    [model, selectedKey, columns, ids, ctx, f.domain],
  );
  const setFilter = (key: string, value: string) => {
    const cur =
      key === 'complexity' ? f.complexity : key === 'domain' ? f.domain : (f.categories[key] ?? null);
    const next = cur && cur.length === 1 && cur[0] === value ? null : [value];
    // Setting a filter travels to Items; clearing one stays here, so hold the pressed row.
    const run = next ? (fn: () => void) => fn() : (fn: () => void) => keepSectionInPlace('categories', fn);
    if (next) scrollToSection('items');
    run(() => {
      if (key === 'complexity') c.setView({ filters: { ...f, complexity: next } });
      else if (key === 'domain')
        c.setView({ filters: { ...f, domain: next, domainMode: 'include', domainOnly: [] } });
      else {
        const cats = { ...f.categories };
        if (next) cats[key] = next;
        else delete cats[key];
        c.setView({ filters: { ...f, categories: cats } });
      }
    });
  };
  const active = (key: string, value: string) => {
    const cur = key === 'complexity' ? f.complexity : key === 'domain' ? f.domain : f.categories[key];
    return !!cur && cur.includes(value);
  };
  const noun = columnNoun(comparesPasses(model.runs));
  return (
    <ReportSection
      id={sectionDomId('categories')}
      part="section-categories"
      title="Categories"
      description={withFilterNote(
        `Average ${metric} per metadata value and ${noun}, and the change against the baseline: ▲ or ▼ beyond the 95% noise band, grey within it. Press a value to filter the items.`,
        filteredItemsNote(ids.length, model.itemIds.length),
      )}
    >
      {!keys.length || !selectedKey ? (
        <Text variant="sm" tone="muted">
          No item metadata to break the results down by.
        </Text>
      ) : (
        <div className={rd.root} ref={rootRef}>
          {keys.length > 1 ? (
            <div className={rd.control}>
              <CategoryKeyPicker keys={keys} value={selectedKey} onChange={choose} width={width} />
            </div>
          ) : null}
          {groups.length ? (
            <CategoryTable
              key={selectedKey}
              keyName={selectedKey}
              groups={groups}
              direction={direction}
              active={(value) => active(selectedKey, value)}
              onPick={(value) => setFilter(selectedKey, value)}
            />
          ) : (
            <EmptyState compact title={`No scored items for ${selectedKey} with these filters`} />
          )}
        </div>
      )}
    </ReportSection>
  );
}

/** A run's head over its column group: the letter tile, the name on one line, the Baseline tag. */
function RunGroupHead({
  index,
  name,
  title,
  baseline,
  span,
}: {
  index: number;
  name: string;
  title: string;
  baseline: boolean;
  span: number;
}) {
  const mark = useRunMark(index);
  return (
    <span
      className={styles.groupHead}
      style={{ gridColumn: `span ${span}` }}
      data-part="category-colhead"
      data-group-start=""
      {...mark}
    >
      <span className={styles.runHead} title={title}>
        {/* r26: an empty twin of the tag before the letter, so the letter and the name sit on the group's centre and
            the tag follows them; it gives its room back first when the group is narrow */}
        {baseline ? (
          <span className={styles.tagTwin} data-part="category-tag-twin" aria-hidden="true" />
        ) : null}
        <RunLetter index={index} />
        <span className={styles.runName} data-id={isBareRunId(name) ? '' : undefined}>
          {name}
        </span>
        {baseline ? <BaselineTag /> : null}
      </span>
    </span>
  );
}

/** One key: the run page's Compare card with a column group per compared run. */
export function CategoryTable({
  keyName,
  groups,
  direction,
  active,
  onPick,
}: {
  keyName: string;
  groups: CategoryGroup[];
  direction: 'maximize' | 'minimize' | null;
  active: (value: string) => boolean;
  onPick: (value: string) => void;
}) {
  const { model, columns, baseline, ctx, metric, items } = useCompare();
  const [all, setAll] = useState(false);
  const type = model.types[metric] ?? 'score';
  const numeric = type === 'numeric';
  const baseIdx = columns.indexOf(baseline);
  const unpaired = !!model.unpaired;
  const fmt = (v: number | null) =>
    v === null ? '—' : numeric ? formatNumericValue(v) : formatPercent(v, 1);
  const bandOf = (v: number | null) =>
    v !== null && !numeric && direction ? metricBand(v, type, direction) : null;
  const runs = columns.map((col, i) => ({ col, i, change: !unpaired && i !== baseIdx }));
  // r27 (S10): equal counts in every run → one Items column after Value; any difference → Items in each run group
  const shared = sharedItemCounts(groups);
  const template = categoryTemplate(runs, shared);
  const gridStyle = { gridTemplateColumns: template } as CSSProperties;
  // the pinned cell covers Value, and the one Items column when the counts are shared
  const pinClass = shared ? `${styles.pin} ${styles.pinItems}` : styles.pin;
  // r23: the scroller says when content lies past either edge (the freeze shade, the far-edge fade); the pinned
  // cell's width keeps each run name clear of it while its columns scroll under (`--pin-w`).
  const scrollRef = useScrollCue<HTMLDivElement>();
  const pinRef = useRef<HTMLSpanElement>(null);
  const [pinW, setPinW] = useState(0);
  useLayoutEffect(() => {
    const el = pinRef.current;
    if (!el) return undefined;
    const read = () => setPinW(el.offsetWidth);
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The tick of each run's bars: that run's average over the items in view (the run page's overall average).
  const overall = useMemo(() => {
    const inView = items.map((i) => i.itemId);
    return columns.map((col: MetricColumn) => {
      const scores = columnItemScores(model, col, ctx);
      let s = 0;
      let n = 0;
      for (const id of inView) {
        const v = scores.get(id);
        if (v !== undefined) {
          s += v;
          n += 1;
        }
      }
      return n ? s / n : null;
    });
  }, [model, columns, ctx, items]);
  // Best first by the baseline's average (the run page's order: direction aware, unscored last).
  const ordered = useMemo(() => {
    const sign = direction === 'minimize' ? 1 : -1;
    const at = (g: CategoryGroup) => g.cells[Math.max(0, baseIdx)]?.score ?? null;
    return groups.slice().sort((a, b) => {
      const x = at(a);
      const y = at(b);
      if (x === null && y === null) return a.value.localeCompare(b.value);
      if (x === null) return 1;
      if (y === null) return -1;
      return sign * (x - y) || b.itemIds.size - a.itemIds.size;
    });
  }, [groups, direction, baseIdx]);
  const shown = visibleValues(ordered, DEFAULT_VISIBLE_VALUES, all);
  const max = numeric
    ? Math.max(
        ...groups.flatMap((g) => g.cells.map((x) => x.score ?? 0)),
        ...overall.map((o) => o ?? 0),
        1e-9,
      )
    : null;
  return (
    // r26: the run page's Compare block (no card): the key as a title line over a frameless table
    <section
      aria-label={keyName}
      className={`${rd.catCard} ${styles.keyCard}`}
      data-testid="category-key"
      data-part="category-key"
    >
      <CardTitle as="h4" title={keyName} aside={<OverallAverageLegend />} />
      <div className={styles.scroller} ref={scrollRef} data-part="category-table">
        <div
          className={styles.grid}
          style={{ minInlineSize: categoryMinWidth(runs, shared), '--pin-w': `${pinW}px` } as CSSProperties}
          data-items-column={shared ? 'shared' : 'per-run'}
        >
          <div className={styles.groupRow} style={gridStyle} aria-hidden="true">
            <span className={pinClass} ref={pinRef} data-part="category-pin" />
            {runs.map(({ col, i, change }) => (
              <RunGroupHead
                key={col.key}
                index={col.runIdxs[0] ?? 0}
                name={columnName(model, col)}
                title={col.title}
                baseline={!unpaired && i === baseIdx}
                span={categoryGroupSpan(change, shared)}
              />
            ))}
          </div>
          <div className={rd.cols} style={gridStyle} aria-hidden="true">
            <span className={pinClass} data-part="category-pin">
              <span>Value</span>
              {shared ? <span className={`${rd.num} ${styles.mid}`}>Items</span> : null}
            </span>
            {/* r26 (S3): the run page's order (Average, Items, Latency), the Change against the baseline last */}
            {runs.map(({ col, change }) => [
              <span key={`${col.key}-avg`} data-group-start="">
                Average
              </span>,
              shared ? null : (
                <span key={`${col.key}-n`} className={`${rd.num} ${styles.mid}`}>
                  Items
                </span>
              ),
              <span key={`${col.key}-lat`} className={`${rd.num} ${styles.mid}`}>
                Latency
              </span>,
              change ? (
                <span key={`${col.key}-chg`} className={`${rd.num} ${styles.mid}`}>
                  Change
                </span>
              ) : null,
            ])}
          </div>
          <div role="group" aria-label={`Values of ${keyName}, best first`}>
            {shown.map((g) => {
              const on = active(g.value);
              const base = baseIdx >= 0 ? g.cells[baseIdx] : undefined;
              return (
                <button
                  key={g.value}
                  type="button"
                  className={`${rd.row} ${styles.row}`}
                  style={gridStyle}
                  aria-pressed={on}
                  data-testid="category-row"
                  data-value={g.value}
                  data-items={g.itemIds.size}
                  data-selected={on ? '' : undefined}
                  title={`Filter the items to ${keyName} = ${g.value}`}
                  onClick={() => onPick(g.value)}
                >
                  <span className={pinClass} data-part="category-pin">
                    <span className={rd.name} data-part="name" dir="auto">
                      {g.value}
                    </span>
                    {shared ? (
                      <span className={`${rd.num} ${styles.mid}`} data-part="category-items">
                        {g.cells[0]?.itemIds.size || '—'}
                      </span>
                    ) : null}
                  </span>
                  {runs.map(({ col, i, change }) => {
                    const cell = g.cells[i];
                    const score = cell?.score ?? null;
                    const d =
                      change && cell && base && score !== null && base.score !== null
                        ? categoryDelta(model, col, baseline, ctx, cell, base)
                        : null;
                    return [
                      <span
                        key={`${col.key}-avg`}
                        className={styles.cell}
                        data-part="category-cell"
                        data-column={col.key}
                        data-group-start=""
                      >
                        <CategoryBar
                          fraction={barFraction(score, max)}
                          tick={barFraction(overall[i] ?? null, max)}
                          band={bandOf(score)}
                          text={fmt(score)}
                          label={`${columnName(model, col)}: average ${fmt(score)}, overall average ${fmt(overall[i] ?? null)}`}
                        />
                      </span>,
                      shared ? null : (
                        <span
                          key={`${col.key}-n`}
                          className={`${rd.num} ${styles.mid}`}
                          data-part="category-items"
                        >
                          {cell?.itemIds.size || '—'}
                        </span>
                      ),
                      <span
                        key={`${col.key}-lat`}
                        className={`${rd.num} ${styles.mid}`}
                        data-part="category-latency"
                      >
                        {cell?.latency ? formatLatency(cell.latency) : '—'}
                      </span>,
                      change ? (
                        <span key={`${col.key}-chg`} className={`${rd.num} ${styles.mid}`}>
                          {score === null ? '—' : <CategoryChange stats={d} type={type} />}
                        </span>
                      ) : null,
                    ];
                  })}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      {ordered.length > DEFAULT_VISIBLE_VALUES ? (
        <div className={rd.more}>
          <Button size="sm" variant="neutral" onPress={(e) => keepInPlace(e.target, () => setAll(!all))}>
            {all ? 'Show fewer' : `Show ${ordered.length - DEFAULT_VISIBLE_VALUES} more`}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
