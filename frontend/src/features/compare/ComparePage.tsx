/**
 * Compare runs (brief 05, UX_DECISION variant C "item-first"): the aligned item
 * diff list is the page; a sticky delta line is the header and filter control;
 * analytics live in a side panel that follows the filter. `/compare` and
 * `/projects/:slug/compare` share this page; the URL is the whole state.
 */
import { useEffect, useLayoutEffect, useMemo } from 'react';
import { restoreScroll } from '@/lib/scrollToElement';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { projectPath } from '@/app/routes';
import { useDocumentTitle, useOptionalProject } from '@/features/shell';
import { fullWidth } from '@/features/shell/layout';
import { useRememberCount } from '@/lib/lastCount';
import { KEYS, readLocal } from '@/lib/storage';
import { EmptyState, ErrorState, Icon, LinkButton, PageHeader, SeriesHighlightRoot, useToast } from '@/ui';
import { CompareCtx, displayLetters, type CompareValue } from './CompareContext';
import { CompareBar } from './components/CompareBar';
import { CompareBody } from './components/CompareBody';
import { COMPARE_ITEMS, CompareSkeleton, compareScope } from './components/CompareSkeleton';
import { ItemsUiHost } from './components/items/ItemsUi';
import { CompareHero } from './components/CompareHero';
import { SweepView } from './components/sweep/SweepView';
import { DetailsProvider, useNewDetailsStore } from './hooks/useDetails';
import { useCompareController, type CompareController } from './hooks/useCompareController';
import { useColumns } from './hooks/useColumnStats';
import { useCompareSearch } from './hooks/useCompareSearch';
import { applyFilters, defsInDisplayOrder } from './lib/filters';
import { displayRank } from './lib/order';
import { scopedOrAll, sectionScope } from './lib/sectionScope';
import { homeCompareUrl } from './lib/homeProject';
import { MAX_COMPARE_RUNS, passRefBase } from './lib/refs';
import type { CompareModel } from './lib/model';
import { computeComparisonStats } from './lib/stats';
import { compareTitle } from './lib/title';
import styles from './ComparePage.module.css';

function BackLink({ slug }: { slug: string | undefined }) {
  return (
    <LinkButton to={slug ? projectPath(slug) : '/'} variant="neutral" icon={<Icon name="prev" size={12} />}>
      Back to runs
    </LinkButton>
  );
}

export function ComparePage() {
  const c = useCompareController();
  const project = useOptionalProject();
  const slug = project?.slug ?? readLocal(KEYS.lastProjectSlug) ?? undefined;
  const store = useNewDetailsStore();
  const titleInfo = useColumns(c.model, c.view);
  // The tab names what is compared (C245); 'Compare' is the page's one name until the runs load (C147).
  useDocumentTitle(
    c.model && c.model.runs.length >= 2 && titleInfo ? compareTitle(c.model, titleInfo.baseline) : 'Compare',
  );
  // A run removed from the comparison unmounts the body while the new set loads; put the reader back where they were.
  useLayoutEffect(() => {
    if (c.model) restoreScroll();
  }, [c.model]);
  // Round 19: runs of one project compare inside it ("<project> › Runs › Compare" and its sidebar, as a run page)
  const navigate = useNavigate();
  const location = useLocation();
  const home = c.model
    ? homeCompareUrl(
        c.model.runs.map((r) => r.run.project?.slug),
        project?.slug,
        location.search,
        location.hash,
      )
    : null;
  useEffect(() => {
    if (home) navigate(home, { replace: true });
  }, [home, navigate]);

  const [searchParams] = useSearchParams();
  const sideA = searchParams.getAll('cohortA').length;
  const sideB = searchParams.getAll('cohortB').length;
  let body;
  if (c.selectionState === 'none' && sideA !== sideB && sideA + sideB > 0)
    body = (
      <EmptyState
        title="The two sides do not match"
        body={`Both sides need the same number of runs; this link has ${sideA} on side A and ${sideB} on side B.`}
        action={<BackLink slug={slug} />}
      />
    );
  else if (c.selectionState === 'none')
    body = (
      <EmptyState
        title="No runs to compare"
        body="Select two or more runs on the Runs page and press Compare."
        action={<BackLink slug={slug} />}
      />
    );
  else if (c.selectionState === 'too_few')
    body = (
      <EmptyState
        title="Select at least two runs"
        body={
          c.refs.length === 1
            ? 'This run has one pass. A comparison needs two or more runs, or one run with several passes.'
            : 'A comparison needs two or more runs.'
        }
        action={<BackLink slug={slug} />}
      />
    );
  else if (c.tooMany)
    body = (
      <ErrorState
        error={new Error(`Compare at most ${MAX_COMPARE_RUNS} runs at once (${c.refs.length} requested)`)}
        title="Too many runs"
        message={`Compare at most ${MAX_COMPARE_RUNS} runs at once; this link has ${c.refs.length}.`}
      />
    );
  else if (c.query.error)
    body = <ErrorState error={c.query.error} title="Couldn’t load this comparison" onRetry={c.retry} />;
  // The skeleton mounts at once: its bones wait out the shared reveal clock, so a fast load shows no flash.
  else if (c.query.isPending)
    body = (
      <CompareSkeleton
        runs={c.refs.length}
        passes={new Set(c.refs.map(passRefBase)).size === 1}
        refs={c.refs}
      />
    );
  else if (!c.model || c.model.runs.length < 2)
    body = (
      <EmptyState
        title={
          c.missing.length === 1
            ? 'A run in this comparison was not found'
            : 'Runs in this comparison were not found'
        }
        body={`${c.missing.length || 'Some'} of the runs in this link ${c.missing.length === 1 ? 'was' : 'were'} deleted or ${c.missing.length === 1 ? 'is' : 'are'} not visible to you. A comparison needs at least 2 runs.${c.missing.length ? ` Missing: ${c.missing.slice(0, 5).join(', ')}${c.missing.length > 5 ? ` and ${c.missing.length - 5} more` : ''}` : ''}`}
        action={<BackLink slug={slug} />}
      />
    );
  else
    body = (
      <DetailsProvider store={store}>
        <CompareLoaded c={c} model={c.model} slug={slug} />
      </DetailsProvider>
    );

  // Round 18: the page fills the content area as the run page does (fullWidth, no reading-width cap)
  return (
    <div className={`${fullWidth} ${styles.page}`} data-testid="compare-page">
      {/* C245: every state but the report keeps the page header; round 19: the loading frame has the hero instead */}
      {(c.model && c.selectionState === 'ok' && !c.tooMany && !c.query.error && c.model.runs.length >= 2) ||
      (c.query.isPending && c.selectionState === 'ok' && !c.tooMany) ? null : (
        <PageHeader title="Compare runs" />
      )}
      {body}
    </div>
  );
}

