/**
 * The run page's Compare menu (round 27, decision D5b "All three entries"): with the reference run, between the passes
 * of this run, and with other runs of the same task and dataset. The entries, their disabled reasons, the picker
 * limits and the compare URLs they open. The components are CompareMenu, PassPicker and RunPicker.
 */
import type { RunRow } from '@/api/dashboardTypes';
import {
  makePassRef,
  MAX_COMPARE_RUNS,
  MIN_COMPARE_RUNS,
  selectionParams,
} from '@/features/compare/lib/refs';
import type { ReferenceRun } from './runActions';

/** The compare view shows at most this many columns: passes of one run, or runs (lib/refs MAX_COMPARE_RUNS). */
export const MAX_COMPARE_PASSES = MAX_COMPARE_RUNS;
export const MIN_COMPARE_PASSES = MIN_COMPARE_RUNS;
/** Rows a run picker page asks for; "Show N more" asks for the next page. */
export const RUN_PICKER_PAGE = 25;

export type CompareEntryId = 'cmp-reference' | 'cmp-passes' | 'cmp-runs';

export interface CompareEntry {
  id: CompareEntryId;
  label: string;
  /** The second line: what the entry opens, or, on a disabled entry, why it is disabled (the only place it says so). */
  description: string;
  disabled: boolean;
}

export const REFERENCE_KIND_TEXT: Record<ReferenceRun['kind'], string> = {
  approved: 'the latest approved run',
  official: 'the latest official run',
  previous: 'the previous run',
};

