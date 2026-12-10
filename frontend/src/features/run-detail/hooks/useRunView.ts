/**
 * The page's view state lives in the query string (brief 04 §8 "URL"):
 * q, sort, view, metric, threshold, show, filters, page, hide_field[],
 * hide_metric_field[], plus item / pass / trace / list which are read here
 * too. Writes use replaceState and never scroll; a view write the reader
 * caused holds their place while the page redraws (viewAnchor).
 */
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { applyQueryUpdates, type QueryUpdates } from '@/lib/url-state';
import {
  buildFieldDefs,
  effectiveThresholds,
  readRunView,
  writeRunView,
  type FieldDef,
  type FilterContext,
  type PageFilters,
  type RunView,
} from '../lib/filterRules';
import { holdView, useViewAnchorTracking } from '../lib/viewAnchor';
import type { RunModel } from '../lib/runModel';

export interface RunViewApi {
  view: RunView;
  ctx: FilterContext;
  defs: FieldDef[];
  selectedMetric: string | null;
  setView: (patch: Partial<RunView> | ((prev: RunView) => Partial<RunView>)) => void;
  /** Replace the whole view (chip removal). */
  replaceView: (next: RunView, extra?: QueryUpdates) => void;
  setFilters: (patch: Partial<PageFilters> | ((prev: PageFilters) => Partial<PageFilters>)) => void;
  clearFilters: () => void;
  /** The query string of the view alone (no item or trace params): equal keys, equal views. */
  viewKey: string;
  /** Non-view params the page also owns. */
  itemParam: string | null;
  traceParam: string | null;
  listParam: string | null;
  setItemParam: (itemId: string | null) => void;
  setTraceParam: (itemId: string | null, pass?: number | null) => void;
  tracePassParam: number | null;
}

export function readPassParam(params: URLSearchParams): number | null {
  const raw = params.get('pass');
  const n = raw ? parseInt(raw, 10) : NaN;
  return Number.isFinite(n) && n >= 1 ? n : null;
}

/** Query params that address an item or a trace, not the view. */
const NOT_VIEW = ['item', 'item_id', 'trace', 'trace_pass'];

export function useRunView(model: RunModel): RunViewApi {
  const [params, setParams] = useSearchParams();
  useViewAnchorTracking();
  const repeatAggregate = model.isRepeat && !model.viewPass;
  const decodeCtx = useMemo(
    () => ({
      model,
      metricNames: model.metricNames,
      metadataKeys: model.allMetadataKeys,
      rows: model.rows,
      repeatAggregate,
    }),
    [model, repeatAggregate],
  );
  // Stress round: ?item / ?trace change on every item open and close. They are not part of the view, so the view (and
  // the ctx, defs and every tab model keyed on it) keeps its identity: opening an item re-rendered every tab before.
  const viewKey = useMemo(() => {
    const p = new URLSearchParams(params);
    for (const k of NOT_VIEW) p.delete(k);
    return p.toString();
  }, [params]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on viewKey: params outside the view do not count
  const view = useMemo(() => readRunView(params, decodeCtx), [viewKey, decodeCtx]);
  const selectedMetric = view.metric ?? model.defaultMetric;
  const ctx = useMemo<FilterContext>(
    () => ({ model, thresholds: effectiveThresholds(model, view), selectedMetric, repeatAggregate }),
    [model, view, selectedMetric, repeatAggregate],
  );
  const defs = useMemo(() => buildFieldDefs(ctx), [ctx]);

  const write = useCallback(
    (next: RunView, extra: QueryUpdates = {}) => {
      // the scope bar, the sidebar and every section change with the view: the control pressed stays in place
      holdView(() =>
        setParams((prev) => applyQueryUpdates(prev, { ...writeRunView(next, model, defs), ...extra }), {
          replace: true,
          preventScrollReset: true,
        }),
      );
    },
    [defs, model, setParams],
  );

  const setView = useCallback(
    (patch: Partial<RunView> | ((prev: RunView) => Partial<RunView>)) => {
      const p = typeof patch === 'function' ? patch(view) : patch;
      const next: RunView = { ...view, ...p };
      // any filter/search/sort change resets the page unless the patch sets it
      if (
        !('page' in p) &&
        Object.keys(p).some((k) => k !== 'hideFields' && k !== 'hideMetricFields' && k !== 'view')
      ) {
        next.page = 1;
      }
      write(next);
    },
    [view, write],
  );

  const setFilters = useCallback(
    (patch: Partial<PageFilters> | ((prev: PageFilters) => Partial<PageFilters>)) => {
      const p = typeof patch === 'function' ? patch(view.filters) : patch;
      write({ ...view, page: 1, filters: { ...view.filters, ...p } });
    },
    [view, write],
  );

  const clearFilters = useCallback(() => {
    write({
      ...view,
      show: 'all',
      dataset: null,
      page: 1,
      filters: readRunView(new URLSearchParams(), decodeCtx).filters,
    });
  }, [decodeCtx, view, write]);

  const setParam = useCallback(
    (key: 'item' | 'trace', value: string | null, tracePass: number | null = null) => {
      setParams(
        (prev) =>
          applyQueryUpdates(prev, {
            [key]: value,
            ...(key === 'item' ? { item_id: null } : { trace_pass: value ? tracePass : null }),
          }),
        {
          replace: true,
          preventScrollReset: true,
        },
      );
    },
    [setParams],
  );

  return useMemo(
    () => ({
      view,
      ctx,
      defs,
      selectedMetric,
      setView,
      replaceView: write,
      setFilters,
      clearFilters,
      viewKey,
      itemParam: params.get('item') ?? params.get('item_id'),
      traceParam: params.get('trace'),
      listParam: params.get('list'),
      setItemParam: (id) => setParam('item', id),
      setTraceParam: (id, pass) => setParam('trace', id, pass ?? null),
      tracePassParam: Number(params.get('trace_pass')) || null,
    }),
    [view, ctx, defs, selectedMetric, setView, write, setFilters, clearFilters, viewKey, params, setParam],
  );
}
