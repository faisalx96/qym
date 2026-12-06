/** Round 27 (D5b): the run page's Compare menu: entries, disabled reasons, picker limits and the URLs built. */
import { describe, expect, it } from 'vitest';
import { parseReferenceParam } from '@/features/compare/components/Notices';
import { readSelection } from '@/features/compare/lib/refs';
import {
  clampSelection,
  commitState,
  compareEntries,
  MAX_COMPARE_PASSES,
  passCompareUrl,
  pickedText,
  referenceCompareUrl,
  runPickReason,
  runsCompareUrl,
  type CompareMenuInput,
} from '../compareMenu';

const base: CompareMenuInput = {
  reference: { runId: 'ref1', name: 'seed-json-a1', kind: 'previous' },
  loading: false,
  samples: 12,
  hasTask: true,
  otherRuns: 5,
  projectRuns: null,
  scopeText: 'seed_sql_json on seed-sql-json-set',
};

describe('compareEntries', () => {
  it('always lists the three entries, in order, each with a second line', () => {
    const entries = compareEntries(base);
    expect(entries.map((e) => e.label)).toEqual([
      'With the reference run',
      'Passes of this run',
      'Other runs',
    ]);
    expect(entries.every((e) => !e.disabled)).toBe(true);
    expect(entries[0]!.description).toBe('seed-json-a1 · the previous run of this task and dataset');
    expect(entries[1]!.description).toBe('Pick 2 or more of the 12 passes');
    expect(entries[2]!.description).toBe('5 other runs of seed_sql_json on seed-sql-json-set');
  });

  it('labels carry no ellipsis', () => {
    expect(compareEntries(base).some((e) => e.label.includes('…'))).toBe(false);
  });

  it('keeps an entry that cannot apply, disabled, with the reason as its second line', () => {
    const entries = compareEntries({ ...base, reference: null, samples: 1, otherRuns: 0, projectRuns: 0 });
    expect(entries.map((e) => e.disabled)).toEqual([true, true, true]);
    expect(entries.map((e) => e.description)).toEqual([
      'No approved, official or earlier finished run of this task and dataset',
      'This run has one pass',
      'No other run in this project',
    ]);
  });

  it('says it is looking while the runs query loads', () => {
    const [ref, , runs] = compareEntries({ ...base, reference: null, loading: true, otherRuns: 0 });
    expect(ref).toMatchObject({ disabled: true, description: 'Looking for the reference run' });
    expect(runs).toMatchObject({ disabled: true, description: 'Looking for other runs' });
  });

  it('widens Other runs to the project when the task and dataset have no other run', () => {
    const runs = compareEntries({ ...base, otherRuns: 0, projectRuns: 7 })[2]!;
    expect(runs.disabled).toBe(false);
    expect(runs.description).toBe(
      'No other run of seed_sql_json on seed-sql-json-set. Pick from the 7 runs of this project',
    );
  });

  it('a run with no task has no reference run, and picks from the project', () => {
    const [ref, , runs] = compareEntries({
      ...base,
      reference: null,
      hasTask: false,
      otherRuns: 0,
      projectRuns: 3,
    });
    expect(ref!.description).toBe('This run has no task, so it has no reference run');
    expect(runs!.description).toBe('Pick from the 3 runs of this project');
  });
});

describe('compare URLs', () => {
  it('reference: the reference first and the baseline, with the reason for the compare notice', () => {
    const url = referenceCompareUrl(
      '/projects/p/compare',
      { runId: 'ref1', name: 'a1', kind: 'approved' },
      'me',
    );
    const qs = new URLSearchParams(url.split('?')[1]);
    expect(qs.getAll('runs')).toEqual(['ref1', 'me']);
    expect(qs.get('baseline')).toBe('ref1');
    expect(parseReferenceParam(qs.get('reference'))).toEqual({ kind: 'approved', runId: 'ref1' });
  });

  it('passes: pass refs in pass order, the baseline first', () => {
    const url = passCompareUrl('/projects/p/compare', 'run1', [7, 2, 4, 2], 4);
    expect(url).toBe(
      '/projects/p/compare?runs=run1%3A%3Apass4&runs=run1%3A%3Apass2&runs=run1%3A%3Apass7&baseline=run1%3A%3Apass4',
    );
    expect(readSelection(new URLSearchParams(url.split('?')[1]), null).refs).toEqual([
      'run1::pass4',
      'run1::pass2',
      'run1::pass7',
    ]);
  });

  it('runs: the baseline first, no run twice', () => {
    expect(runsCompareUrl('/c', ['me', 'b', 'c', 'b'], 'me')).toBe('/c?runs=me&runs=b&runs=c&baseline=me');
    expect(runsCompareUrl('/c', ['me', 'b', 'c'], 'c')).toBe('/c?runs=c&runs=me&runs=b&baseline=c');
  });

  it('ignores an unknown reference value', () => {
    expect(parseReferenceParam('best:abc')).toBeNull();
    expect(parseReferenceParam(null)).toBeNull();
  });
});

describe('run picker rules', () => {
  const row = (status: string, done: number, total: number) =>
    ({ status, progress_completed: done, success_count: done, total_items: total }) as Parameters<
      typeof runPickReason
    >[0];

  it('a running run with no finished item cannot be ticked, and says why', () => {
    expect(runPickReason(row('RUNNING', 0, 40))).toBe('Still running: no item has finished yet');
    expect(runPickReason(row('RUNNING', 3, 40))).toBeNull();
  });

  it('a failed run that has items can be ticked', () => {
    expect(runPickReason(row('FAILED', 0, 40))).toBeNull();
    expect(runPickReason(row('FAILED', 12, 40))).toBeNull();
    expect(runPickReason(row('FAILED', 0, 0))).toBe('No item to compare');
  });
});

describe('picker limits', () => {
  it('the compare view takes 20 columns at most', () => {
    expect(MAX_COMPARE_PASSES).toBe(20);
  });

  it('Select all on 50 passes keeps the first 20 in pass order', () => {
    const order = Array.from({ length: 50 }, (_, i) => i + 1);
    const kept = clampSelection(order, order, MAX_COMPARE_PASSES);
    expect([...kept]).toEqual(order.slice(0, 20));
    expect(clampSelection([3, 1], order, MAX_COMPARE_PASSES)).toEqual(new Set([3, 1]));
  });

  it('the commit needs 2 or more, and the count names the limit once reached', () => {
    expect(commitState(1, 'pass')).toEqual({ label: 'Compare passes', reason: 'Tick 2 or more passes' });
    expect(commitState(1, 'run')).toEqual({ label: 'Compare runs', reason: 'Tick 1 or more other runs' });
    expect(commitState(3, 'pass')).toEqual({ label: 'Compare 3 passes', reason: null });
    expect(pickedText(3, 50, 'pass', 20)).toBe('3 of 50 passes ticked');
    expect(pickedText(20, 50, 'pass', 20)).toBe(
      '20 of 50 passes ticked. The compare view shows at most 20 passes.',
    );
    expect(pickedText(1, null, 'run', 20)).toBe('1 run ticked');
  });
});
