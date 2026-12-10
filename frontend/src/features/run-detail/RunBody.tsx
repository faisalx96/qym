/**
 * Report layout: hero on top, the sticky section nav, then every analysis section stacked at full width and the
 * Items table last. While the reader has narrowed the item set (a scope), a quick-filter sidebar appears.
 */
import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import { runPath } from '@/app/routes';
import { getRowRootCauseAnalyses } from './lib/rowMeta';
import { api as http } from '@/lib/http';
import {
  loadedGroups,
  LATE_GROUPS,
  runKeys,
  stepLatencyUrl,
  useRowGroupQuery,
  usePassesQuery,
} from '@/api/runs';
import { useDocumentTitle, useMediaQuery, useProjectContext } from '@/features/shell';
import { fullWidth } from '@/features/shell/layout';
import { ErrorState, ReportLayout, ScopeBar, Stack } from '@/ui';
import { ExperimentPanel, RunNotices } from './components/RunPanels';
import { RunHero } from './components/RunHero';
import { QuickFilters } from './components/QuickFilters';
import { QuickFiltersToggleContext } from './components/quickFiltersToggle';
import { ReportSections, isSectionKey, sectionDomId } from './components/ReportSections';
import { SectionNav, type SectionId } from './components/SectionNav';
import { ItemsSkeleton } from './components/StageSkeletons';
import { loadItemsSection, loadTraceHost, preloadPanels } from './chunks';
import { useItemSearch } from './hooks/useItemSearch';
import { useLiveRun } from './hooks/useLiveRun';
import { alignToElement, cancelAlign, focusSectionHeading } from '@/lib/scrollToElement';
import { prefersReducedMotion, sectionScrollTop, smoothScrollTo } from './lib/smoothScroll';
import { useSidebarHidden } from '@/lib/useSidebarHidden';
import { useScope } from './hooks/useScope';
import { readPassParam, useRunView } from './hooks/useRunView';
import { applyItemFilters, isFilterGroup, type FilterNode } from './lib/filterRules';
import { filteredItemsNote } from './lib/filterNote';
import { inferPassSummary } from './lib/passScope';
import { buildRunModel } from './lib/runModel';
import { holdView } from './lib/viewAnchor';
import { scoresLocked } from './lib/heroModel';
import { DeferredRunData, RunContext, useRunPage, type RunPageValue } from './RunContext';
import type { PassSummary, RowGroup, RunPayload, StepLatencyPayload } from './types';
import styles from './RunBody.module.css';
import { scrollShellToTop } from '@/lib/keepInPlace';

/** A rule that reads item text (input, output or expected). */
function rulesNeedText(node: FilterNode): boolean {
  return isFilterGroup(node)
    ? node.children.some(rulesNeedText)
    : ['input', 'output', 'expected'].includes(String(node.field));
}

// The Items table and the trace drawer are separate chunks: the header and the Overview do not wait for them.
const ItemsSection = lazy(() => loadItemsSection().then((m) => ({ default: m.ItemsSection })));
const TraceHost = lazy(() => loadTraceHost().then((m) => ({ default: m.TraceHost })));

export const WIDE_QUERY = '(min-width: 1200px)';

/** Old anchors that name no section (`#summary`) or a retired alias. */
const HASH_ALIASES: Record<string, SectionId> = { summary: 'summary' };

/**
 * Scroll the shell to a section; lazy sections above it mount while it travels, so re-align until the layout settles.
 * `focus` (a section link or button the reader pressed) also moves keyboard focus to the section heading (C091).
 * `smooth` (a nav click, cv4 C1-1) travels there with an eased scroll instead of a jump, unless the reader asked for
 * reduced motion; the promise resolves when the travel ends.
 */
async function scrollToSection(
  id: SectionId,
  host: HTMLElement | null,
  { focus = false, smooth = false }: { focus?: boolean; smooth?: boolean } = {},
): Promise<void> {
  const scroller = document.getElementById('shell-content');
  // cv4 Y2: a new travel ends the re-alignment of the last one, so the page does not snap back to the old section
  cancelAlign();
  const glide = smooth && !!scroller && !prefersReducedMotion();
  if (id === 'summary') {
    if (glide) await smoothScrollTo(scroller!, () => 0);
    else scroller?.scrollTo({ top: 0 });
    return;
  }
  const el = document.getElementById(sectionDomId(id));
  if (!el) return;
  if (focus) focusSectionHeading(el);
  // the travel ends on the live target; the re-align then holds it while late sections settle
  if (glide && !(await smoothScrollTo(scroller!, () => sectionScrollTop(scroller!, el)))) return;
  alignToElement(el, host);
}

