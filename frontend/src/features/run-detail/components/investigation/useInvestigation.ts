import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/http';
import { runKeys } from '@/api/runs';
import { useRunPage } from '../../RunContext';

export type Event = { event: string; text: string; elapsed: number; args?: string; status?: string };
export type Case = {
  status: string;
  failed: number[];
  events: Event[];
  brief?: string;
  saved?: number[];
  protected?: number[];
  unresolved?: number[];
  traces?: Record<string, string | number>;
  probes?: (
    | { sql: string; columns: string[]; rows: unknown[][]; evidence_id: string }
    | { tool: string; result: unknown; evidence_id: string }
  )[];
  result?: {
    issues: {
      category: string;
      sub_category: string;
      summary: string;
      where: string;
      why: string;
      findings: string;
      fix: string;
      reasoning: string;
      affected_passes: number[];
      evidence?: string[];
    }[];
    question: string;
  };
  decision?: { decision: string; reason: string };
  /** Why the item was given up after its retries (status Failed). */
  error?: string;
};
/** A finding the investigator recorded with the commit results tool. */
export type Committed = {
  id: string;
  item_id: string;
  status: 'committed' | 'reviewed' | 'superseded';
  category: string;
  subcategory: string;
  summary: string;
  passes: number[];
  evidence: string[];
};
export type Job = {
  id: string;
  status: string;
  scope: string;
  position?: number;
  params: { minimum: number; metric: string; focus: string; instructions?: string; retry_of?: string };
  progress: {
    items: Record<string, Case>;
    review?: Event[];
    model?: string;
    reviewer_model?: string;
    profile?: string;
    sources?: string;
    error?: string;
    seconds?: number;
    /** Items given up after their retries. The others were still saved. */
    failed?: number;
  };
};
type State = {
  enabled: boolean;
  failed: Record<string, number[]>;
  metrics: string[];
  parallel: number;
  samples: number;
  /** Project managers and admins may run an investigation again with instructions. */
  manage?: boolean;
  job: Job | null;
};
type Feed = { enabled: boolean; running: number; latest?: string };
export const url = '/api/investigations';
export const active = (j?: Job | null) => Boolean(j && ['Queued', 'Running', 'Reviewing'].includes(j.status));
const feedKey = (runId: string) => ['analysis-feed', runId] as const;

export function useAnalysisFeed(runId: string, enabled = true) {
  return useQuery({
    queryKey: feedKey(runId),
    queryFn: () => api.get<Feed>(url + '/feed?' + new URLSearchParams({ run_id: runId })),
    enabled: enabled && !!runId,
    staleTime: 3000,
    retry: false,
    refetchInterval: (q) => (q.state.data?.running ? 1500 : false),
    refetchOnMount: 'always',
  });
}

/** Every committed record of one item, whatever its review status. */
export function useCommitted(runId: string, itemId: string, version: string) {
  return useQuery({
    queryKey: ['investigations', runId, itemId, 'committed', version],
    queryFn: () =>
      api.get<{ results: Committed[] }>(
        url + '/results?' + new URLSearchParams({ run_id: runId, item_id: itemId, status: 'all' }),
      ),
    enabled: !!runId && !!itemId,
    retry: false,
    select: (data) => data.results,
  });
}

/** The run remains subscribed even if a user closes a busy drawer or a batch dialog. */
export function useRefreshAnalysis() {
  const { runId, readOnly } = useRunPage();
  const qc = useQueryClient();
  const feed = useAnalysisFeed(runId, !readOnly);
  const latest = feed.data?.latest;
  useEffect(() => {
    if (!latest || qc.getQueryData(['analysis-applied', runId]) === latest) return;
    qc.setQueryData(['analysis-applied', runId], latest);
    void qc.invalidateQueries({ queryKey: runKeys.all(runId) });
    void qc.invalidateQueries({ queryKey: ['investigations', runId] });
  }, [latest, qc, runId]);
  return feed.data?.enabled;
}

export function useInvestigation(itemId = '', preferred = '') {
  const { runId, readOnly, api: page } = useRunPage();
  const [metric, setMetric] = useState('');
  const [minimum, setMinimum] = useState(0);
  const [parallel, setParallel] = useState(0);
  const [focus, setFocus] = useState('');
  const [instructions, setInstructions] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const qc = useQueryClient();
  const key = ['investigations', runId, itemId];
  const query = useQuery({
    queryKey: key,
    queryFn: () => api.get<State>(url + '?' + new URLSearchParams({ run_id: runId, item_id: itemId })),
    enabled: !readOnly && !!runId,
    retry: false,
    refetchInterval: (q) => (active(q.state.data?.job) ? 1500 : false),
  });
  const state = query.data;
  const job = state?.job;
  const options = state?.metrics ?? [];
  const target =
    [metric, preferred, job?.params.metric, page?.selectedMetric, 'accuracy'].find(
      (m) => m && options.includes(m),
    ) ||
    options[0] ||
    '';
  const min = minimum || Math.min(4, state?.samples ?? 1);
  const workers = parallel || Math.min(2, state?.parallel ?? 1);
  const launch = async (cancel = false) => {
    if (!state) return;
    setBusy(true);
    setError('');
    try {
      if (cancel && job) {
        await api.post(url + '/' + job.id + '/cancel', {});
        await query.refetch();
      } else {
        const data = await api.post<Job>(url, {
          run_id: runId,
          item_id: itemId,
          metric: target,
          minimum: itemId ? 1 : min,
          parallel: itemId ? 1 : workers,
          focus: focus.trim(),
        });
        qc.setQueryData(key, { ...state, job: data });
        setFocus('');
      }
      await qc.invalidateQueries({ queryKey: feedKey(runId) });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not analyze this item');
    } finally {
      setBusy(false);
    }
  };
  const rerun = async () => {
    if (!state || !job) return;
    setBusy(true);
    setError('');
    try {
      const data = await api.post<Job>(url + '/' + job.id + '/retry', {
        instructions: instructions.trim(),
        failed_only: true,
      });
      qc.setQueryData(key, { ...state, job: data });
      setInstructions('');
      await qc.invalidateQueries({ queryKey: feedKey(runId) });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not run the analysis again');
    } finally {
      setBusy(false);
    }
  };
  return {
    state,
    job,
    instructions,
    setInstructions,
    rerun,
    target,
    setMetric,
    min,
    setMinimum,
    workers,
    setParallel,
    focus,
    setFocus,
    busy,
    error,
    launch,
    loading: query.isLoading,
    enabled: !!(state?.enabled && options.length && !readOnly),
  };
}
export type Analysis = ReturnType<typeof useInvestigation>;
