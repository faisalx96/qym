/**
 * The compare page's state: the URL is the single source of truth (selection,
 * baseline, columns, metric, filters, sort, page, tab, open item). The
 * runs list's sessionStorage handoff is read once and immediately moved into
 * the URL (brief 05 §8 "State placement"); the page never writes it.
 */
import { useCallback, useEffect, useMemo } from 'react';
import { rememberScroll } from '@/lib/scrollToElement';
import { compareKeys, useCompareQuery } from '@/api/compare';
import { useSearchParamsState } from '@/lib/url-state';
import { buildCompareModel, type CompareModel } from '../lib/model';
import {
  baseRunIds,
  expandRefs,
  MAX_COMPARE_RUNS,
  MIN_COMPARE_RUNS,
  passRefBase,
  passRefNumber,
  readSelection,
  selectionParams,
} from '../lib/refs';
import { defaultColumns, readView, writeView, type CompareView } from '../lib/filters';
import { resolveCohorts, type CohortGroups } from '../lib/cohort';
import { metricColumns, resolveBaseline } from '../lib/baseline';
import { baselineSideFirst } from '../lib/order';
import { metricCtx, type MetricCtx } from '../lib/scoring';
import { useQueryClient } from '@tanstack/react-query';

function safeStorage(): Pick<Storage, 'getItem'> | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export interface CompareController {
  /** Requested refs before expansion (URL / session). */
  refs: string[];
  tooMany: boolean;
  selectionState: 'none' | 'too_few' | 'ok';
  query: ReturnType<typeof useCompareQuery>;
  model: CompareModel | null;
  view: CompareView;
  /** Item metric: view.metric else the model default. */
  metric: string | null;
  /** Overview metric (the same one; the legacy page kept one selection for both). */
  thresholds: Record<string, number>;
  ctx: MetricCtx | null;
  cohorts: CohortGroups | null;
  setView: (patch: Partial<CompareView>, opts?: { keepPage?: boolean }) => void;
  setThreshold: (metric: string, value: number | null) => void;
  setCohortLabels: (labels: { leftLabel?: string; rightLabel?: string }) => void;
  removeRun: (ref: string) => void;
  /** Missing runs the server could not return. */
  missing: string[];
  retry: () => void;
}

