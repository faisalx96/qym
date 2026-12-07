/** One context for everything the run page sections read (run, model, view, live, filtered items). */
import {
  createContext,
  useCallback,
  useContext,
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { LiveRunState } from './hooks/useLiveRun';
import type { RunViewApi } from './hooks/useRunView';
import { analysisBase } from './lib/detailsMerge';
import type { FilteredItem } from './lib/filterRules';
import type { RunModel } from './lib/runModel';
import type { NeighborsPayload, PassSummary, RowGroup, RunPayload } from './types';

export interface RunPageValue {
  slug: string;
  runId: string;
  payload: RunPayload;
  model: RunModel;
  api: RunViewApi;
  live: LiveRunState;
  passSummary: PassSummary | null;
  /** Rows after every filter (page, rules, search, sort). */
  items: FilteredItem[];
  readOnly: boolean;
  scoresLocked: boolean;
  /** Path of this run without the query string. */
  basePath: string;
  /** From the run summary: how many review events there are (0 = no review-history request) and the pager's neighbours (default list order). */
  reviewEventCount: number | undefined;
  /** The summary (stage 1) has not answered yet. */
  summaryPending: boolean;
  summaryNeighbors: NeighborsPayload | null | undefined;
  /** Stage 2 has not answered yet: the payload is the run header (summary or list row) with no rows. */
  rowsPending: boolean;
  /** Stage 2 failed (R9, C019): the report shows one error panel in place of the sections and Items. */
  rowsError?: unknown;
  /** Ask for the rows again. */
  retryRows?: () => void;
  /** Whether the rows carry a group (always true for a payload loaded without `fields`). */
  hasGroup: (group: RowGroup) => boolean;
  /** Ask for a late group; idempotent. The rows gain the group when it arrives (`hasGroup` turns true). */
  needGroup: (group: RowGroup) => void;
}

export const RunContext = createContext<RunPageValue | null>(null);

export function useRunPage(): RunPageValue {
  const value = useContext(RunContext);
  if (!value) throw new Error('useRunPage must be used under <RunDetailPage>');
  return value;
}

/**
 * Stress round: re-provides the run page to the report sections (charts, categories, latency) with its data deferred.
 * Opening an item merges its details into the payload, and a filter change re-filters 5,000 rows: the Items table and
 * the item card answer at once, then React recomputes the charts in a background render that a click can interrupt.
 * Only data is deferred (model, items, payload, ctx, defs, rows state): the view and the setters stay current, so a
 * click in a chart never writes from a stale view. The value keeps its identity while nothing the sections read
 * changed, so opening an item (a new ?item=) does not re-render them at all.
 */
export function DeferredRunData({ children }: { children: ReactNode }) {
  const page = useRunPage();
  // An item's details merged into the payload change no score: keep the data computed for the base payload.
  const fresh = {
    base: analysisBase(page.payload),
    viewKey: page.api.viewKey,
    model: page.model,
    items: page.items,
    payload: page.payload,
    ctx: page.api.ctx,
    defs: page.api.defs,
  };
  const [held, setHeld] = useState(fresh);
  // a model rebuilt over the same payload (a project metric direction changed) is a real change
  const same =
    held.base === fresh.base &&
    held.viewKey === fresh.viewKey &&
    (held.payload !== fresh.payload || held.model === fresh.model);
  if (!same) setHeld(fresh);
  const src = same ? held : fresh;
  const model = useDeferredValue(src.model);
  const items = useDeferredValue(src.items);
  const payload = useDeferredValue(src.payload);
  const ctx = useDeferredValue(src.ctx);
  const defs = useDeferredValue(src.defs);
  const rowsPending = useDeferredValue(page.rowsPending);
  const hasGroup = useDeferredValue(page.hasGroup);
  // The latest page for the callbacks: the sections call them, never read them during render.
  const latest = useRef(page);
  useLayoutEffect(() => {
    latest.current = page;
  });
  const { view, selectedMetric, setView, replaceView, setFilters, clearFilters } = page.api;
  // The item and trace params are left out of the keys: the sections do not read them (a new ?item= must not
  // re-render them); the setters go through `latest`.
  const { itemParam, traceParam, listParam, tracePassParam } = page.api;
  const api = useMemo<RunViewApi>(
    () => ({
      itemParam,
      traceParam,
      listParam,
      tracePassParam,
      view,
      selectedMetric,
      setView,
      replaceView,
      setFilters,
      clearFilters,
      viewKey: src.viewKey,
      ctx,
      defs,
      setItemParam: (id) => latest.current.api.setItemParam(id),
      setTraceParam: (id, pass) => latest.current.api.setTraceParam(id, pass),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the item and trace params are left out on purpose (above)
    [view, selectedMetric, setView, replaceView, setFilters, clearFilters, src.viewKey, ctx, defs],
  );
  const retryRows = useCallback(() => latest.current.retryRows?.(), []);
  const { slug, runId, live, passSummary, readOnly, scoresLocked, basePath, reviewEventCount } = page;
  const { summaryPending, summaryNeighbors, rowsError, needGroup } = page;
  const value = useMemo<RunPageValue>(
    () => ({
      slug,
      runId,
      payload,
      model,
      api,
      live,
      passSummary,
      items,
      readOnly,
      scoresLocked,
      basePath,
      reviewEventCount,
      summaryPending,
      summaryNeighbors,
      rowsPending,
      rowsError,
      retryRows,
      hasGroup,
      needGroup,
    }),
    [
      slug,
      runId,
      payload,
      model,
      api,
      live,
      passSummary,
      items,
      readOnly,
      scoresLocked,
      basePath,
      reviewEventCount,
      summaryPending,
      summaryNeighbors,
      rowsPending,
      rowsError,
      retryRows,
      hasGroup,
      needGroup,
    ],
  );
  return <RunContext.Provider value={value}>{children}</RunContext.Provider>;
}
