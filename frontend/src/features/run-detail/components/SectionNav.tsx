/**
 * Sticky section nav: run name and status once the hero has scrolled away, jump links to every section of the
 * report (scroll-spy marks the one in view; the first qym's underline tabs, round 10), the page-wide metric and its
 * Pass if threshold that every section follows (C039, C154: the only metric and threshold controls on the page), the
 * page-wide Filters rule builder and Clear, and back to top. Below 1600 px the stuck nav does not repeat the run name,
 * and the links that do not fit go into a More menu, with the active one always in the row (RF1, C132).
 *
 * The bar itself is `SectionNavBar`, shared with the compare page (round 19): the same links, scroll-spy, stuck
 * identity, More menu and back to top, with each page's own sections, identity and page controls.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import {
  Button,
  ClearFiltersButton,
  CountTile,
  DropdownMenu,
  Icon,
  IconButton,
  Popover,
  RunStatusBadge,
  SegmentedControl,
  Select,
  Slider,
} from '@/ui';
import { useMediaQuery } from '@/features/shell';
import { useShellScroller } from '../hooks/useScrollMargin';
import { countActiveFilters, type FilterGroup } from '../lib/filterRules';
import { fitNavLinks } from '../lib/navFit';
import { metricHasPassThreshold } from '../lib/runModel';
import { useRunPage } from '../RunContext';
import { RuleBuilder } from './items/RuleBuilder';
import { sectionDomId, useSectionEntries, type SectionEntry, type SectionKey } from './ReportSections';
import styles from './SectionNav.module.css';

export type SectionId = 'summary' | SectionKey;

/** How far below the nav's lower edge a section's top may be and still count as reached (the activation line). */
export const SPY_LINE_OFFSET = 24;

/** The scroller cannot go further down (2 px of rounding allowed). */
export function atScrollEnd(
  scroller: Pick<HTMLElement, 'scrollTop' | 'clientHeight' | 'scrollHeight'>,
): boolean {
  return scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
}

/**
 * The active entry of the scroll-spy: Summary until the nav sticks; then the last section whose top has passed the
 * activation line; at the end of the scroller the last section, because a short last section (Items) never reaches
 * the line (r24 QA: pressing Items scrolled to the end and left the entry before it active).
 */
export function spyPick<K extends string>(
  sections: ReadonlyArray<{ id: K; top: number }>,
  line: number,
  stuck: boolean,
  atEnd: boolean,
): 'summary' | K {
  if (!stuck || !sections.length) return 'summary';
  if (atEnd) return sections[sections.length - 1]!.id;
  let current: 'summary' | K = 'summary';
  for (const s of sections) if (s.top <= line) current = s.id;
  return current;
}

