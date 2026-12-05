/** What the run summary cards show: counts, owner, version, and which config / version keys differ between the runs. */
import { executionCounts, itemCounts } from '@/lib/run-counts';
import type { Run, RunPayload } from '@/features/run-detail/types';
import { datasetSummary, datasetSetsDiffer } from './datasetSets';

export interface RunCounts {
  items: number;
  completed: number;
  errors: number;
  /** A repeat run counts executions (C062): every pass of every item. Null for a single-pass run. */
  executions: { total: number; succeeded: number; errors: number; passes: number } | null;
}

/**
 * The run page's Overview counts, one meaning (lib/run-counts, r26 COUNT): Completed = finished without a task error,
 * Errors = task errors only, so Completed + Errors (+ not received) = Items. Without rows, the snapshot stats, which
 * the server splits by the same rule (failed = the item's task raised).
 */
export function runCounts(p: RunPayload): RunCounts {
  const stats = p.snapshot.stats;
  const rows = p.snapshot.rows ?? [];
  const passes = Number(p.run.samples) || 1;
  const counted = rows.length ? itemCounts(rows) : null;
  const items = counted?.total ?? stats?.total ?? 0;
  const completed = counted?.completed ?? stats?.completed ?? 0;
  const errors = counted?.errors ?? stats?.failed ?? 0;
  if (passes <= 1) return { items, completed, errors, executions: null };
  // Each execution counts once, so 'Executions 375, Completed 366, Errors 9' adds up (no item counts twice).
  const e = executionCounts(rows, passes);
  return {
    items,
    completed,
    errors,
    executions: { total: e.total, succeeded: e.completed, errors: e.errors, passes },
  };
}

export function ownerLabel(run: Run): string {
  return run.owner?.display_name || run.owner?.email || run.owner?.id || '';
}

const asText = (v: unknown): string =>
  v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);

/** Config keys that never help a comparison (identity, timestamps, huge blobs). */
const SKIP_KEYS = new Set(['qym_config', 'qym_launch', 'run_name', 'started_at', 'task_started_at_ms']);

export interface DifferingKey {
  group: 'Datasets' | 'Git' | 'Config' | 'Versioning';
  key: string;
  /** One value per run, in the order given ('' = not set). */
  values: string[];
}

/** Keys whose value is not the same on every run (git branch / commit, config, versioning details). */
export function differingContext(runs: Run[]): DifferingKey[] {
  if (runs.length < 2) return [];
  const out: DifferingKey[] = [];
  const consider = (group: DifferingKey['group'], key: string, values: string[]) => {
    if (new Set(values).size > 1) out.push({ group, key, values });
  };
  // Runs over different dataset versions (a union run among them): `3 datasets` / `support-tickets v3`.
  if (datasetSetsDiffer(runs))
    out.push({ group: 'Datasets', key: 'datasets', values: runs.map(datasetSummary) });
  consider(
    'Git',
    'branch',
    runs.map((r) => asText(r.git_branch)),
  );
  consider(
    'Git',
    'commit',
    runs.map((r) => asText(r.git_commit).slice(0, 10)),
  );
  const keysOf = (pick: (r: Run) => Record<string, unknown> | undefined) => {
    const keys = new Set<string>();
    runs.forEach((r) => Object.keys(pick(r) ?? {}).forEach((k) => !SKIP_KEYS.has(k) && keys.add(k)));
    return Array.from(keys).sort();
  };
  for (const k of keysOf((r) => r.config))
    consider(
      'Config',
      k,
      runs.map((r) => asText(r.config?.[k])),
    );
  for (const k of keysOf((r) => r.versioning_details))
    consider(
      'Versioning',
      k,
      runs.map((r) => asText(r.versioning_details?.[k])),
    );
  return out;
}
