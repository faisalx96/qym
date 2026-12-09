import { useCallback, useMemo } from 'react';
import { useSearchParamsState } from '@/lib/url-state';
import { parseScope, type AnalyzerScope } from './scope';

export { parseScope, type AnalyzerScope } from './scope';

export function parsePass(raw: string | null | undefined): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

/** URL state of the workspace: `run`, `pass`, `metric`, `scope` (names are a backend contract). */
export function useAnalyzerRoute() {
  const { params, replaceUrlQuery, pushUrlQuery } = useSearchParamsState();
  const runId = params.get('run') ?? '';
  const pass = parsePass(params.get('pass'));
  const metric = params.get('metric') ?? '';
  const scope = parseScope(params.get('scope'));
  // Switching between the run workspace and the guidance tabs is navigation: Back returns to the previous one.
  const setScope = useCallback(
    (next: AnalyzerScope) => pushUrlQuery({ scope: next === 'run' ? null : next }),
    [pushUrlQuery],
  );
  const setPass = useCallback((next: number | null) => replaceUrlQuery({ pass: next }), [replaceUrlQuery]);
  return useMemo(
    () => ({ runId, pass, metric, scope, setScope, setPass }),
    [runId, pass, metric, scope, setScope, setPass],
  );
}
