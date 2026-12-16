/**
 * Root cause analysis by the project's RCA runner: settings, the runner key, and investigations.
 * The runner itself is a separate program in the project's namespace (runners/rca); these are the page routes.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/http';
import { platformUrl } from '@/lib/runtime';

export type RcaStatus = 'queued' | 'preparing' | 'running' | 'reviewing' | 'done' | 'failed' | 'canceled';
export const RCA_ACTIVE: readonly RcaStatus[] = ['queued', 'preparing', 'running', 'reviewing'];

export interface RcaSettingsValues {
  enabled: boolean;
  max_sessions: number;
  session_minutes: number;
  max_items: number;
  threshold: number;
  score_metric: string;
  instructions: string;
  version: number;
  updated_at: string | null;
}

export interface RcaRunnerInfo {
  version?: string;
  kit?: string;
  opencode?: string;
  model?: string;
  max_sessions?: number;
  session_memory_mb?: number;
  langfuse?: boolean;
  dataiku?: boolean;
  host?: string;
}

export interface RcaRunner {
  key: string;
  name: string;
  info: RcaRunnerInfo;
  online: boolean;
  registered_at: string | null;
  last_heartbeat_at: string | null;
}

export interface RcaRunnerKey {
  id: string;
  prefix: string;
  created_at: string | null;
  owner: string | null;
}

export interface RcaSettingsRead {
  project_id: string;
  settings: RcaSettingsValues;
  runner: RcaRunner | null;
  runner_key: RcaRunnerKey | null;
  drain: boolean;
  can_manage: boolean;
  can_run: boolean;
  limits: Record<'max_sessions' | 'session_minutes' | 'max_items', { min: number; max: number }>;
  /** Only in the answer that creates a key: the token, shown once. */
  token?: string;
}

export interface RcaTask {
  id: string;
  kind: 'prepare' | 'item' | 'review';
  item_id: string | null;
  status: 'queued' | 'running' | 'done' | 'failed' | 'canceled';
  attempt: number;
  message: string | null;
  error: string | null;
  claimed_at: string | null;
  finished_at: string | null;
  summary: string | null;
}

export interface RcaFile {
  name: string;
  size: number;
  content_type?: string;
}

export interface RcaInvestigation {
  id: string;
  run_id: string;
  run_name: string | null;
  scope: 'run' | 'items';
  items: string[];
  interactive: boolean;
  metric_name: string;
  threshold: number;
  status: RcaStatus;
  status_message: string | null;
  items_total: number;
  items_done: number;
  items_failed: number;
  items_skipped: number;
  published_items: number;
  protected_items: number;
  created_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_by: string | null;
  created_by_user_id: string | null;
  files: RcaFile[];
  tasks?: RcaTask[];
  queue_ahead?: number | null;
  can_cancel?: boolean;
}

const base = (slug: string) => `/api/projects/${encodeURIComponent(slug)}/rca`;

export const rcaKeys = {
  settings: (slug: string) => ['rca', slug, 'settings'] as const,
  list: (slug: string, runId: string) => ['rca', slug, 'investigations', runId] as const,
  one: (slug: string, id: string) => ['rca', slug, 'investigation', id] as const,
};

/** How often an open investigation is read again. */
export const RCA_POLL_MS = 5000;

export function useRcaSettings(slug: string, enabled = true) {
  return useQuery({
    queryKey: rcaKeys.settings(slug),
    queryFn: () => api.get<RcaSettingsRead>(`${base(slug)}/settings`),
    enabled,
    // The runner's state (online, last report) changes on its own.
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
}

export type RcaSettingsChange = Partial<
  Pick<
    RcaSettingsValues,
    'enabled' | 'max_sessions' | 'session_minutes' | 'max_items' | 'threshold' | 'score_metric' | 'instructions'
  >
> & { expected_version?: number };

export function useSaveRcaSettings(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: RcaSettingsChange) => api.put<RcaSettingsRead>(`${base(slug)}/settings`, body),
    onSuccess: (read) => qc.setQueryData(rcaKeys.settings(slug), read),
  });
}

/** A new runner key; the answer holds the token once. The previous key stops working at once. */
export function useCreateRcaRunnerKey(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<RcaSettingsRead>(`${base(slug)}/runner-key`),
    onSuccess: (read) => {
      const { token: _token, ...rest } = read;
      qc.setQueryData(rcaKeys.settings(slug), rest);
    },
  });
}

export function useRevokeRcaRunnerKey(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete<RcaSettingsRead>(`${base(slug)}/runner-key`),
    onSuccess: (read) => qc.setQueryData(rcaKeys.settings(slug), read),
  });
}

/** The investigations of one run, newest first; read again every 5 s while one is open. */
export function useRunInvestigations(slug: string, runId: string, enabled = true) {
  return useQuery({
    queryKey: rcaKeys.list(slug, runId),
    queryFn: () =>
      api.get<{ investigations: RcaInvestigation[] }>(
        `${base(slug)}/investigations?run_id=${encodeURIComponent(runId)}&limit=5`,
      ),
    enabled,
    refetchInterval: (query) =>
      query.state.data?.investigations.some((i) => RCA_ACTIVE.includes(i.status)) ? RCA_POLL_MS : false,
    refetchIntervalInBackground: false,
  });
}

/** One investigation with its tasks; read again every 5 s while it is open. */
export function useInvestigation(slug: string, id: string | null) {
  return useQuery({
    queryKey: rcaKeys.one(slug, id ?? ''),
    queryFn: () => api.get<{ investigation: RcaInvestigation }>(`${base(slug)}/investigations/${id}`),
    enabled: Boolean(id),
    refetchInterval: (query) => {
      const status = query.state.data?.investigation.status;
      return status && RCA_ACTIVE.includes(status) ? RCA_POLL_MS : false;
    },
    refetchIntervalInBackground: false,
  });
}

export function useStartInvestigation(slug: string, runId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { item_ids?: string[]; metric_name?: string } = {}) =>
      api.post<{ investigation: RcaInvestigation; created: boolean }>(`${base(slug)}/investigations`, {
        run_id: runId,
        ...body,
      }),
    onSuccess: (answer) => {
      qc.setQueryData(rcaKeys.one(slug, answer.investigation.id), { investigation: answer.investigation });
      void qc.invalidateQueries({ queryKey: rcaKeys.list(slug, runId) });
    },
  });
}

export function useCancelInvestigation(slug: string, runId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post<{ investigation: RcaInvestigation }>(`${base(slug)}/investigations/${id}/cancel`),
    onSuccess: (answer) => {
      qc.setQueryData(rcaKeys.one(slug, answer.investigation.id), answer);
      void qc.invalidateQueries({ queryKey: rcaKeys.list(slug, runId) });
    },
  });
}

export function rcaFileUrl(slug: string, investigationId: string, name: string): string {
  return platformUrl(`${base(slug)}/investigations/${investigationId}/files/${encodeURIComponent(name)}`);
}