export function useCompareController(): CompareController {
  const { params, replaceUrlQuery } = useSearchParamsState();
  const qc = useQueryClient();
  const selection = useMemo(() => readSelection(params, safeStorage()), [params]);

  // sessionStorage handoff -> URL (replace, so Back leaves the page).
  useEffect(() => {
    if (selection.source !== 'session') return;
    const next = selectionParams(selection.refs, selection.cohorts);
    replaceUrlQuery({
      runs: next.getAll('runs'),
      cohortA: next.getAll('cohortA'),
      cohortB: next.getAll('cohortB'),
      cohortALabel: next.get('cohortALabel'),
      cohortBLabel: next.get('cohortBLabel'),
    });
  }, [selection, replaceUrlQuery]);

  const bases = useMemo(() => baseRunIds(selection.refs), [selection.refs]);
  const tooMany = bases.length > MAX_COMPARE_RUNS;
  // C211: a single whole run loads, and expands to its passes; it is too few only once it turns out to have one pass
  const single = selection.refs.length === 1 && passRefNumber(selection.refs[0]!) === null;
  const requested: CompareController['selectionState'] = !selection.refs.length
    ? 'none'
    : selection.refs.length < MIN_COMPARE_RUNS && !single
      ? 'too_few'
      : 'ok';
  const query = useCompareQuery(requested === 'ok' && !tooMany ? bases : []);

  const model = useMemo(() => {
    if (!query.data) return null;
    const refs = selection.cohorts ? [...selection.cohorts.left, ...selection.cohorts.right] : selection.refs;
    return buildCompareModel(query.data, refs);
  }, [query.data, selection]);
  const selectionState: CompareController['selectionState'] =
    single && model && model.runs.length < MIN_COMPARE_RUNS && !(query.data?.missing_runs ?? []).length
      ? 'too_few'
      : requested;

  const cohortGroups = useMemo(() => {
    if (!model || !query.data) return null;
    const explicit = selection.cohorts
      ? {
          left: expandRefs(
            selection.cohorts.left,
            query.data.runs.map((r) => r.run),
          ),
          right: expandRefs(
            selection.cohorts.right,
            query.data.runs.map((r) => r.run),
          ),
          leftLabel: selection.cohorts.leftLabel,
          rightLabel: selection.cohorts.rightLabel,
        }
      : null;
    return resolveCohorts(model, explicit);
  }, [model, query.data, selection.cohorts]);

  const view = useMemo(
    () =>
      readView(params, {
        metrics: model?.metrics ?? [],
        metadataKeys: model?.metadataKeys ?? [],
        runCount: model?.runs.length ?? 0,
        rows: model ? model.runs.flatMap((r) => r.rows) : [],
        baseCount: model?.bases.length ?? 2,
      }),
    [params, model],
  );
  // r27 (owner S9, as D9 "the baseline is always A and first"): the side that holds the baseline is side A everywhere
  // (rows, legend, drawer, Sweep). A baseline on the URL's side B swaps the sides here; the URL keeps its order.
  const cohorts = useMemo<CohortGroups | null>(() => {
    if (!model || !cohortGroups) return cohortGroups;
    const base = resolveBaseline(metricColumns(model, view.columns), view.baseline, model);
    return baselineSideFirst(model, base, cohortGroups);
  }, [model, cohortGroups, view.columns, view.baseline]);
  const swapped = !!cohorts?.swapped;
  const metric = view.metric ?? model?.defaultMetric ?? null;
  const thresholds = view.thresholds;
  const ctx = useMemo(
    () => (model && metric ? metricCtx(model, metric, thresholds) : null),
    [model, metric, thresholds],
  );

  const baseCount = model?.bases.length ?? 2;
  const write = useCallback(
    (next: CompareView) =>
      replaceUrlQuery(writeView(next, model?.defaultMetric ?? null, defaultColumns(baseCount))),
    [replaceUrlQuery, model?.defaultMetric, baseCount],
  );
  const setView = useCallback<CompareController['setView']>(
    (patch, opts) => {
      // Any filter-like change returns to page 1 unless the caller says otherwise.
      const resets = Object.keys(patch).some(
        (k) =>
          k !== 'page' &&
          k !== 'item' &&
          k !== 'tab' &&
          k !== 'columns' &&
          k !== 'baseline' &&
          k !== 'catView',
      );
      write({ ...view, ...patch, page: patch.page ?? (resets && !opts?.keepPage ? 1 : view.page) });
    },
    [view, write],
  );
  const setThreshold = useCallback(
    (m: string, value: number | null) => {
      const next = { ...view.thresholds };
      if (value === null) delete next[m];
      else next[m] = value;
      write({ ...view, thresholds: next, page: 1 });
    },
    [view, write],
  );
  const setCohortLabels = useCallback<CompareController['setCohortLabels']>(
    (labels) => {
      if (!selection.cohorts) return;
      // the shown sides may be the URL's swapped (S9): the shown left is the URL's side B then
      const urlA = swapped ? labels.rightLabel : labels.leftLabel;
      const urlB = swapped ? labels.leftLabel : labels.rightLabel;
      replaceUrlQuery({
        cohortALabel: urlA ?? selection.cohorts.leftLabel,
        cohortBLabel: urlB ?? selection.cohorts.rightLabel,
      });
    },
    [replaceUrlQuery, selection.cohorts, swapped],
  );
  const removeRun = useCallback(
    (ref: string) => {
      rememberScroll();
      const base = passRefBase(ref);
      const drop = (list: string[]) => list.filter((r) => passRefBase(r) !== base);
      if (selection.cohorts) {
        // A cohort stays paired: removing one run of a side removes the same slot of the other.
        const { left, right } = selection.cohorts;
        const i = left.findIndex((r) => passRefBase(r) === base);
        const j = right.findIndex((r) => passRefBase(r) === base);
        const slot = i >= 0 ? i : j;
        if (slot < 0) return;
        const keep = (list: string[]) => list.filter((_, k) => k !== slot);
        const nextLeft = keep(left);
        const nextRight = keep(right);
        if (nextLeft.length < 1) return;
        replaceUrlQuery({ cohortA: nextLeft, cohortB: nextRight });
        return;
      }
      const next = drop(selection.refs);
      if (next.length < MIN_COMPARE_RUNS) return;
      replaceUrlQuery({ runs: next });
    },
    [replaceUrlQuery, selection],
  );
  const retry = useCallback(() => {
    void qc.invalidateQueries({ queryKey: compareKeys.all });
    void query.refetch();
  }, [qc, query]);

  return {
    refs: selection.refs,
    tooMany,
    selectionState,
    query,
    model,
    view,
    metric,
    thresholds,
    ctx,
    cohorts,
    setView,
    setThreshold,
    setCohortLabels,
    removeRun,
    missing: (query.data?.missing_runs ?? []).map((m) => m.run_id),
    retry,
  };
}