/** Everything below the hero: nav, scope bar, sidebar, sections and items (needs the run context). */
function RunReport({ pageRef }: { pageRef: React.RefObject<HTMLDivElement | null> }) {
  const { rowsPending, rowsError, retryRows } = useRunPage();
  const [params] = useSearchParams();
  const location = useLocation();
  const wide = useMediaQuery(WIDE_QUERY);
  const scope = useScope();
  const [sidebarHidden, setSidebarHidden] = useSidebarHidden();
  const [drawerOpen, setDrawerOpen] = useState(false);
  // A search alone does not open the sidebar (C154): only its scope-bar button does, until the scope changes.
  const [searchSidebar, setSearchSidebar] = useState(false);
  // D11 B: the Items toolbar's Quick filters button holds the sidebar open with no scope too, until it is hidden
  const [quickOpen, setQuickOpen] = useState(false);
  const hasSidebar = scope.active || quickOpen;
  if (!hasSidebar && drawerOpen) setDrawerOpen(false);
  if (!scope.searchOnly && searchSidebar) setSearchSidebar(false);
  const sidebarShown = quickOpen || (scope.active && (scope.searchOnly ? searchSidebar : !sidebarHidden));
  // On a wide page the sidebar takes its column from the sections: they all reflow, the control pressed stays put.
  const hideSidebar = () =>
    holdView(() => {
      setQuickOpen(false);
      if (scope.searchOnly) setSearchSidebar(false);
      else if (scope.active) setSidebarHidden(true);
    });
  const toggleSidebar = () => {
    if (!wide) {
      if (drawerOpen) setDrawerOpen(false);
      else {
        if (!scope.active) setQuickOpen(true);
        setDrawerOpen(true);
      }
    } else if (sidebarShown) hideSidebar();
    else
      holdView(() => {
        if (!scope.active) setQuickOpen(true);
        else if (scope.searchOnly) setSearchSidebar(true);
        else setSidebarHidden(false);
      });
  };
  const quickToggle = { open: wide ? sidebarShown : drawerOpen, toggle: toggleSidebar };
  const onSection = useCallback(
    (id: SectionId) => scrollToSection(id, pageRef.current, { focus: true, smooth: true }),
    [pageRef],
  );

  // Links from before the report layout: `#overview`, `#run-section-errors`, `?panel=latency`.
  const hash = location.hash.replace(/^#(run-section-|section-)?/, '');
  const panelParam = params.get('panel');
  useEffect(() => {
    const target: SectionId | null = isSectionKey(hash)
      ? hash
      : (HASH_ALIASES[hash] ?? (isSectionKey(panelParam) ? panelParam : null));
    if (target) void scrollToSection(target, pageRef.current);
  }, [hash, panelParam, pageRef]);

  const jumpToItems = () => {
    setDrawerOpen(false);
    if (!wide) setQuickOpen(false);
    void onSection('items');
  };
  // D13-A (r26): a section that follows the filter ends its description with the compare view's note
  // ("Only the 4 filtered items."), in place of the "over 4 of 12 items" aside
  const filterNote = scope.active ? filteredItemsNote(scope.shown, scope.total) : '';
  if (rowsError)
    // R9 (C019): the hero and the nav stay; one error panel stands in place of the sections and Items, which all
    // read the rows, so none of them shows a skeleton forever
    return (
      <>
        <SectionNav onSection={onSection} />
        <ReportLayout wide={wide} sidebarOpen={false}>
          <div className={styles.rowsError} data-testid="rows-error">
            <ErrorState error={rowsError} title="Couldn’t load this run’s items" onRetry={retryRows} />
          </div>
        </ReportLayout>
      </>
    );
  return (
    <QuickFiltersToggleContext.Provider value={quickToggle}>
      <SectionNav onSection={onSection} />
      <ReportLayout
        wide={wide}
        sidebarOpen={sidebarShown}
        drawerOpen={drawerOpen && hasSidebar}
        onDrawerOpenChange={(open) => {
          setDrawerOpen(open);
          if (!open) setQuickOpen(false);
        }}
        sidebar={
          hasSidebar ? (
            <QuickFilters onHide={wide ? hideSidebar : undefined} onJump={jumpToItems} />
          ) : undefined
        }
      >
        {scope.active ? (
          <ScopeBar
            shown={scope.shown}
            total={scope.total}
            chips={scope.chips}
            // S11: the active filters show here only (not again above the Items table), so each keeps its ×
            removable
            onJumpToItems={jumpToItems}
            narrow={!wide}
            sidebarOpen={wide ? sidebarShown : drawerOpen}
            onToggleSidebar={() => (wide ? toggleSidebar() : setDrawerOpen(true))}
          />
        ) : null}
        <DeferredRunData>
          <ReportSections filterNote={filterNote} />
        </DeferredRunData>
        {rowsPending ? (
          <ItemsSkeleton />
        ) : (
          <Suspense fallback={<ItemsSkeleton />}>
            <ItemsSection />
          </Suspense>
        )}
      </ReportLayout>
    </QuickFiltersToggleContext.Provider>
  );
}

export function RunBody({
  runId,
  payload,
  rowsPending = false,
  rowsError,
  onRetryRows,
  summary,
  summaryPending = false,
}: {
  runId: string;
  payload: RunPayload;
  rowsPending?: boolean;
  /** The rows request failed (R9, C019). */
  rowsError?: unknown;
  onRetryRows?: () => void;
  /** The run summary (stage 1), once it has answered: carries the review count and the pager's neighbours. */
  summary?: RunPayload;
  /** The summary has not answered (the header is the list row): hold the requests it makes unnecessary. */
  summaryPending?: boolean;
}) {
  const { slug, readOnly, project, snapshot } = useProjectContext();
  const [params] = useSearchParams();
  const passParam = readPassParam(params);
  const directions = project.metric_directions;
  const model = useMemo(
    () => buildRunModel(payload, passParam, directions ?? {}),
    [payload, passParam, directions],
  );
  const api = useRunView(model);
  // ?pass= swaps the whole report (another hero, other sections) under the same path, which the shell keeps at its
  // offset: a new pass view (or the return to all passes) starts at the top. Back / Forward restore their own offset;
  // a link to an item of the other pass scrolls to that item (ItemsSection).
  const navigationType = useNavigationType();
  const shownPass = useRef(passParam);
  useLayoutEffect(() => {
    if (shownPass.current === passParam) return;
    shownPass.current = passParam;
    if (navigationType === 'POP' || params.has('item') || params.has('item_id')) return;
    scrollShellToTop();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on a pass change only
  }, [passParam]);
  const live = useLiveRun(runId, payload);
  const passesQuery = usePassesQuery(runId, model.isRepeat);
  const passSummary = useMemo<PassSummary | null>(() => {
    if (!model.viewPass) return null;
    const inferred = inferPassSummary(
      model.rows,
      model.viewPass,
      Number(payload.run.last_completed_pass ?? 0),
      payload.run.status,
    );
    const server = passesQuery.data?.passes?.find((p) => p.pass_number === model.viewPass);
    return { ...inferred, ...(server ?? {}) } as PassSummary;
  }, [model.rows, model.viewPass, passesQuery.data, payload.run]);
  useDocumentTitle(
    `${payload.run.run_name || payload.run.run_id}${model.viewPass ? ` • Pass ${model.viewPass}` : ''}`,
  );

  const lazy = payload.snapshot.detail_mode === 'lazy';
  const search = useItemSearch(runId, model, api.view.q, api.view.filters.rules, lazy);
  const items = useMemo(
    () =>
      applyItemFilters(api.ctx, api.view, api.defs, {
        searchMatcher: search.searchMatcher,
        outputMatcher: search.outputMatcher,
      }),
    [api.ctx, api.view, api.defs, search.searchMatcher, search.outputMatcher],
  );

  // Late row groups (the item texts): requested by the section that reads them when it nears the viewport.
  const [wanted, setWanted] = useState<ReadonlySet<RowGroup>>(() => new Set());
  const needGroup = useCallback((group: RowGroup) => {
    setWanted((prev) => (prev.has(group) ? prev : new Set(prev).add(group)));
  }, []);
  // keyed on the group names: loadedGroups gives a new array when the payload names none, and a new `hasGroup` on
  // every render re-rendered every section
  const loadedKey = loadedGroups(rowsPending ? undefined : payload).join(',');
  const hasGroup = useCallback(
    (group: RowGroup) => !rowsPending && loadedKey.split(',').includes(group),
    [rowsPending, loadedKey],
  );
  // Search and rules read the item texts: a search box or a rule asks for them.
  const wantsText = Boolean(api.view.q) || rulesNeedText(api.view.filters.rules);
  for (const group of LATE_GROUPS)
    // eslint-disable-next-line react-hooks/rules-of-hooks -- LATE_GROUPS is a constant list
    useRowGroupQuery(
      runId,
      group,
      (wanted.has(group) || (group === 'text' && wantsText)) &&
        !rowsPending &&
        !loadedKey.split(',').includes(group),
    );

  // Everything else loads by itself once the core rows have painted, with no scroll or click: the item texts and the
  // remaining panel chunks and section data, in the browser's idle time (aborted when the page is left).
  const qc = useQueryClient();
  // C086: the Root cause chunk is fetched only for a run that has analyses
  const hasRootCause = useMemo(
    () =>
      !!payload.run.metadata?.analysis_aggregation ||
      model.rows.some(
        (row) => getRowRootCauseAnalyses(row, 'all', model.isRepeat && !model.viewPass).length > 0,
      ),
    [payload.run.metadata, model.rows, model.isRepeat, model.viewPass],
  );
  useEffect(() => {
    if (rowsPending) return undefined;
    const run = () => {
      // the Items table's chunk first: the table does not need the texts to paint, and on a slow link the texts and
      // the other chunks would share the bandwidth with it
      void loadItemsSection().finally(() => {
        needGroup('text');
        preloadPanels({ rootCause: hasRootCause });
      });
      void qc.prefetchQuery({
        queryKey: runKeys.stepLatency(runId, null),
        queryFn: ({ signal }) => http.get<StepLatencyPayload>(stepLatencyUrl(runId, null), { signal }),
        staleTime: 60_000,
      });
    };
    if (typeof window.requestIdleCallback !== 'function') {
      const id = globalThis.setTimeout(run, 50);
      return () => globalThis.clearTimeout(id);
    }
    const id = window.requestIdleCallback(run, { timeout: 300 });
    return () => window.cancelIdleCallback(id);
  }, [rowsPending, needGroup, qc, runId, hasRootCause]);

  const basePath = runPath(slug, runId);
  const value: RunPageValue = {
    slug,
    runId,
    payload,
    model,
    api,
    live,
    passSummary,
    items,
    readOnly,
    scoresLocked: scoresLocked(payload.run),
    basePath,
    reviewEventCount: summary?.review_event_count,
    summaryPending,
    summaryNeighbors: summary?.neighbors,
    rowsPending,
    rowsError,
    retryRows: onRetryRows,
    hasGroup,
    needGroup,
  };
  const run = payload.run;
  const pageRef = useRef<HTMLDivElement>(null);
  return (
    <RunContext.Provider value={value}>
      <div ref={pageRef} className={`${fullWidth} ${styles.page}`}>
        <Stack gap="md">
          <RunHero
            run={run}
            model={model}
            live={live}
            passSummary={passSummary}
            slug={slug}
            listParam={api.listParam}
            basePath={basePath}
          />
          <ExperimentPanel run={run} slug={slug} />
          {/* C027: no Review history card; the hero's History button opens the review log */}
          {/* An exported file (C173) says it is a read-only snapshot above the page */}
          {snapshot ? null : <RunNotices run={run} readOnly={readOnly} />}
        </Stack>
        <RunReport pageRef={pageRef} />
      </div>
      {rowsPending ? null : (
        <Suspense fallback={null}>
          <TraceHost />
        </Suspense>
      )}
    </RunContext.Provider>
  );
}
