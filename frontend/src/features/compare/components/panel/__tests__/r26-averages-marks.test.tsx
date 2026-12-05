/**
 * r26 Per-run averages. D2-A: a change carries its noise mark (▲ / ▼ beyond the 95% band in the verdict colour, a grey
 * ≈ within it) and the band (±N) after it, with an accessible name and a title. D6-A: a cohort opens with its side
 * rows (side A, then side B with its change against side A); the runs are child rows, each against the side A average.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { ToastProvider } from '@/ui';
import { CompareCtx, type CompareValue } from '../../../CompareContext';
import type { CompareController } from '../../../hooks/useCompareController';
import { useColumns } from '../../../hooks/useColumnStats';
import { makePayload, type FixtureRun } from '../../../lib/__tests__/fixtures';
import type { BaselineStats } from '../../../lib/baseline';
import type { CohortGroups } from '../../../lib/cohort';
import { emptyView, type CompareView } from '../../../lib/filters';
import { buildCompareModel } from '../../../lib/model';
import { metricCtx } from '../../../lib/scoring';
import { computeComparisonStats } from '../../../lib/stats';
import { averagesDescription, AveragesMatrix, Change, latencyBand } from '../AveragesMatrix';
import { latencyChange } from '../../../lib/baseline';

const items = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'];
const run = (id: string, base: number, step: number): FixtureRun => ({
  id,
  scores: Object.fromEntries(
    items.map((q, i) => [
      q,
      { correct: (i + id.length) % 2, quality: Math.min(1, base + ((i * step) % 0.3)) },
    ]),
  ),
});
const fixture: FixtureRun[] = [
  run('a1', 0.3, 0.07),
  run('a2', 0.35, 0.11),
  run('b1', 0.7, 0.05),
  run('b2', 0.65, 0.13),
];

let lastView: CompareView | null = null;

function Harness({ cohorts, children }: { cohorts: CohortGroups | null; children: ReactNode }) {
  const model = useMemo(
    () =>
      buildCompareModel(
        makePayload(fixture),
        fixture.map((r) => r.id),
      ),
    [],
  );
  const [view, setViewState] = useState<CompareView>(() => ({ ...emptyView(), metric: 'quality' }));
  useEffect(() => {
    lastView = view;
  });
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
    stats: computeComparisonStats(model, ctx),
    columns: info.columns,
    baseline: info.baseline,
    cohorts,
    sectionIds: { averages: [...model.itemIds], overview: [...model.itemIds] },
    items: model.itemIds.map((itemId) => ({ itemId })),
    itemIds: model.itemIds,
    letter: (i: number) => 'ABCDEFGH'[i] ?? String(i + 1),
  } as unknown as CompareValue;
  return (
    <MemoryRouter>
      <ToastProvider>
        <CompareCtx.Provider value={value}>{children}</CompareCtx.Provider>
      </ToastProvider>
    </MemoryRouter>
  );
}

const stats = (mean: number, halfWidth: number | null, verdict: BaselineStats['verdict']): BaselineStats => ({
  paired: 12,
  counts: { improved: 0, regressed: 0, same: 0 },
  mean,
  halfWidth,
  pValue: halfWidth === null ? null : 0.2,
  verdict,
});

describe('the noise mark of a change (r26, D2-A)', () => {
  it('leads with ▲ beyond the band, then the band muted, and names it "beyond noise"', () => {
    render(<Change stats={stats(0.25, 0.1, 'improved')} type="percentage" metric="quality" />);
    const delta = document.querySelector<HTMLElement>('[data-part="averages-delta"]')!;
    expect(delta.dataset.mark).toBe('beyond');
    expect(delta.textContent).toMatch(/^▲\+25\.0 pts±10\.0 vs baseline, improved, beyond noise$/);
    expect(delta.title).toMatch(
      /vs baseline over 12 paired items, beyond noise \(95% band ±10\.0, p=0\.200\)/,
    );
  });

  it('shows ▼ for a regression beyond the band', () => {
    render(<Change stats={stats(-0.25, 0.1, 'regressed')} type="percentage" metric="quality" />);
    expect(document.querySelector('[data-part="averages-delta"]')!.textContent).toMatch(/^▼−?-?25\.0 pts/);
  });

  it('shows a grey ≈ within the band, and says "within noise (±N)"', () => {
    render(<Change stats={stats(0.05, 0.2, 'within_noise')} type="percentage" metric="quality" />);
    const delta = document.querySelector<HTMLElement>('[data-part="averages-delta"]')!;
    expect(delta.dataset.mark).toBe('within');
    expect(delta.textContent).toMatch(/^≈\+5\.0 pts±20\.0 vs baseline, within noise \(±20\.0\)$/);
  });

  it('prints "too few items" in place of a band at least the full scale, with a grey ≈ (r26: ±152.3 pts)', () => {
    render(<Change stats={stats(-0.25, 1.523, 'within_noise')} type="percentage" metric="quality" />);
    const delta = document.querySelector<HTMLElement>('[data-part="averages-delta"]')!;
    expect(delta.dataset.mark).toBe('few');
    expect(delta.dataset.verdict).toBe('within_noise');
    expect(delta.textContent).not.toMatch(/±/);
    expect(delta.textContent).toMatch(
      /^≈−25\.0 ptstoo few items vs baseline, 12 items are too few for a noise band\.$/,
    );
    expect(delta.querySelector<HTMLElement>('[data-part="averages-few"]')!.title).toBe(
      '12 items are too few for a noise band.',
    );
  });

  it('keeps a numeric band (no known range) and a band under the scale as numbers', () => {
    render(<Change stats={stats(0.5, 3, 'within_noise')} type="numeric" metric="tokens" />);
    expect(document.querySelector('[data-part="averages-delta"]')!.textContent).toMatch(
      /^≈\+0\.500±3 vs baseline/,
    );
  });

  it('shows the plain change with no mark when there are too few items for a band', () => {
    render(<Change stats={stats(0.05, null, null)} type="percentage" metric="quality" />);
    const delta = document.querySelector<HTMLElement>('[data-part="averages-delta"]')!;
    expect(delta.dataset.mark).toBeUndefined();
    expect(delta.textContent).toMatch(/^\+5\.0 pts vs baseline, too few items for a noise band$/);
  });

  it('describes the marks in the section text', () => {
    expect(averagesDescription('run', false)).toMatch(/^Each run against the baseline: ▲ or ▼ beyond/);
    expect(averagesDescription('run', true)).toMatch(
      /^Side B against side A, and each run against the side A average/,
    );
  });
});

describe('the cohort side rows (r26, D6-A)', () => {
  const cohorts: CohortGroups = {
    left: ['a1', 'a2'],
    right: ['b1', 'b2'],
    leftLabel: 'model-a',
    rightLabel: 'model-b',
    explicit: true,
    k: 2,
  };

  it('opens with side A then side B, each with its runs as child rows', () => {
    render(
      <Harness cohorts={cohorts}>
        <AveragesMatrix />
      </Harness>,
    );
    const grid = screen.getByRole('treegrid', { name: 'Per-run averages' });
    const rows = [...grid.querySelectorAll<HTMLElement>('tr[data-testid^="average-"]')];
    expect(rows.map((r) => r.dataset.column)).toEqual(['side:A', 'a1', 'a2', 'side:B', 'b1', 'b2']);
    const sideA = rows[0]!;
    expect(sideA.dataset.testid).toBe('average-side-row');
    expect(within(sideA).getByText('model-a')).toBeTruthy();
    expect(within(sideA).getByText('2 runs')).toBeTruthy();
    // side A is the reference: no change, and no Baseline tag anywhere in a cohort
    expect(sideA.querySelector('[data-part="averages-delta"]')).toBeNull();
    expect(within(grid).queryByText('Baseline')).toBeNull();
    // side B carries its change against side A, with the noise mark
    const sideB = rows[3]!.querySelector<HTMLElement>('[data-row="m:quality"] [data-part="averages-delta"]')!;
    expect(sideB.textContent).toMatch(/^▲\+/);
    expect(sideB.textContent).toMatch(/vs side A, improved, beyond noise$/);
    // a run compares with the side A average; r27 (S8): side B and each run carry count buttons, side A has none
    const run = rows[4]!.querySelector<HTMLElement>('[data-row="m:quality"] [data-part="averages-delta"]')!;
    expect(run.textContent).toMatch(/vs the side A average/);
    expect(sideA.querySelector('[data-part="averages-counts"]')).toBeNull();
    expect(rows[3]!.querySelector('[data-part="averages-counts"]')).not.toBeNull();
    expect(rows[4]!.querySelector('[data-part="averages-counts"]')).not.toBeNull();
    // a run steps in under its side; the head says what a change compares with
    expect(rows[1]!.querySelector('[data-part="averages-run"]')!.hasAttribute('data-child')).toBe(true);
    expect(grid.querySelector<HTMLElement>('[data-col="metric:quality"] [title]')!.title).toMatch(
      /Side B: the change against side A; a run: the change against the side A average/,
    );
    // the card switches off the DataTable's open-group rail for this table only
    expect(grid.closest('[data-part="averages-table"]')!.hasAttribute('data-cohort')).toBe(true);
  });

  it('keeps the flat table with the baseline first when the compare is no cohort', () => {
    render(
      <Harness cohorts={null}>
        <AveragesMatrix />
      </Harness>,
    );
    const grid = screen.getByRole('grid', { name: 'Per-run averages' });
    expect(grid.querySelector('[data-testid="average-side-row"]')).toBeNull();
    const rows = [...grid.querySelectorAll<HTMLElement>('tr[data-testid="average-row"]')];
    expect(rows).toHaveLength(4);
    expect(grid.closest('[data-part="averages-table"]')!.hasAttribute('data-cohort')).toBe(false);
    expect(rows[0]!.hasAttribute('data-baseline')).toBe(true);
    expect(grid.querySelector('[data-part="averages-counts"]')).not.toBeNull();
  });
});

describe('r27: one rule for "too few items", latency marks, cohort counts', () => {
  const withSpan = (mean: number, halfWidth: number, span: number | null): BaselineStats => ({
    ...stats(mean, halfWidth, 'within_noise'),
    span,
  });

  it('gives a numeric measure the same rule over its item spread (S6): a band of half the spread or more is too few', () => {
    render(<Change stats={withSpan(0.1, 0.5, 1)} type="numeric" metric="faithfulness" />);
    const few = document.querySelector<HTMLElement>('[data-part="averages-delta"]')!;
    expect(few.dataset.mark).toBe('few');
    expect(few.textContent).toMatch(/too few items/);
  });

  it('keeps the numeric band when it is under half the spread, or when the spread is unknown', () => {
    const { unmount } = render(<Change stats={withSpan(0.1, 0.4, 1)} type="numeric" metric="faithfulness" />);
    expect(document.querySelector<HTMLElement>('[data-part="averages-delta"]')!.dataset.mark).toBe('within');
    unmount();
    render(<Change stats={withSpan(0.1, 40, null)} type="numeric" metric="tokens" />);
    expect(document.querySelector<HTMLElement>('[data-part="averages-delta"]')!.dataset.mark).toBe('within');
  });

  it('marks a latency change as a metric change (S7): ▲ slower in red beyond the band, lower is better', () => {
    const base = 1000;
    const format = {
      text: (mean: number) => latencyChange(mean / base).text,
      band: (hw: number) => latencyBand(hw, base),
    };
    const { unmount } = render(
      <Change stats={stats(120, 40, 'regressed')} type="numeric" metric="Avg latency" format={format} />,
    );
    const slow = document.querySelector<HTMLElement>('[data-part="averages-delta"]')!;
    expect(slow.dataset.mark).toBe('beyond');
    expect(slow.dataset.verdict).toBe('regressed');
    expect(slow.textContent).toMatch(/^▲12% slower±4\.0% vs baseline, regressed, beyond noise$/);
    expect(slow.title).toMatch(
      /^Avg latency: 12% slower vs baseline over 12 paired items, beyond noise \(95% band ±4\.0%/,
    );
    unmount();
    render(
      <Change stats={stats(-50, 200, 'within_noise')} type="numeric" metric="Avg latency" format={format} />,
    );
    const within = document.querySelector<HTMLElement>('[data-part="averages-delta"]')!;
    expect(within.dataset.mark).toBe('within');
    expect(within.textContent).toMatch(/^≈5% faster±20% vs baseline, within noise \(±20%\)$/);
  });

  it('gives the cohort rows count buttons that filter against side A (S8)', () => {
    const cohorts: CohortGroups = {
      left: ['a1', 'a2'],
      right: ['b1', 'b2'],
      leftLabel: 'model-a',
      rightLabel: 'model-b',
      explicit: true,
      k: 2,
    };
    render(
      <Harness cohorts={cohorts}>
        <AveragesMatrix />
      </Harness>,
    );
    const sideB = screen.getAllByTestId('average-side-row')[1]!;
    const up = sideB.querySelector<HTMLButtonElement>(
      '[data-row="m:quality"] [data-part="averages-counts"] button[data-kind="up"]',
    )!;
    fireEvent.click(up);
    expect(up.getAttribute('aria-pressed')).toBe('true');
    expect(up.getAttribute('aria-label')).toMatch(/vs side A on quality; filter items$/);
    expect(lastView!.filters.baseline).toEqual({
      metric: 'quality',
      columnKey: 'side:B',
      baselineKey: 'side:A',
      kind: 'improved',
    });
  });
});
