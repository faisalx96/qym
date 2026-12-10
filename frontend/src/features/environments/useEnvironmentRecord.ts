/**
 * One environment record for the environment page: the detail query, or while it loads the same record from an
 * environments list already in the cache (the list returns full records). A click from the list then draws the real
 * page at once, with no skeleton; the detail query refreshes it behind.
 */
import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useEvalEnvironment } from '@/api/evalEnvironments';
import type { EvalEnvironment } from '@/api/evalCommon';

export function cachedEnvironment(
  lists: [unknown, EvalEnvironment[] | undefined][],
  envId: string,
): EvalEnvironment | undefined {
  for (const [, list] of lists) {
    const hit = Array.isArray(list) ? list.find((e) => e.id === envId) : undefined;
    if (hit) return hit;
  }
  return undefined;
}

export function useEnvironmentRecord(projectId: string, envId: string) {
  const qc = useQueryClient();
  const query = useEvalEnvironment(projectId, envId);
  const fromList = useMemo(
    () =>
      query.data
        ? undefined
        : cachedEnvironment(
            qc.getQueriesData<EvalEnvironment[]>({ queryKey: ['eval-environments', projectId] }),
            envId,
          ),
    [qc, query.data, projectId, envId],
  );
  return { query, env: query.data ?? fromList };
}
