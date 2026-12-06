/** The runs view in the URL (replace, never push): parse, patch, debounce the search. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { normalizeSearch } from '@/lib/runs-order';
import { parseView, viewKeys, viewToParams, type RunsView } from './urlState';

export type ViewPatch = Partial<RunsView> | ((v: RunsView) => RunsView);

/** The last view (filters, sort, page) of one runs page in one project, for this tab. */
const rememberKey = (name: string, slug: string) => `qym:runs-view:${name}:${slug}`;

const viewQuery = (params: URLSearchParams) => viewToParams(parseView(params)).toString();

/** The stored view, read through the parser so a value from an older build cannot name a filter that is gone. */
function readRemembered(key: string): string {
  try {
    return viewQuery(new URLSearchParams(sessionStorage.getItem(key) ?? ''));
  } catch {
    return '';
  }
}

function writeRemembered(key: string, value: string) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    // storage unavailable: the view just is not remembered
  }
}

/** `params` with its view replaced by the view of `query`; every other parameter stays. */
function withView(params: URLSearchParams, query: string): URLSearchParams {
  const out = new URLSearchParams(params);
  for (const key of viewKeys(params)) out.delete(key);
  for (const [k, v] of new URLSearchParams(query)) out.append(k, v);
  return out;
}

/**
 * `remember`: the name of a page that keeps its view while the user is elsewhere (feedback 22 Nov: "i filter runs
 * list, go inside a run, click runs list again and the filter selection is gone"). The page opened without a view in
 * its URL (the sidebar link, a breadcrumb) starts from the view it had last in this project and tab; a URL that
 * carries a view always wins. The remembered view applies from the first render, so the page never loads the
 * unfiltered rows first. Clearing every filter clears the memory.
 */
export function useRunsView({ remember }: { remember?: string } = {}) {
  const [params, setParams] = useSearchParams();
  const { slug = '' } = useParams();
  const storeKey = remember && slug ? rememberKey(remember, slug) : null;
  const own = useMemo(() => viewQuery(params), [params]);
  // what was restored for which page: `query` stays set until the URL carries it, then it is spent
  const [restore, setRestore] = useState<{ key: string; query: string } | null>(null);
  const pending =
    storeKey && !own ? (restore?.key === storeKey ? restore.query : readRemembered(storeKey)) : '';
  const view = useMemo(() => parseView(pending ? withView(params, pending) : params), [params, pending]);
  // derived during render (not in an effect): the next render already knows what it restored
  if (storeKey && (restore?.key !== storeKey || restore.query !== pending))
    setRestore({ key: storeKey, query: pending });
  useEffect(() => {
    if (!storeKey) return;
    if (pending) setParams((prev) => withView(prev, pending), { replace: true });
    else writeRemembered(storeKey, own);
  }, [storeKey, pending, own, setParams]);
  const setView = useCallback(
    (patch: ViewPatch, keepPage = false) => {
      setParams(
        (prev) => {
          const cur = parseView(prev);
          const next = typeof patch === 'function' ? patch(cur) : { ...cur, ...patch };
          if (!keepPage && !(typeof patch !== 'function' && 'page' in patch)) next.page = 1;
          const out = new URLSearchParams(prev);
          for (const key of viewKeys(prev)) out.delete(key);
          for (const [k, v] of viewToParams(next)) out.append(k, v);
          return out;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  const setPage = useCallback((page: number) => setView({ page }, true), [setView]);
  return { view, setView, setPage };
}

/** Local text with a 200 ms debounce into the URL; follows external URL changes (Clear, Esc, back). */
export function useDebouncedSearch(urlValue: string, commit: (q: string) => void, delay = 200) {
  const [text, setText] = useState(urlValue);
  const [seen, setSeen] = useState(urlValue);
  if (seen !== urlValue) {
    setSeen(urlValue);
    if (normalizeSearch(text) !== urlValue) setText(urlValue);
  }
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const change = useCallback(
    (value: string) => {
      setText(value);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => commit(normalizeSearch(value)), delay);
    },
    [commit, delay],
  );
  const flush = useCallback(
    (value: string) => {
      clearTimeout(timer.current);
      setText(value);
      commit(normalizeSearch(value));
    },
    [commit],
  );
  return { text, change, flush };
}