/** Which section the reader is in: the last one whose top has passed the nav; Summary until the nav sticks. */
export function useScrollSpy<K extends string = SectionKey>(
  navRef: React.RefObject<HTMLElement | null>,
  ids: K[],
  domId: (id: K) => string = sectionDomId as unknown as (id: K) => string,
): 'summary' | K {
  const scroller = useShellScroller();
  const [active, setActive] = useState<'summary' | K>('summary');
  const lastActive = useRef<'summary' | K>('summary');
  const key = ids.join(',');
  useEffect(() => {
    if (!scroller) return undefined;
    let frame = 0;
    const order = key ? (key.split(',') as K[]) : [];
    const measure = () => {
      frame = 0;
      const nav = navRef.current;
      if (!nav) return;
      const navBox = nav.getBoundingClientRect();
      // Stuck = the nav has reached the top of the scroller; before that the hero is still in view.
      const stuck = navBox.top <= scroller.getBoundingClientRect().top + 1 && scroller.scrollTop > 0;
      // r23 NAV: the bar draws its one lower hairline only while stuck (the report scrolls under it); an attribute,
      // not state, so sticking re-renders nothing.
      nav.toggleAttribute('data-stuck', stuck);
      const sections: Array<{ id: K; top: number }> = [];
      if (stuck)
        for (const id of order) {
          if (id === 'reviews') continue;
          const el = document.getElementById(domId(id));
          if (el) sections.push({ id, top: el.getBoundingClientRect().top });
        }
      const current = spyPick(sections, navBox.bottom + SPY_LINE_OFFSET, stuck, atScrollEnd(scroller));
      // a same-value setState still re-renders once (React's bail-out happens after the render): skip it
      if (current !== lastActive.current) {
        lastActive.current = current;
        setActive(current);
      }
    };
    // Scrolling measures synchronously, in the capture phase: layout is still clean at the start of the frame's
    // scroll dispatch (no table or virtual-row write has happened yet), so these reads force no layout.
    const onScroll = (e: Event) => {
      if (e.target === scroller) measure(); // capture also sees the scrolls of inner scrollers
    };
    const onResize = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    scroller.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('resize', onResize);
    return () => {
      scroller.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('resize', onResize);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [scroller, navRef, key, domId]);
  return active;
}

export interface SectionNavProps {
  /** Scroll to a section; a promise that settles when a smooth travel ends (cv4 C1-1). */
  onSection: (id: SectionId) => void | Promise<void>;
}

function NavFilters() {
  const { api } = useRunPage();
  const { view, defs } = api;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<FilterGroup | null>(null);
  const count = countActiveFilters(view, defs);
  return (
    <>
      <Popover
        label="Filter rules"
        placement="bottom end"
        isOpen={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setDraft(null);
        }}
        trigger={
          <Button
            size="sm"
            variant="neutral"
            icon={<Icon name="list" size={12} />}
            data-testid="nav-open-filters"
          >
            Filters{count ? <CountTile>{count}</CountTile> : null}
          </Button>
        }
      >
        <RuleBuilder
          rules={draft ?? view.filters.rules}
          defs={defs}
          onChange={(rules: FilterGroup) => {
            setDraft(rules);
            api.setFilters({ rules });
          }}
        />
      </Popover>
      {count > 0 ? (
        <ClearFiltersButton count={count} onClear={() => api.clearFilters()} testId="nav-clear-filters" />
      ) : null}
    </>
  );
}

/** Chips fit while the metrics are few and the bar is wide; otherwise one select, narrow enough that every section
 * link fits beside it and the Pass if slider at 1440 px (RF1, RF3). */
const METRIC_CHIPS_MAX = 5;

export interface NavMetricControlProps {
  names: string[];
  value: string;
  onChange: (metric: string) => void;
  'data-testid'?: string;
  'data-part'?: string;
}

/**
 * The page's one metric control (round 10): chips while the metrics are five or fewer and the window is at least
 * 1680 px wide, else one select. Shared by the run page and the compare page; nothing with fewer than two metrics.
 */
export function NavMetricControl({ names, value, onChange, ...data }: NavMetricControlProps) {
  const wide = useMediaQuery('(min-width: 1680px)');
  if (names.length < 2 || !value) return null;
  return (
    <span className={styles.metric} {...data}>
      <span className={styles.metricLabel}>Metric</span>
      {wide && names.length <= METRIC_CHIPS_MAX ? (
        <SegmentedControl<string>
          label="Metric"
          value={value}
          onChange={onChange}
          options={names.map((m) => ({ value: m, label: m }))}
        />
      ) : (
        <Select
          label="Metric"
          hideLabel
          items={names.map((m) => ({ key: m, label: m }))}
          value={value}
          onChange={(k) => k && onChange(String(k))}
          searchable={names.length > 8}
          width={128}
        />
      )}
    </span>
  );
}

/**
 * The page's one metric (round 10): the Repeat tiles and curves, Quality vs latency, Categories and the Items
 * analysis all follow it, so no section carries its own metric picker.
 */
function NavMetric() {
  const { model, api } = useRunPage();
  const metric = api.selectedMetric;
  return (
    <NavMetricControl
      names={model.metricNames}
      value={metric ?? ''}
      onChange={(m) => api.setView({ metric: m === model.defaultMetric ? null : m, threshold: null })}
      data-testid="nav-metric"
    />
  );
}

export interface NavThresholdControlProps {
  /** The threshold in percent (0 to 100). */
  value: number;
  /** Called once the drag ends, with the threshold in percent. */
  onCommit: (percent: number) => void;
  label?: string;
  minValue?: number;
  'data-testid'?: string;
}

/** The inline Pass if slider of the nav (C039): it shows the drag at once and commits when the drag ends. */
export function NavThresholdControl({
  value,
  onCommit,
  label = 'Pass if ≥',
  minValue = 0,
  ...data
}: NavThresholdControlProps) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(value);
  }
  return (
    <Slider
      label={label}
      unit="%"
      layout="inline"
      minValue={minValue}
      maxValue={100}
      step={5}
      value={draft}
      onChange={(v) => setDraft(v as number)}
      onChangeEnd={(v) => onCommit(v as number)}
      width="176px"
      className={styles.threshold}
      {...data}
    />
  );
}

/**
 * The page's one Pass if threshold (C039): Overview, Items, Quality vs latency and the Repeat tiles all read
 * ?threshold=, so this slider is the only place it is set. A repeat run keeps it for a metric with no pass rule,
 * as its Repeat section did.
 */