function MissingToast({ missing }: { missing: string[] }) {
  const toast = useToast();
  const key = missing.join(',');
  useEffect(() => {
    if (!key) return;
    const n = key.split(',').length;
    toast.show(
      `${n} run${n === 1 ? '' : 's'} in this link ${n === 1 ? 'was' : 'were'} deleted or ${n === 1 ? 'is' : 'are'} not visible to you, so ${n === 1 ? 'it is' : 'they are'} left out. Missing: ${key.split(',').join(', ')}`,
      { tone: 'warning' },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}

function CompareLoaded({
  c,
  model,
  slug,
}: {
  c: CompareController;
  model: CompareModel;
  slug: string | undefined;
}) {
  const info = useColumns(model, c.view, c.cohorts);
  // the next cold load of this comparison draws a page of its items (CompareSkeleton)
  useRememberCount(COMPARE_ITEMS, compareScope(c.refs), model.itemIds.length);
  const metric = c.metric;
  const search = useCompareSearch(model, c.view.q, c.view.filters.rules);
  const result = useMemo(
    () =>
      metric
        ? applyFilters({
            model,
            view: c.view,
            metric,
            thresholds: c.thresholds,
            groups: c.cohorts,
            match: search.matcher,
          })
        : null,
    [model, c.view, metric, c.thresholds, c.cohorts, search.matcher],
  );
  const itemIds = useMemo(() => (result ? result.items.map((i) => i.itemId) : []), [result]);
  // D13-A (round 26, replaces C011): every section follows the Items filter. A section with its own filter control
  // reads the items every other filter keeps (the run page's latency rule), so its control stays usable.
  const sectionIds = useMemo(
    () =>
      metric
        ? sectionScope(
            {
              model,
              view: c.view,
              metric,
              thresholds: c.thresholds,
              groups: c.cohorts,
              match: search.matcher,
            },
            itemIds,
          )
        : { averages: itemIds, overview: itemIds },
    [model, c.view, metric, c.thresholds, c.cohorts, search.matcher, itemIds],
  );
  const stats = useMemo(
    () =>
      c.ctx ? computeComparisonStats(model, c.ctx, scopedOrAll(sectionIds.overview, model.itemIds)) : null,
    [model, c.ctx, sectionIds.overview],
  );
  // the filter fields per run and the Winner choices in display order (the baseline first)
  const defs = useMemo(
    () => (result && info ? defsInDisplayOrder(result.defs, info.order) : []),
    [result, info],
  );
  // r26 (D9): letters and colours follow the display order, so the baseline is A and takes the first colour
  const order = info?.order;
  const letters = useMemo(
    () =>
      displayLetters(
        model.runs.map((r) => r.ref),
        order,
        c.cohorts,
      ),
    [model, order, c.cohorts],
  );
  const slots = useMemo(() => displayRank(order ?? []), [order]);
  if (!info || !metric || !c.ctx || !result || !stats)
    return (
      <ErrorState
        error={new Error('These runs have no metrics to compare.')}
        title="Nothing to compare"
        compact
      />
    );
  const value: CompareValue = {
    c,
    model,
    metric,
    ctx: c.ctx,
    columns: info.columns,
    baseline: info.baseline,
    order: info.order,
    items: result.items,
    itemIds,
    stats,
    sectionIds,
    defs,
    cohorts: c.cohorts,
    slug,
    searchPending: search.pending,
    letter: (i: number) => letters[i] ?? String(i + 1),
    slot: (i: number) => slots.get(i) ?? i,
  };
  const sweep = c.view.tab === 'sweep' && !!c.cohorts;
  return (
    <CompareCtx.Provider value={value}>
      <MissingToast missing={c.missing} />
      <SeriesHighlightRoot className={styles.focusRoot}>
        {/* Round 19: the run page's hero card (title, controls, Export HTML, notices, facts, cohort sides) */}
        <CompareHero />
        {/* CompareBar reads the Items UI state (Filters open), so it sits inside the host too (K6). It is the run
            page's SectionNavBar; it sets --report-nav-h on this root, which the sections and the item pane read. */}
        <ItemsUiHost>
          {sweep ? null : <CompareBar />}
          {sweep ? <SweepView /> : <CompareBody />}
        </ItemsUiHost>
      </SeriesHighlightRoot>
    </CompareCtx.Provider>
  );
}
