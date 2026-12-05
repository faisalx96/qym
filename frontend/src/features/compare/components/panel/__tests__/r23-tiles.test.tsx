/**
 * r23 (owner: "this section is different from the run details", "tool success si snot color scaled"): the compare
 * Overview stat strip is the shared StatTiles of the run page (label, help marker, value in its band, bottom rail),
 * StatTiles lays out any count through its own props (no layout override from outside), and the Trace statistics
 * rate (Tool success) takes the platform score scale in the table and in the tiles.
 */
import { render, screen, within } from '@testing-library/react';
import { useMemo, useState, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { StatTiles, tileRows, ToastProvider } from '@/ui';
import { CompareCtx, type CompareValue } from '../../../CompareContext';
import type { CompareController } from '../../../hooks/useCompareController';
import { useColumns } from '../../../hooks/useColumnStats';
import { makePayload, type FixtureRun } from '../../../lib/__tests__/fixtures';
import { emptyView, type CompareView } from '../../../lib/filters';
import { buildCompareModel, type ComparePayload } from '../../../lib/model';
import { metricCtx } from '../../../lib/scoring';
import { computeComparisonStats } from '../../../lib/stats';
import { OverviewTab, overviewTiles } from '../OverviewTab';
import { traceBand, TraceSection } from '../TraceStats';

function Harness({
  fixture,
  refs,
  metric = 'correct',
  columns = 'run',
  patch,
  children,
}: {
  fixture: FixtureRun[];
  refs: string[];
  metric?: string;
  columns?: CompareView['columns'];
  patch?: (p: ComparePayload) => void;
  children: ReactNode;
}) {
  const model = useMemo(() => {
    const payload = makePayload(fixture);
    patch?.(payload);
    return buildCompareModel(payload, refs);
  }, [fixture, refs, patch]);
  const [view, setViewState] = useState<CompareView>(() => ({ ...emptyView(), metric, columns }));
  const ctx = useMemo(() => metricCtx(model, metric, {}), [model, metric]);
  const info = useColumns(model, view)!;
  const c = {
    view,
    thresholds: {},
    setView: (p: Partial<CompareView>) => setViewState((v) => ({ ...v, ...p })),
  } as unknown as CompareController;
  const value = {
    c,
    model,
    metric,
    ctx,
    stats: computeComparisonStats(model, ctx),
    columns: info.columns,
    baseline: info.baseline,
    order: model.runs.map((_, i) => i),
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

const two: FixtureRun[] = [
  {
    id: 'a',
    scores: {
      q1: { correct: 1, quality: 0.9 },
      q2: { correct: 1, quality: 0.8 },
      q3: { correct: 0, quality: 0.3 },
    },
  },
  {
    id: 'b',
    scores: {
      q1: { correct: 1, quality: 0.7 },
      q2: { correct: 0, quality: 0.4 },
      q3: { correct: 0, quality: 0.2 },
    },
    taskErrors: ['q3'],
  },
];

describe('Overview stat strip (r23: the run page stat tiles)', () => {
  it('renders through the shared StatTiles, one tile per stat, each with its help marker and tooltip text', () => {
    render(
      <Harness fixture={two} refs={['a', 'b']}>
        <OverviewTab />
      </Harness>,
    );
    const list = screen.getByRole('list', { name: 'Comparison statistics' });
    const tiles = within(list).getAllByRole('listitem');
    expect(tiles.map((t) => t.dataset.tile)).toEqual([
      'pass_at_k',
      'pass_hat_k',
      'max_at_k',
      'consistency',
      'reliability',
      'avg',
      'latency',
      'errors',
    ]);
    // the shared component's grid: one row of N equal tiles, set by StatTiles itself
    expect(list.dataset.count).toBe('8');
    expect(list.style.getPropertyValue('--tiles')).toBe('8');
    // every tile explains itself through the info marker
    for (const t of tiles) expect(within(t).getAllByRole('button', { name: /^Explain / })).toHaveLength(1);
    // the run page texts where the stat is the same, a plain one for Max@k
    expect(list.textContent).toContain('Percentage of items where at least one of the 2 runs achieved');
    expect(list.textContent).toContain('How often runs agree on pass/fail across 2 runs.');
    expect(list.textContent).toContain(
      'The highest score of each item across the 2 runs, averaged over the items',
    );
    // the label is the tile's centred uppercase label, the value its large value
    const pass = tiles[0]!;
    expect(pass.querySelector('[data-part="label"]')!.textContent).toContain('Pass@2');
    expect(pass.querySelector('[data-part="value"]')!.textContent).toBe('66.7%');
  });

  it('colours as the run page does: rates in their band, latency neutral, errors red above 0', () => {
    render(
      <Harness fixture={two} refs={['a', 'b']}>
        <OverviewTab />
      </Harness>,
    );
    const tile = (k: string) => document.querySelector<HTMLElement>(`[role="listitem"][data-tile="${k}"]`)!;
    // Pass@2 66.7% -> band 3, drawn as the value colour and the bottom rail (the tile's data-band)
    expect(tile('pass_at_k').dataset.band).toBe('3');
    expect(tile('pass_at_k').querySelector('[data-part="value"]')!.getAttribute('data-band')).toBe('3');
    expect(tile('latency').dataset.band).toBeUndefined();
    expect(tile('errors').querySelector('[data-part="value"]')!.hasAttribute('data-danger')).toBe(true);
    expect(tile('errors').querySelector('[data-part="value"]')!.textContent).toBe('1');
  });

  const stats = (over: Partial<Parameters<typeof overviewTiles>[0]['stats']> = {}) =>
    ({
      totalCompared: 4,
      passAtK: 3,
      passHatK: 1,
      itemsWithBest: 4,
      maxAtK: 3.2,
      itemsWithMultipleRuns: 4,
      consistencySum: 2,
      itemsWithAtLeastOnePass: 3,
      reliabilitySum: 2.4,
      overallAvgScore: 0.2,
      overallAvgLatency: 1200,
      failedCount: 0,
      allScoresMin: 0,
      allScoresMax: 1,
      allScoresTotal: 3,
      ...over,
    }) as Parameters<typeof overviewTiles>[0]['stats'];
  const input = {
    type: 'score',
    n: 3,
    noun: 'runs',
    metric: 'quality',
    isBoolean: false,
    threshold: 0.7,
  } as const;

  it('keeps the numbers; a zero error count is neutral; no direction colours nothing', () => {
    const tiles = overviewTiles({ ...input, stats: stats(), direction: 'maximize' });
    expect(tiles.map((t) => t.value)).toEqual([
      '75.0%',
      '25.0%',
      '80.0%',
      '50.0%',
      '80.0%',
      '20.0%',
      '1.2s',
      '0',
    ]);
    expect(tiles.find((t) => t.key === 'errors')!.danger).toBe(false);
    const none = overviewTiles({ ...input, stats: stats(), direction: null });
    expect(none.slice(0, 3).map((t) => t.value)).toEqual(['—', '—', '—']);
    expect(none.every((t) => t.band === undefined)).toBe(true);
    expect(none.every((t) => !!t.help && !!t.meaning)).toBe(true);
  });

  it('bands Min@k and Avg score by the metric direction (lower is better), the rates higher-is-better', () => {
    const tiles = overviewTiles({ ...input, stats: stats(), direction: 'minimize' });
    const band = (k: string) => tiles.find((t) => t.key === k)!.band;
    expect(tiles.find((t) => t.key === 'max_at_k')!.label).toBe('Min@3');
    expect(band('avg')).toBe(4); // 20% on a lower-is-better metric: 1 - 0.2 = 0.8
    expect(band('max_at_k')).toBe(1); // 80% on a lower-is-better metric
    expect(band('pass_at_k')).toBe(4); // 75% pass rate, higher is better
  });

  it('has six tiles for a numeric metric, each with help', () => {
    const tiles = overviewTiles({ ...input, type: 'numeric', stats: stats(), direction: 'maximize' });
    expect(tiles.map((t) => t.label)).toEqual(['Min', 'Avg', 'Max', 'Total', 'Avg latency', 'Errors']);
    expect(tiles.every((t) => !!t.help)).toBe(true);
  });
});

describe('StatTiles layout props (r23: no layout override from outside)', () => {
  it('balances the narrow rows by count: at most four per row, the last row shared equally', () => {
    expect(tileRows(7)).toMatchObject({ perRow: 4, last: 3, cols: 12, span: 3, lastSpan: 4 });
    expect(tileRows(8)).toMatchObject({ perRow: 4, last: 4, cols: 4, span: 1, lastSpan: 1 });
    expect(tileRows(11)).toMatchObject({ perRow: 4, rows: 3, last: 3, cols: 12, span: 3, lastSpan: 4 });
    expect(tileRows(3)).toMatchObject({ perRow: 3, rows: 1, cols: 3 });
    expect(tileRows(6)).toMatchObject({ perRow: 3, last: 3, cols: 3 });
  });

  it('marks the last row and takes oneRowFrom', () => {
    const items = Array.from({ length: 7 }, (_, i) => ({
      key: `k${i}`,
      label: `L${i}`,
      value: i,
      meaning: 'm',
    }));
    const { rerender } = render(<StatTiles aria-label="T" items={items} />);
    const list = screen.getByRole('list', { name: 'T' });
    expect(list.dataset.oneRow).toBe('900');
    expect(list.style.getPropertyValue('--tiles-cols')).toBe('12');
    const rows = within(list)
      .getAllByRole('listitem')
      .map((t) => t.dataset.row ?? '');
    expect(rows).toEqual(['', '', '', '', 'last', 'last', 'last']);
    rerender(<StatTiles aria-label="T" items={items} oneRowFrom={1600} />);
    expect(screen.getByRole('list', { name: 'T' }).dataset.oneRow).toBe('1600');
  });
});

describe('Trace statistics colour scale (r23: "tool success is not color scaled")', () => {
  it('bands a rate only: 100% and 87.5% green, a low rate red; counts and latencies stay neutral', () => {
    expect(traceBand(1, 'percent')).toBe(5);
    expect(traceBand(0.875, 'percent')).toBe(4);
    expect(traceBand(0.3, 'percent')).toBe(1);
    expect(traceBand(null, 'percent')).toBeUndefined();
    expect(traceBand(2, 'count')).toBeUndefined();
    expect(traceBand(900, 'latency')).toBeUndefined();
    expect(traceBand(550, 'tokens')).toBeUndefined();
  });

  const scores = { q1: { correct: 1, quality: 0.9 }, q2: { correct: 0, quality: 0.5 } };
  const tools = (rate: number) => ({
    has_spans: true,
    avg_tool_calls: 1,
    avg_tool_ms: 160,
    tool_success_rate: rate,
  });
  const traced = (byId: Record<string, ReturnType<typeof tools>>) => (p: ComparePayload) => {
    for (const r of p.runs) r.run.trace_stats = (byId[r.run.run_id] ?? null) as never;
  };

  it('colours Tool success in the table (several runs) with the score scale and keeps the star', () => {
    const fixture: FixtureRun[] = [
      { id: 'a', scores },
      { id: 'b', scores },
      { id: 'c', scores },
    ];
    render(
      <Harness
        fixture={fixture}
        refs={['a', 'b', 'c']}
        patch={traced({ a: tools(1), b: tools(0.875), c: tools(0.3) })}
      >
        <TraceSection />
      </Harness>,
    );
    const grid = screen.getByRole('grid', { name: 'Trace statistics' });
    const cell = (run: string, text: string) =>
      within(grid.querySelector<HTMLElement>(`[data-testid="trace-row"][data-run="${run}"]`)!)
        .getByText(text)
        .closest<HTMLElement>('[data-part="trace-value"]')!;
    expect(cell('a', '100.0%').dataset.band).toBe('5');
    expect(cell('b', '87.5%').dataset.band).toBe('4');
    expect(cell('c', '30.0%').dataset.band).toBe('1');
    // the value is the platform ScoreValue in its band
    expect(cell('c', '30.0%').querySelector('[data-band="1"]')).not.toBeNull();
    // the one best rate keeps its star
    expect(cell('a', '100.0%').hasAttribute('data-best')).toBe(true);
    // a count and a latency stay neutral
    expect(cell('a', '1.0').dataset.band).toBeUndefined();
    expect(cell('a', '160ms').dataset.band).toBeUndefined();
  });

  it('colours Tool success in the tiles (passes of one run) and lays them out through oneRowFrom', () => {
    const fixture: FixtureRun[] = [
      { id: 'rep', samples: 3, scores: { q1: { correct: [1, 0, 1] }, q2: { correct: [0, 1, 1] } } },
    ];
    render(
      <Harness
        fixture={fixture}
        refs={['rep::pass1', 'rep::pass2']}
        columns="each"
        patch={traced({ rep: tools(0.875) })}
      >
        <TraceSection />
      </Harness>,
    );
    const list = screen.getByRole('list', { name: 'Trace statistics' });
    expect(list.dataset.oneRow).toBe('1600');
    expect(list.querySelector<HTMLElement>('[data-tile="tool-success"]')!.dataset.band).toBe('4');
    expect(list.querySelector<HTMLElement>('[data-tile="tool-calls"]')!.dataset.band).toBeUndefined();
  });
});
