/**
 * UI state shared by the item rows and the item pane (text mode, hidden metadata fields, the open item) and the
 * trace drawer, hosted once around the item list and the Sweep table.
 */
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { readLocal, writeLocal } from '@/lib/storage';
import { getTextMode, type TextMode } from '@/lib/text';
import { useSearchParamsState } from '@/lib/url-state';
import { useCompare } from '../../CompareContext';
import { TraceDrawer } from '../rd/TraceDrawer';

export interface TraceTarget {
  /** Base run id whose trace is read. */
  runId: string;
  itemId: string;
  pass: number | null;
}

export interface ItemsUiValue {
  textMode: TextMode;
  setTextMode: (m: TextMode) => void;
  hiddenFields: Set<string>;
  setFieldHidden: (key: string, hide: boolean) => void;
  expanded: Set<string>;
  toggleExpanded: (itemId: string, open?: boolean) => void;
  /**
   * The ?item= the page opened with, until the list lands on it once; then null. A row the reader opens later (a
   * click, the pane's J/K) is never a deep link, so the list does not travel to it or pull the page back to it.
   */
  deepLink: { current: string | null };
  openTrace: (target: TraceTarget) => void;
  /** The inline Filters panel: its button is in the sticky nav (K6), the panel in the Items section. */
  filtersOpen: boolean;
  setFiltersOpen: (open: boolean) => void;
  /** Round 18 (owner note 8): the metrics the item table shows, in column order (the analysis metric first); never empty. */
  shownMetrics: string[];
  /** Show or hide one metric's columns; the last shown metric stays. The choice lasts in this browser. */
  setMetricShown: (metric: string, show: boolean) => void;
  /** Show every metric again. */
  showAllMetrics: () => void;
}

/** The metrics the reader hid from the item table, by name (a metric added later shows until it is hidden). */
export const HIDDEN_METRICS_KEY = 'qym:compare-hidden-metrics';

function readHiddenMetrics(): Set<string> {
  try {
    const v: unknown = JSON.parse(readLocal(HIDDEN_METRICS_KEY) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** The shown metrics in column order: the analysis metric leads, as on the run page; never none. */
export function shownMetricsOf(
  metrics: string[],
  hidden: ReadonlySet<string>,
  lead: string | null,
): string[] {
  const ordered = [...metrics].sort((a, b) => Number(b === lead) - Number(a === lead));
  const shown = ordered.filter((m) => !hidden.has(m));
  return shown.length ? shown : ordered.slice(0, 1);
}

const Ctx = createContext<ItemsUiValue | null>(null);

export function useItemsUi(): ItemsUiValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useItemsUi outside <ItemsUiHost>');
  return v;
}

export function ItemsUiHost({ children }: { children: ReactNode }) {
  const { model, c, metric } = useCompare();
  const { params, replaceUrlQuery } = useSearchParamsState();
  const [textMode, setTextMode] = useState<TextMode>(() => getTextMode());
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(c.view.item ? [c.view.item] : []));
  const [filtersOpen, setFiltersOpen] = useState(() => c.view.filters.rules.children.length > 0);
  const [hiddenMetrics, setHiddenMetrics] = useState<Set<string>>(readHiddenMetrics);
  const shownMetrics = useMemo(
    () => shownMetricsOf(model.metrics, hiddenMetrics, metric),
    [model.metrics, hiddenMetrics, metric],
  );
  const setMetricShown = useCallback(
    (m: string, show: boolean) => {
      setHiddenMetrics((prev) => {
        const next = new Set(prev);
        if (show) next.delete(m);
        // keep at least one metric on screen
        else if (shownMetricsOf(model.metrics, prev, metric).filter((x) => x !== m).length) next.add(m);
        writeLocal(HIDDEN_METRICS_KEY, next.size ? JSON.stringify([...next]) : null);
        return next;
      });
    },
    [model.metrics, metric],
  );
  const showAllMetrics = useCallback(() => {
    writeLocal(HIDDEN_METRICS_KEY, null);
    setHiddenMetrics(new Set());
  }, []);

  // The item ?item= currently names. A ref, not c.view.item: the URL lags a fast open-then-close.
  const named = useRef<string | null>(c.view.item);
  const deepLink = useRef<string | null>(c.view.item);
  const toggleExpanded = useCallback(
    (itemId: string, open?: boolean) => {
      const want = open ?? !expanded.has(itemId);
      deepLink.current = null;
      setExpanded((prev) => {
        const next = new Set(prev);
        if (want) next.add(itemId);
        else next.delete(itemId);
        return next;
      });
      // ?item= names the open item (the last one opened); closing it drops the param.
      if (want) {
        named.current = itemId;
        replaceUrlQuery({ item: itemId });
      } else if (named.current === itemId) {
        named.current = null;
        replaceUrlQuery({ item: null });
      }
    },
    [expanded, replaceUrlQuery],
  );

  // ?trace=<item_id>[&traceRun=<base run id>][&tracePass=N]
  const traceItem = params.get('trace');
  const traceRun = params.get('traceRun');
  const tracePass = parseInt(params.get('tracePass') ?? '', 10);
  const trace: TraceTarget | null = useMemo(() => {
    if (!traceItem) return null;
    if (traceRun)
      return { runId: traceRun, itemId: traceItem, pass: Number.isFinite(tracePass) ? tracePass : null };
    const run =
      model.runs.find((r) => r.byItem.get(traceItem)?.trace_id) ??
      model.runs.find((r) => r.byItem.has(traceItem));
    const row = run?.byItem.get(traceItem);
    return run && row ? { runId: run.base, itemId: row.item_id, pass: run.pass } : null;
  }, [traceItem, traceRun, tracePass, model.runs]);
  const openTrace = useCallback(
    (t: TraceTarget) => replaceUrlQuery({ trace: t.itemId, traceRun: t.runId, tracePass: t.pass }),
    [replaceUrlQuery],
  );

  const value = useMemo<ItemsUiValue>(
    () => ({
      textMode,
      setTextMode,
      hiddenFields: hidden,
      setFieldHidden: (k, hide) =>
        setHidden((h) => {
          const n = new Set(h);
          if (hide) n.add(k);
          else n.delete(k);
          return n;
        }),
      expanded,
      toggleExpanded,
      deepLink,
      openTrace,
      filtersOpen,
      setFiltersOpen,
      shownMetrics,
      setMetricShown,
      showAllMetrics,
    }),
    [
      textMode,
      hidden,
      expanded,
      toggleExpanded,
      openTrace,
      filtersOpen,
      shownMetrics,
      setMetricShown,
      showAllMetrics,
    ],
  );
  return (
    <Ctx.Provider value={value}>
      {children}
      {trace ? (
        <TraceDrawer
          key={`${trace.runId}:${trace.itemId}:${trace.pass ?? ''}`}
          runId={trace.runId}
          itemId={trace.itemId}
          pass={trace.pass}
          onClose={() => replaceUrlQuery({ trace: null, traceRun: null, tracePass: null })}
        />
      ) : null}
    </Ctx.Provider>
  );
}
