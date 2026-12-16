/**
 * Launch presets (Run an evaluation): the eval team's ready-made evaluations and the launches members start from
 * them. Server: `api/launch_presets.py`. A launch is an ordinary experiment; this API adds the exposed settings, the
 * repeated-click guard, the place in the queue in plain words and a short results summary.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/http';

export type LaunchFieldType = 'text' | 'number' | 'integer' | 'boolean' | 'choice' | 'dataset';
export type LaunchValue = string | number | boolean | null;

/** One setting a department user may change. `pointer` is its place in the experiment spec. */
export interface LaunchField {
  pointer: string;
  label: string;
  help?: string;
  type: LaunchFieldType;
  options?: (string | number)[];
  default?: LaunchValue;
}

export interface SummaryMetric {
  name: string;
  label?: string;
  pass_threshold?: number | null;
}

export interface LaunchPreset {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  environment_id: string;
  environment_name: string | null;
  dataset: string | null;
  dataset_version: string | null;
  fields: LaunchField[];
  summary_metrics: SummaryMetric[];
  updated_at: string;
  /** Managers only. */
  config_preset_id?: string;
  config_preset_name?: string | null;
  config_preset_kind?: 'official' | 'saved' | null;
  config_preset_version?: number | null;
  max_concurrency?: number | null;
  /** The value each field starts with (one preset read only). */
  defaults?: Record<string, LaunchValue>;
}

export interface LaunchPresetList {
  can_manage: boolean;
  presets: LaunchPreset[];
}

export type LaunchPhase = 'queued' | 'running' | 'on_hold' | 'done' | 'failed' | 'cancelled';

export interface LaunchMetricSummary {
  name: string;
  label: string;
  mean: number | null;
  passed: number;
  scored: number;
  pass_threshold: number;
}

export interface LaunchSummary {
  run_id: string;
  item_count: number;
  error_item_count: number;
  metrics: LaunchMetricSummary[];
}

export interface Launch {
  id: string;
  launch_preset_id: string;
  launch_preset_name: string | null;
  experiment_id: string;
  experiment_status: string;
  run_id: string | null;
  values: Record<string, LaunchValue>;
  created_at: string;
  phase: LaunchPhase;
  message: string;
  runs_ahead: number | null;
  /** The technical reason, for project managers only. */
  detail: string | null;
  summary: LaunchSummary | null;
}

export interface LaunchResult {
  existing: boolean;
  launch: Launch;
  dropped?: string[];
}

/** What a manager saves. */
export interface LaunchPresetBody {
  name: string;
  description: string;
  environment_id: string;
  config_preset_id: string;
  config_preset_version: number | null;
  dataset: string | null;
  dataset_version: string | null;
  max_concurrency: number | null;
  fields: LaunchField[];
  summary_metrics: SummaryMetric[];
  enabled: boolean;
}

const base = (projectId: string) => `/v1/projects/${encodeURIComponent(projectId)}/launch-presets`;

export const launchPresetKeys = {
  all: (projectId: string) => ['launch-presets', projectId] as const,
  list: (projectId: string) => ['launch-presets', projectId, 'list'] as const,
  one: (projectId: string, presetId: string) => ['launch-presets', projectId, 'one', presetId] as const,
  runs: (projectId: string, presetId: string | null) =>
    ['launch-presets', projectId, 'runs', presetId ?? 'all'] as const,
};

export function useLaunchPresets(projectId: string | undefined) {
  return useQuery({
    queryKey: launchPresetKeys.list(projectId ?? ''),
    enabled: Boolean(projectId),
    queryFn: () => api.get<LaunchPresetList>(base(projectId!)),
  });
}

export function useLaunchPreset(projectId: string | undefined, presetId: string | null | undefined) {
  return useQuery({
    queryKey: launchPresetKeys.one(projectId ?? '', presetId ?? ''),
    enabled: Boolean(projectId && presetId),
    queryFn: () => api.get<LaunchPreset>(`${base(projectId!)}/${encodeURIComponent(presetId!)}`),
  });
}

/** How often the launches list is read again while one of them waits or runs. */
export const LAUNCH_POLL_MS = 5000;

export function useLaunches(
  projectId: string | undefined,
  presetId: string | null,
  opts: { limit?: number; everyone?: boolean } = {},
) {
  const limit = opts.limit ?? 10;
  const everyone = Boolean(opts.everyone);
  return useQuery({
    queryKey: [...launchPresetKeys.runs(projectId ?? '', presetId), limit, everyone],
    enabled: Boolean(projectId),
    queryFn: () => {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (presetId) qs.set('preset_id', presetId);
      if (everyone) qs.set('everyone', 'true');
      return api.get<{ launches: Launch[] }>(
        `/v1/projects/${encodeURIComponent(projectId!)}/launch-runs?${qs.toString()}`,
      );
    },
    refetchInterval: (query) =>
      (query.state.data?.launches ?? []).some((l) => l.phase === 'queued' || l.phase === 'running')
        ? LAUNCH_POLL_MS
        : false,
  });
}

export function useRunLaunchPreset(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ presetId, values }: { presetId: string; values: Record<string, LaunchValue> }) =>
      api.post<LaunchResult>(`${base(projectId)}/${encodeURIComponent(presetId)}/run`, { values }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['launch-presets', projectId, 'runs'] });
    },
  });
}

export function useSaveLaunchPreset(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string | null; body: LaunchPresetBody }) =>
      id
        ? api.put<LaunchPreset>(`${base(projectId)}/${encodeURIComponent(id)}`, body)
        : api.post<LaunchPreset>(base(projectId), body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: launchPresetKeys.all(projectId) });
    },
  });
}

export function useDeleteLaunchPreset(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.delete<{ deleted: boolean }>(`${base(projectId)}/${encodeURIComponent(id)}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: launchPresetKeys.all(projectId) });
    },
  });
}
