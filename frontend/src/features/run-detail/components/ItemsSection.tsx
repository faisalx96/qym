/** The Items section: header, filter bar, filter banner, virtualized table or heatmap, the item pane, deep link to ?item=. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getTextMode, type TextMode } from '@/lib/text';
import { HelpMarker, InlineNotice, ReportSection } from '@/ui';
import { useItemDetails } from '../hooks/useItemDetails';
import { REASON_ORDER } from '../lib/itemReasons';
import { emptyFilters, type SortBy } from '../lib/filterRules';
import { withoutHold } from '../lib/viewAnchor';
import { useRunPage } from '../RunContext';
import { CsvExport } from './items/CsvExport';
import { DirectionNote } from './items/DirectionNote';
import { FilterBar } from './items/FilterBar';
import { Heatmap } from './items/Heatmap';
import { defaultPageSize } from '../lib/itemsPaging';
import { ItemsTable } from './items/ItemsTable';
import { ItemsUi, type ItemsUiValue } from './items/ItemsUi';
import { ItemPane } from './items/pane/ItemPane';
import type { Row } from '../types';
import styles from './ItemsSection.module.css';

const HIGHLIGHT_MS = 2600;

export function ItemsSection() {
  const { runId, model, api, items, payload } = useRunPage();
  const { view } = api;
  const sectionRef = useRef<HTMLDivElement>(null);
  const details = useItemDetails(runId);
  const [textMode, setTextMode] = useState<TextMode>(() => getTextMode());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [highlight, setHighlight] = useState<string | null>(null);
  const [scrollTarget, setScrollTarget] = useState<string | null>(null);
  const hiddenFields = useMemo(() => new Set(view.hideFields), [view.hideFields]);
  const hiddenMetricFields = useMemo(() => new Set(view.hideMetricFields), [view.hideMetricFields]);
  const { itemParam, setItemParam, setTraceParam } = api;

  const handled = useRef<string | null>(null);
  // The item that ?item names now. A ref, not `itemParam`: the URL arrives a render after a fast open, close or switch,
  // and a stale value dropped ?item on a switch to a second row and ignored an Escape right after an open.
  const named = useRef<string | null>(itemParam);
  // the open item as of the last change (the state arrives a render later)
  const openNow = useRef<Set<string>>(new Set());
  const toggleExpanded = useCallback(
    (itemId: string, open?: boolean) => {
      const willOpen = open ?? !openNow.current.has(itemId);
      // one item is open at a time (the pane shows one item): an item that opens replaces the open one
      const next = willOpen ? new Set([itemId]) : new Set([...openNow.current].filter((id) => id !== itemId));
      openNow.current = next;
      setExpanded(next);
      if (willOpen) {
        // A click is not a deep link: don't scroll or highlight the row the reader just opened.
        handled.current = itemId;
        named.current = itemId;
        setItemParam(itemId);
      } else if (named.current === itemId) {
        named.current = null;
        setItemParam(null);
      }
    },
    [setItemParam],
  );

  // A pass switch (the 'Pass N' links of a repeat item, C127) keeps ?item: treat it as a deep link again, so the item
  // opens on the right page of the new pass and scrolls into view.
  useEffect(() => {
    handled.current = null;
  }, [model.viewPass]);

  // Deep link: ?item=ID opens that item on the right page and scrolls it into view with a highlight.
  useEffect(() => {
    if (!itemParam) {
      handled.current = null;
      return;
    }
    if (handled.current === itemParam) return;
    const exists = model.rows.some((r) => r.item_id === itemParam);
    if (!exists) return;
    const idx = items.findIndex((i) => i.row.item_id === itemParam);
    if (idx < 0) {
      // Filtered out: the link wins, so drop the filters once.
      handled.current = itemParam;
      // the link scrolls to its item: no hold of the reader's place (viewAnchor)
      withoutHold(() =>
        api.replaceView({ ...view, q: '', show: 'all', dataset: null, page: 1, filters: emptyFilters() }),
      );
      handled.current = null;
      return;
    }
    handled.current = itemParam;
    const pageSize = Number(localStorage.getItem('qym:run-page-size')) || defaultPageSize(items.length);
    const page = Math.floor(idx / pageSize) + 1;
    if (page !== view.page) withoutHold(() => api.setView({ page }));
    named.current = itemParam;
    openNow.current = new Set([itemParam]);
    setExpanded(openNow.current);
    setScrollTarget(itemParam);
    setHighlight(itemParam);
  }, [itemParam, items, model.rows, view, api]);

  // Its own effect: the deep-link effect re-runs on every page/filter change and must not cancel the timer.
  useEffect(() => {
    if (!highlight) return undefined;
    const t = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(t);
  }, [highlight]);

  const openTrace = useCallback(
    (itemId: string, pass: number | null) => setTraceParam(itemId, pass),
    [setTraceParam],
  );
  const ui = useMemo<ItemsUiValue>(
    () => ({
      textMode,
      hiddenFields,
      hiddenMetricFields,
      details,
      expanded,
      toggleExpanded,
      highlight,
      openTrace,
      scrollTarget,
      requestScroll: setScrollTarget,
      clearScroll: () => setScrollTarget(null),
    }),
    [
      textMode,
      hiddenFields,
      hiddenMetricFields,
      details,
      expanded,
      toggleExpanded,
      highlight,
      openTrace,
      scrollTarget,
    ],
  );

  const metric = api.selectedMetric;
  const bannerKinds: Record<string, string> = { failed: 'fail', passed: 'pass', metric_errors: 'error on' };
  const showBanner = view.show === 'passed' || view.show === 'failed' || view.show === 'metric_errors';

  const paneOpen = [...expanded].pop();
  const paneRows = useMemo(() => items.map((it) => it.row as Row), [items]);
  return (
    <ItemsUi.Provider value={ui}>
      <ReportSection
        id="run-items"
        title="Items"
        description="Every input, outcome and metric. Filters apply to the table and to every section above."
      >
        <div ref={sectionRef} className={styles.section}>
          <div className={styles.sticky} data-run-filters="">
            {/* cv4 C2-8: the CSV export is the right end of the toolbar row, not the section head */}
            <FilterBar display={{ textMode, onTextMode: setTextMode }} end={<CsvExport />} />
          </div>
          <DirectionNote metric={metric} />
          {showBanner && metric ? (
            <InlineNotice tone="info" icon="info" data-testid="filter-banner">
              Filtered to {items.length.toLocaleString('en-US')} items that {bannerKinds[view.show]} {metric}
              <HelpMarker label="How the reason is chosen">
                The reason shown for a failing item comes from the first source that exists:{' '}
                {REASON_ORDER.map((r) => r.source).join(' → ')}.
              </HelpMarker>
            </InlineNotice>
          ) : null}
          {view.view === 'heatmap' && model.samples > 1 ? (
            <Heatmap
              items={items}
              onOpen={(itemId, pass) => {
                // The cell's own pass opens: that item as that pass produced it.
                // the table takes the heatmap's place and scrolls to the item: no hold (viewAnchor)
                withoutHold(() =>
                  api.replaceView({ ...view, view: 'cards', page: 1 }, { item: itemId, pass: String(pass) }),
                );
                named.current = itemId;
                openNow.current = new Set([itemId]);
                setExpanded(openNow.current);
              }}
            />
          ) : (
            <ItemsTable
              items={items}
              page={view.page}
              onPage={(page) => api.setView({ page })}
              sort={view.sort}
              onSort={(sort: SortBy) => api.setView({ sort })}
              sectionRef={sectionRef}
            />
          )}
          {/* the item opened last, in the pane at the side of the table */}
          {paneOpen ? <ItemPane openId={paneOpen} rows={paneRows} /> : null}
          <span className={styles.srOnly} aria-live="polite">
            {payload.snapshot.rows.length ? '' : 'This run has no items yet.'}
          </span>
        </div>
      </ReportSection>
    </ItemsUi.Provider>
  );
}