export interface CompareMenuInput {
  /** Null while the runs of the task and dataset load, or when none qualifies. */
  reference: ReferenceRun | null;
  /** The runs query has not answered yet. */
  loading: boolean;
  samples: number;
  hasTask: boolean;
  /** Other runs of the same task and dataset that the viewer can read (the runs list query). */
  otherRuns: number;
  /** Other runs of the project the viewer can read; asked only when `otherRuns` is 0 (null: not known yet). */
  projectRuns: number | null;
  /** "end_to_end on Test Set": the scope in words. */
  scopeText: string;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The three entries, always all three: an entry that cannot apply is disabled and its second line says why (one
 * place; the menu item carries no hover reason as well).
 */
export function compareEntries(input: CompareMenuInput): CompareEntry[] {
  const { reference, loading, samples, hasTask, otherRuns, projectRuns, scopeText } = input;
  const ref: CompareEntry = reference
    ? {
        id: 'cmp-reference',
        label: 'With the reference run',
        description: `${reference.name} · ${REFERENCE_KIND_TEXT[reference.kind]} of this task and dataset`,
        disabled: false,
      }
    : {
        id: 'cmp-reference',
        label: 'With the reference run',
        description: loading
          ? 'Looking for the reference run'
          : hasTask
            ? 'No approved, official or earlier finished run of this task and dataset'
            : 'This run has no task, so it has no reference run',
        disabled: true,
      };
  const passes: CompareEntry =
    samples >= MIN_COMPARE_PASSES
      ? {
          id: 'cmp-passes',
          label: 'Passes of this run',
          description: `Pick ${MIN_COMPARE_PASSES} or more of the ${samples} passes`,
          disabled: false,
        }
      : {
          id: 'cmp-passes',
          label: 'Passes of this run',
          description: 'This run has one pass',
          disabled: true,
        };
  // The picker lists the same task and dataset first; it can widen to the whole project.
  const label = 'Other runs';
  const runs: CompareEntry =
    hasTask && otherRuns > 0
      ? {
          id: 'cmp-runs',
          label,
          description: `${plural(otherRuns, 'other run', 'other runs')} of ${scopeText}`,
          disabled: false,
        }
      : projectRuns
        ? {
            id: 'cmp-runs',
            label,
            description: hasTask
              ? `No other run of ${scopeText}. Pick from the ${plural(projectRuns, 'run', 'runs')} of this project`
              : `Pick from the ${plural(projectRuns, 'run', 'runs')} of this project`,
            disabled: false,
          }
        : {
            id: 'cmp-runs',
            label,
            description:
              loading || projectRuns === null ? 'Looking for other runs' : 'No other run in this project',
            disabled: true,
          };
  return [ref, passes, runs];
}

/** `/compare?runs=<id>::passN…&baseline=<ref>`: the ticked passes in pass order, the baseline first in the URL. */
export function passCompareUrl(
  compareRoute: string,
  runId: string,
  passes: number[],
  baseline: number,
): string {
  const sorted = Array.from(new Set(passes)).sort((a, b) => a - b);
  const refs = [baseline, ...sorted.filter((n) => n !== baseline)].map((n) => makePassRef(runId, n));
  const qs = selectionParams(refs, null);
  qs.set('baseline', makePassRef(runId, baseline));
  return `${compareRoute}?${qs.toString()}`;
}

/** `/compare?runs=<baseline>&runs=…&baseline=<id>`: this run and the ticked runs, the baseline first. */
export function runsCompareUrl(compareRoute: string, runIds: string[], baseline: string): string {
  const ids = Array.from(new Set(runIds));
  const refs = [baseline, ...ids.filter((id) => id !== baseline)];
  const qs = selectionParams(refs, null);
  qs.set('baseline', baseline);
  return `${compareRoute}?${qs.toString()}`;
}

/**
 * The URL of the reference entry: the reference is the baseline, and `reference=<kind>:<run id>` says why, for the
 * compare page's "Reference run." notice (shown while that run stays the baseline).
 */
export function referenceCompareUrl(compareRoute: string, ref: ReferenceRun, runId: string): string {
  const qs = selectionParams([ref.runId, runId], null);
  qs.set('baseline', ref.runId);
  qs.set('reference', `${ref.kind}:${ref.runId}`);
  return `${compareRoute}?${qs.toString()}`;
}

const LIVE = new Set(['RUNNING', 'QUEUED', 'PENDING', 'STARTING']);

/**
 * Why a run of the picker cannot be ticked, or null. A live run with no finished item has no scores yet; a failed
 * (or stopped) run that has items can be compared on them.
 */
export function runPickReason(
  row: Pick<RunRow, 'status' | 'progress_completed' | 'success_count' | 'total_items'>,
): string | null {
  const status = String(row.status || '').toUpperCase();
  const done = Math.max(Number(row.progress_completed) || 0, Number(row.success_count) || 0);
  if (LIVE.has(status) && done === 0) return 'Still running: no item has finished yet';
  if (done === 0 && !(Number(row.total_items) > 0)) return 'No item to compare';
  return null;
}

/**
 * Keep a selection inside the limit: the earlier keys win (the order the caller gives, e.g. pass order). Returns the
 * same set when it already fits.
 */
export function clampSelection<K>(keys: Iterable<K>, order: K[], limit: number): Set<K> {
  const want = new Set(keys);
  if (want.size <= limit) return want;
  return new Set(order.filter((k) => want.has(k)).slice(0, limit));
}

/** The footer status: how many are ticked, and the limit once it is reached. */
export function pickedText(count: number, of: number | null, noun: 'pass' | 'run', limit: number): string {
  const word = noun === 'pass' ? 'passes' : 'runs';
  const head =
    of != null ? `${count} of ${of} ${word} ticked` : `${count} ${count === 1 ? noun : word} ticked`;
  return count >= limit ? `${head}. The compare view shows at most ${limit} ${word}.` : head;
}

/** The commit button's label and, while it is disabled, its reason (shown on hover only). */
export function commitState(count: number, noun: 'pass' | 'run'): { label: string; reason: string | null } {
  const word = noun === 'pass' ? 'passes' : 'runs';
  return count >= 2
    ? { label: `Compare ${count} ${word}`, reason: null }
    : {
        label: `Compare ${word}`,
        reason: noun === 'pass' ? `Tick ${MIN_COMPARE_PASSES} or more passes` : 'Tick 1 or more other runs',
      };
}