function NavThreshold() {
  const { model, api } = useRunPage();
  const metric = api.selectedMetric;
  const show =
    !!metric && (metricHasPassThreshold(model, metric) || (model.isRepeat && !model.metricIsBoolean[metric]));
  const value = metric
    ? Math.round((api.view.threshold ?? model.defaultThresholds[metric] ?? 0.8) * 100)
    : 80;
  if (!show) return null;
  return (
    <NavThresholdControl
      value={value}
      onCommit={(v) => api.setView({ threshold: v / 100 })}
      data-testid="nav-threshold"
    />
  );
}

/** One link of the bar: a section, its label, an optional count (red when `danger`) and a tooltip. */
export interface NavEntry<K extends string = string> {
  id: K;
  label: string;
  count?: number;
  danger?: boolean;
  tip?: string;
}

/**
 * Which links stay in the row (RF1): a hidden copy of every link and of the More trigger gives the widths, and the
 * links row gives the room. Measured again when the row resizes, the links change, or another section is active.
 */
function useFittedLinks<E extends NavEntry>(entries: E[], active: string) {
  const rowRef = useRef<HTMLSpanElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState<boolean[] | null>(null);
  const activeIndex = entries.findIndex((e) => e.id === active);
  const key = entries.map((e) => `${e.id}:${e.label}:${e.count ?? ''}`).join('|');
  useLayoutEffect(() => {
    const row = rowRef.current;
    const measure = measureRef.current;
    if (!row || !measure) return undefined;
    const fit = () => {
      const copies = Array.from(measure.children) as HTMLElement[];
      const more = copies.pop();
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const next = fitNavLinks(
        copies.map((c) => c.offsetWidth),
        { available: row.clientWidth, gap, more: more?.offsetWidth ?? 0, active: activeIndex },
      );
      setShown((prev) =>
        prev && prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next,
      );
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(fit);
    ro.observe(row);
    return () => ro.disconnect();
  }, [key, activeIndex]);
  const fits = (i: number) => !shown || shown.length !== entries.length || shown[i];
  return {
    rowRef,
    measureRef,
    visible: entries.filter((_, i) => fits(i)),
    overflow: entries.filter((_, i) => !fits(i)),
  };
}

export interface SectionNavBarProps<K extends string> {
  entries: NavEntry<K>[];
  /** The nav's accessible name. */
  label: string;
  /** Shown at the start of the bar once it is stuck (from 1600 px): the page's name and status. */
  identity: ReactNode;
  /** The page controls before Back to top (metric, Pass if, Filters, Clear). */
  actions?: ReactNode;
  /** Scroll to a section ('summary' = the top); a promise that settles when a smooth travel ends (cv4 C1-1). */
  onSection: (id: 'summary' | K) => void | Promise<void>;
  /** The DOM id of a section, for the scroll-spy. Keep it stable (a module function). */
  domId: (id: K) => string;
  /** The URL hash (without #) a link press writes (C117). */
  hash: (id: K) => string;
  /** Custom properties set on the nav's parent to the nav's height (sticky offsets, scroll margins). */
  heightVars: readonly string[];
  /** Data attributes of the nav element (the page's sticky-nav marker). */
  navAttrs?: Record<`data-${string}`, string>;
}

/** The sticky section nav of a report page: the run page's bar, shared with the compare page (round 19). */
export function SectionNavBar<K extends string>({
  entries,
  label,
  identity,
  actions,
  onSection,
  domId,
  hash,
  heightVars,
  navAttrs,
}: SectionNavBarProps<K>) {
  const navRef = useRef<HTMLElement>(null);
  const ids = entries.map((e) => e.id);
  const spied = useScrollSpy<K>(navRef, ids, domId);
  // C1-1: while a nav click travels, the link pressed stays the active one (the scroll-spy would step through
  // every section it passes); the spy takes over again when the travel ends or the reader stops it.
  const [pinned, setPinned] = useState<'summary' | K | null>(null);
  const travel = useRef(0);
  const scroller = useShellScroller();
  const hold = useRef<(() => void) | null>(null);
  const dropHold = () => {
    hold.current?.();
    hold.current = null;
  };
  useEffect(() => () => hold.current?.(), []);
  const go = (id: 'summary' | K) => {
    const n = ++travel.current;
    dropHold();
    setPinned(id);
    void Promise.resolve(onSection(id)).finally(() => {
      if (travel.current !== n) return;
      // r24 QA: a section near the page end cannot reach the activation line (the scroller is at its end), so the
      // spy would name the section before it. The pressed entry stays active until the reader scrolls away.
      const nav = navRef.current;
      const el = id === 'summary' ? null : document.getElementById(domId(id));
      if (
        scroller &&
        nav &&
        el &&
        atScrollEnd(scroller) &&
        el.getBoundingClientRect().top > nav.getBoundingClientRect().bottom + SPY_LINE_OFFSET
      ) {
        const at = scroller.scrollTop;
        const onScroll = () => {
          if (Math.abs(scroller.scrollTop - at) <= 4) return;
          dropHold();
          if (travel.current === n) setPinned(null);
        };
        scroller.addEventListener('scroll', onScroll, { passive: true });
        hold.current = () => scroller.removeEventListener('scroll', onScroll);
        return;
      }
      setPinned(null);
    });
  };
  const active = pinned ?? spied;
  const { rowRef, measureRef, visible, overflow } = useFittedLinks(entries, active);
  // The page's sticky offsets (filter bar, scroll margins) follow the nav's real height.
  const vars = heightVars.join(',');
  useEffect(() => {
    const nav = navRef.current;
    const host = nav?.parentElement;
    if (!nav || !host || typeof ResizeObserver === 'undefined') return undefined;
    const names = vars ? vars.split(',') : [];
    const set = () => {
      for (const name of names) host.style.setProperty(name, `${nav.offsetHeight}px`);
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [vars]);

  const link = (e: NavEntry<K>) => (
    <a
      key={e.id}
      href={`#${hash(e.id)}`}
      className={styles.link}
      title={e.tip}
      data-link="block"
      aria-current={active === e.id ? 'location' : undefined}
      data-section={e.id}
      data-tone={e.danger ? 'danger' : undefined}
      onClick={(ev) => {
        ev.preventDefault();
        // C117: the URL names the section in view (a replace, so Back still leaves the page)
        window.history.replaceState(
          window.history.state,
          '',
          `${window.location.pathname}${window.location.search}#${hash(e.id)}`,
        );
        go(e.id);
      }}
    >
      {e.label}
      {typeof e.count === 'number' ? <span className={styles.count}>{e.count}</span> : null}
    </a>
  );

  return (
    <nav
      ref={navRef}
      className={styles.nav}
      aria-label={label}
      {...navAttrs}
      data-compact={spied !== 'summary' ? '' : undefined}
    >
      <span className={styles.identity} aria-hidden={spied === 'summary' ? true : undefined}>
        {identity}
      </span>
      <span ref={rowRef} className={styles.links}>
        {visible.map(link)}
        {overflow.length ? (
          <DropdownMenu
            label="More sections"
            placement="bottom start"
            trigger={
              <AriaButton className={styles.link} data-testid="nav-more">
                More
                <Icon name="chevron-down" size={12} />
              </AriaButton>
            }
            items={overflow.map((e) => ({
              id: e.id,
              label:
                typeof e.count === 'number' ? (
                  <>
                    {e.label}
                    <CountTile>{e.count}</CountTile>
                  </>
                ) : (
                  e.label
                ),
            }))}
            onAction={(id) => go(id as K)}
          />
        ) : null}
      </span>
      <span ref={measureRef} className={styles.measure} aria-hidden="true">
        {entries.map((e) => (
          <span key={e.id} className={styles.link}>
            {e.label}
            {typeof e.count === 'number' ? <span className={styles.count}>{e.count}</span> : null}
          </span>
        ))}
        <span className={styles.link}>
          More
          <Icon name="chevron-down" size={12} />
        </span>
      </span>
      <span className={styles.actions}>
        {actions}
        <IconButton
          label="Back to top"
          icon={<Icon name="chevron-up" size={14} />}
          onPress={() => go('summary')}
          data-testid="nav-top"
        />
      </span>
    </nav>
  );
}

/** The name of the stuck nav's identity (the run name, or the compare page's title). */
export function NavIdentityName({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span className={styles.name} title={title}>
      {children}
    </span>
  );
}

const RUN_NAV_VARS = ['--run-nav-h', '--report-nav-h'] as const;
const RUN_NAV_ATTRS = { 'data-run-nav': '' } as const;
const runHash = (id: SectionKey) => `run-section-${id}`;

export function SectionNav({ onSection }: SectionNavProps) {
  const { payload } = useRunPage();
  const entries: SectionEntry[] = useSectionEntries();
  const run = payload.run;
  const status = String(run.status || '').toUpperCase();
  return (
    <SectionNavBar<SectionKey>
      entries={entries}
      label="Run sections"
      navAttrs={RUN_NAV_ATTRS}
      heightVars={RUN_NAV_VARS}
      domId={sectionDomId}
      hash={runHash}
      onSection={onSection}
      identity={
        <>
          <NavIdentityName>{run.run_name || run.run_id}</NavIdentityName>
          <RunStatusBadge status={status} label={String(run.status || '').toLowerCase()} />
        </>
      }
      actions={
        <>
          <NavMetric />
          <NavThreshold />
          <NavFilters />
        </>
      }
    />
  );
}
