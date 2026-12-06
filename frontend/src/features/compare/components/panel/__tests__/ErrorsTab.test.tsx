/**
 * r18 note 7: the Error distribution of the compare page is the run page's errors view (`ErrorGroups`): its groups, its
 * cards, its filter. The one addition: the count of each compared run or pass, by its tag.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { useMemo, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { ToastProvider } from '@/ui';
import { CompareCtx, type CompareValue } from '../../../CompareContext';
import type { CompareController } from '../../../hooks/useCompareController';
import { useColumns } from '../../../hooks/useColumnStats';
import { makePayload, type FixtureRun } from '../../../lib/__tests__/fixtures';
import { emptyView, type CompareView } from '../../../lib/filters';
import { buildCompareModel } from '../../../lib/model';
import { metricCtx } from '../../../lib/scoring';
import { ErrorsTab, compareErrorBuckets } from '../ErrorsTab';

const MESSAGE = [
  'Traceback (most recent call last):',
  '  File "worker.py", line 12, in call',
  '    reply = client.send(request, timeout=30)',
  '  File "client.py", line 88, in send',
  '    raise TimeoutError("no reply in 30 s")',
  'TimeoutError: no reply in 30 s',
].join('\n');

const runs: FixtureRun[] = [
  { id: 'a', scores: { q1: { correct: 1, quality: 0.9 }, q2: { correct: 1, quality: 0.8 } } },
  {
    id: 'b',
    scores: { q1: { correct: 0, quality: 0.2 }, q2: { correct: 1, quality: 0.7 } },
    taskErrors: ['q1'],
  },
];

function Harness() {
  const model = useMemo(() => {
    const payload = makePayload(runs);
    for (const row of payload.runs[1]!.snapshot.rows) if (row.error) row.error = `WorkerError: ${MESSAGE}`;
    return buildCompareModel(
      payload,
      runs.map((r) => r.id),
    );
  }, []);
  const [view, setViewState] = useState<CompareView>(() => ({ ...emptyView(), metric: 'quality' }));
  const ctx = useMemo(() => metricCtx(model, 'quality', {}), [model]);
  const info = useColumns(model, view)!;
  const c = {
    view,
    thresholds: {},
    setView: (patch: Partial<CompareView>) => setViewState((v) => ({ ...v, ...patch })),
  } as unknown as CompareController;
  const value = {
    c,
    model,
    metric: 'quality',
    ctx,
    columns: info.columns,
    baseline: info.baseline,
    items: model.itemIds.map((itemId) => ({ itemId })),
    itemIds: model.itemIds,
    letter: (i: number) => 'ABCDEFGH'[i] ?? String(i + 1),
  } as unknown as CompareValue;
  return (
    <ToastProvider>
      <CompareCtx.Provider value={value}>
        <ErrorsTab />
      </CompareCtx.Provider>
    </ToastProvider>
  );
}

describe('the error distribution (r18)', () => {
  it('is the run page view: a group by kind, the card with its title, detail, count and share bar', () => {
    render(<Harness />);
    const groups = document.querySelectorAll('[data-part="error-group"]');
    expect(groups).toHaveLength(1);
    expect(groups[0]!.textContent).toMatch(/^Task errors/);
    const toggle = screen.getByTestId('error-card');
    // the run page card: the toggle is the card's button; its first line is the error class, then the message
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle.closest('[data-part="error-card"]')).not.toBeNull();
    expect(toggle.textContent).toMatch(/^WorkerError/);
    // the hover text counts the errors of each run
    expect(toggle.getAttribute('title')).toMatch(
      /^1 error: \S+ 0, \S+ 1\. Show only the items with this error\.$/,
    );
  });

  it('counts the errors of each run by its tag, a run with none muted', () => {
    render(<Harness />);
    const runsLine = screen.getByTestId('error-card').querySelector('[data-part="error-runs"]')!;
    const each = Array.from(runsLine.querySelectorAll('[data-part="error-run"]'));
    expect(each).toHaveLength(2);
    expect(each.map((r) => r.textContent!.slice(-1))).toEqual(['0', '1']);
    expect(each[0]!.hasAttribute('data-zero')).toBe(true);
    expect(each[1]!.hasAttribute('data-zero')).toBe(false);
  });

  it('filters the items on a press and clears the filter on a second press', () => {
    render(<Harness />);
    const toggle = screen.getByTestId('error-card');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(screen.getByTestId('error-card')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('error-card-active').textContent).toBe('Filtering items');
    fireEvent.click(screen.getByTestId('error-card'));
    expect(screen.getByTestId('error-card')).toHaveAttribute('aria-pressed', 'false');
  });

  it('merges the buckets of the runs: one bucket, the count of each column', () => {
    const model = buildCompareModel(
      makePayload([
        { id: 'a', scores: { q1: { quality: 0.2 } }, taskErrors: ['q1'] },
        { id: 'b', scores: { q1: { quality: 0.2 } }, taskErrors: ['q1'] },
      ]),
      ['a', 'b'],
    );
    const columns = model.runs.map((run, i) => ({ key: run.ref, runIdxs: [i] }));
    const buckets = compareErrorBuckets(
      model,
      columns as unknown as Parameters<typeof compareErrorBuckets>[1],
      [{ itemId: 'q1' }],
    );
    expect(buckets).toHaveLength(1);
    expect(buckets[0]!.counts).toEqual([1, 1]);
    expect(buckets[0]!.count).toBe(2);
    expect(buckets[0]!.itemIds.size).toBe(1);
  });
});
