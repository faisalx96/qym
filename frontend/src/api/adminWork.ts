/** Admin -> Work: every piece of work running or waiting on the platform, and the drain switch. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/http';
import { usePollingInterval } from '@/lib/polling';
import type { RcaRunner } from './rca';

export type WorkKind = 'experiment' | 'rca' | 'live' | 'performance' | 'factory' | 'background';

export interface WorkRow {
  kind: WorkKind;
  id: string;
  title: string;
  project: { id: string | null; slug: string | null; name: string | null };
  state: 'queued' | 'running';
  detail: string;
  started_by_user_id: string | null;
  started_by: string | null;
  since: string | null;
  seconds: number | null;
  /** The page that shows this work, relative to its project; null when there is none. */
  path: string | null;
  can_cancel: boolean;
}

export interface DrainState {
  on: boolean;
  since: string | null;
  by: string | null;
  by_name: string | null;
}

export interface AdminWork {
  drain: DrainState;
  work: WorkRow[];
  runners: (RcaRunner & { kind: 'rca'; project: WorkRow['project'] })[];
}

export const adminWorkKey = ['admin', 'work'] as const;
export const WORK_POLL_MS = 5_000;

export function useAdminWork(enabled = true) {
  const interval = usePollingInterval(WORK_POLL_MS);
  return useQuery({
    queryKey: adminWorkKey,
    queryFn: () => api.get<AdminWork>('/api/admin/work'),
    enabled,
    refetchInterval: enabled && interval ? interval : false,
  });
}

export function useSetDrain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (on: boolean) => api.put<AdminWork>('/api/admin/drain', { on }),
    onSuccess: (data) => qc.setQueryData(adminWorkKey, data),
  });
}

export function useAdminCancelRca() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (investigationId: string) =>
      api.post(`/api/admin/work/rca/${encodeURIComponent(investigationId)}/cancel`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: adminWorkKey }),
  });
}
