/**
 * r18 notes 2 to 5: the compare report sections use the run page's recipes. Per-run averages, Trace statistics and
 * the category tables are the platform DataTable in a card at its content width (a label column, equal run columns);
 * "correct per item" is the run page's Pass distribution (one column per bucket, one count, click to filter); the
 * categories have the run page's key toggles and no per-value cards.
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
import { emptyView, type CompareView } from '../../../lib/filters';
import { buildCompareModel, type ComparePayload } from '../../../lib/model';
import type { TraceRow } from '../../../lib/panelData';
import { metricCtx } from '../../../lib/scoring';
import { computeComparisonStats } from '../../../lib/stats';
import { AveragesMatrix, median } from '../AveragesMatrix';
import type { BaselineStats } from '../../../lib/baseline';
import type { CategoryGroup } from '../../../lib/breakdown';
import {
  CategoriesSection,
  categoryChange,
  categoryGroupSpan,
  categoryMinWidth,
  CategoryTable,
  categoryTemplate,
  sharedItemCounts,
} from '../CategoriesTab';
import { starOf, traceColumns, TraceSection } from '../TraceStats';
import { OverviewTab } from '../OverviewTab';
import { passCountBars } from '@/features/run-detail/components/charts/PassCountCard';
import { LABEL_WIDTH, reportTableWidth, RUN_WIDTH } from '../ReportTable';

const meta = (level: string, area: string) => ({ level, area });
const runs: FixtureRun[] = [
  {
    id: 'a',
    scores: {
      q1: { correct: 1, quality: 0.9 },
      q2: { correct: 1, quality: 0.8 },
      q3: { correct: 0, quality: 0.3 },
    },
    metaByItem: { q1: meta('easy', 'north'), q2: meta('hard', 'north'), q3: meta('hard', 'south') },
  },
  {
    id: 'b',
    scores: {
      q1: { correct: 1, quality: 0.7 },
      q2: { correct: 0, quality: 0.4 },
      q3: { correct: 0, quality: 0.2 },
    },
    metaByItem: { q1: meta('easy', 'north'), q2: meta('hard', 'north'), q3: meta('hard', 'south') },
  },
];

/** The view the harness last rendered, read by the filter tests. */
const seen: { view: CompareView | null } = { view: null };

function Harness({
  metric = 'correct',
  follow = false,
  children,
}: {
  metric?: string;
  /** The items follow the category filter, as on the page (else every item, whatever the filter). */
  follow?: boolean;
  children: ReactNode;
}) {
  const model = useMemo(
    () =>
      buildCompareModel(
        makePayload(runs),
        runs.map((r) => r.id),
      ),
    [],
  );
  const [view, setViewState] = useState<CompareView>(() => ({ ...emptyView(), metric }));
  useEffect(() => {
    seen.view = view;
  }, [view]);
  // follow: as on the page, a view change (the URL is read again) gives a new metric context
  const ctxKey = follow ? view : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ctx = useMemo(() => metricCtx(model, metric, {}), [model, metric, ctxKey]);
  const info = useColumns(model, view)!;
  const c = {
    view,
    thresholds: {},
    setView: (patch: Partial<CompareView>) => setViewState((v) => ({ ...v, ...patch })),
  } as unknown as CompareController;
  const value = {
    c,
    model,
    metric,
    ctx,
    stats: computeComparisonStats(model, ctx),
    columns: info.columns,
    baseline: info.baseline,
    items: model.itemIds
      .filter(
        (id) =>
          !follow ||
          Object.entries(view.filters.categories).every(([k, vals]) =>
            vals.includes(String((runs[0]!.metaByItem?.[id] as Record<string, string>)[k])),
          ),
      )
      .map((itemId) => ({ itemId })),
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

describe('the report table card (r18 notes 2, 3 and 5)', () => {
  it('takes the width of its columns: a label column and equal run columns', () => {
    expect(reportTableWidth(2)).toBe(LABEL_WIDTH + 2 * RUN_WIDTH + 2);
    expect(reportTableWidth(4, 80)).toBe(LABEL_WIDTH + 80 + 4 * RUN_WIDTH + 2);
  });
});

/** A harness for the averages: any fixture runs and refs (a `rep::passN` ref compares passes of one repeat run). */
function AvgHarness({
  fixture,
  refs,
  columns = 'run',
  patch,
  children,
}: {
  fixture: FixtureRun[];
  refs: string[];
  columns?: CompareView['columns'];
  /** Changes the payload before the model is built (for example, trace stats). */
  patch?: (p: ComparePayload) => void;
  children: ReactNode;
}) {
  const model = useMemo(() => {
    const payload = makePayload(fixture);
    patch?.(payload);
    return buildCompareModel(payload, refs);
  }, [fixture, refs, patch]);
  const [view, setViewState] = useState<CompareView>(() => ({ ...emptyView(), metric: 'correct', columns }));
  useEffect(() => {
    seen.view = view;
  }, [view]);
  const ctx = useMemo(() => metricCtx(model, 'correct', {}), [model]);
  const info = useColumns(model, view)!;
  const c = {
    view,
    thresholds: {},
    setView: (patch: Partial<CompareView>) => setViewState((v) => ({ ...v, ...patch })),
  } as unknown as CompareController;
  const value = {
    c,
    model,
    metric: 'correct',
    ctx,
    stats: computeComparisonStats(model, ctx),
    columns: info.columns,
    baseline: info.baseline,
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

describe('Per-run averages (r19: the run page By pass table, one row per run)', () => {
  const table = () => screen.getByRole('grid', { name: 'Per-run averages' });
  const rowOf = (key: string) =>
    document.querySelector<HTMLElement>(`[data-testid="average-row"][data-column="${key}"]`)!;

  it('has one row per run and one centred column per measure, the run column first', () => {
    render(
      <Harness>
        <AveragesMatrix />
      </Harness>,
    );
    const grid = table();
    const heads = within(grid)
      .getAllByRole('columnheader')
      .map((h) => h.textContent ?? '');
    expect(heads[0]).toMatch(/^Run/);
    for (const name of ['correct', 'quality', 'Avg latency', 'Median latency', 'Errors', 'Items'])
      expect(heads.some((h) => h.includes(name))).toBe(true);
    // the page metric comes first
    expect(heads.findIndex((h) => h.includes('correct'))).toBeLessThan(
      heads.findIndex((h) => h.includes('quality')),
    );
    expect(grid.querySelectorAll('[data-testid="average-row"]')).toHaveLength(2);
    // no trace stats in the fixture, so no Trace statistics band
    expect(within(grid).queryByText('Trace statistics')).toBeNull();
  });

  it('marks the baseline row with the tag and no change; the other row has its change on the value line', () => {
    render(
      <Harness>
        <AveragesMatrix />
      </Harness>,
    );
    const base = rowOf('a');
    expect(base.hasAttribute('data-baseline')).toBe(true);
    expect(within(base).getByText('Baseline')).toBeTruthy();
    expect(base.querySelector('[data-part="averages-delta"]')).toBeNull();
    expect(base.querySelector('[data-part="averages-counts"]')).toBeNull();
    const other = rowOf('b');
    expect(other.hasAttribute('data-baseline')).toBe(false);
    const quality = other.querySelector('[data-row="m:quality"]')!;
    expect(quality.querySelector('[data-part="averages-value"]')).not.toBeNull();
    const delta = quality.querySelector<HTMLElement>('[data-part="averages-delta"]')!;
    expect(delta.textContent).toMatch(/pts/);
    expect(delta.textContent).toMatch(/vs baseline/);
    expect(delta.dataset.verdict).toBeTruthy();
  });

  it('filters the items by a count button and clears the filter on a second press', () => {
    render(
      <Harness>
        <AveragesMatrix />
      </Harness>,
    );
    const quality = rowOf('b').querySelector<HTMLElement>('[data-row="m:quality"]')!;
    const down = within(quality).getByRole('button', { name: /items .* vs baseline on quality/ });
    fireEvent.click(down);
    expect(seen.view?.filters.baseline).toMatchObject({
      metric: 'quality',
      columnKey: 'b',
      baselineKey: 'a',
    });
    expect(seen.view?.metric).toBe('quality');
    expect(down.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(down);
    expect(seen.view?.filters.baseline).toBeNull();
  });

  it('shows a muted dash for a metric a run did not score, with no change or counts', () => {
    const fixture: FixtureRun[] = [
      { id: 'a', scores: { q1: { correct: 1, quality: 0.9 }, q2: { correct: 0, quality: 0.5 } } },
      { id: 'b', scores: { q1: { correct: 1 }, q2: { correct: 1 } } },
    ];
    render(
      <AvgHarness fixture={fixture} refs={['a', 'b']}>
        <AveragesMatrix />
      </AvgHarness>,
    );
    const cell = rowOf('b').querySelector<HTMLElement>('[data-row="m:quality"]')!;
    const dash = cell.querySelector<HTMLElement>('[data-part="averages-not-scored"]')!;
    expect(dash.textContent).toBe('—');
    expect(dash.title).toBe('Not scored');
    expect(cell.querySelector('[data-part="averages-delta"]')).toBeNull();
    expect(cell.querySelector('[data-part="averages-counts"]')).toBeNull();
  });

  it('says "pass" when the columns are passes of one repeat run', () => {
    const fixture: FixtureRun[] = [
      {
        id: 'rep',
        samples: 3,
        scores: {
          q1: { correct: [1, 0, 1], quality: [0.9, 0.4, 0.8] },
          q2: { correct: [0, 0, 1], quality: [0.2, 0.3, 0.9] },
        },
      },
    ];
    render(
      <AvgHarness fixture={fixture} refs={['rep::pass1', 'rep::pass3']} columns="each">
        <AveragesMatrix />
      </AvgHarness>,
    );
    const grid = screen.getByRole('grid', { name: 'Per-pass averages' });
    expect(within(grid).getAllByRole('columnheader')[0]!.textContent).toMatch(/^Pass/);
    const names = [...grid.querySelectorAll('[data-part="averages-run"]')].map((n) => n.textContent);
    expect(names).toEqual([expect.stringMatching(/^APass 1Baseline/), expect.stringMatching(/^BPass 3$/)]);
  });

  it('takes the middle value as the median', () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe('Trace statistics (r19: its own section, as on the run page)', () => {
  const row = (values: Array<number | null>, best: 'low' | 'high' = 'low'): TraceRow => ({
    id: 'x',
    label: 'X',
    format: 'count',
    values,
    best,
  });
  it('stars the one best value only', () => {
    expect(starOf(row([3, 1, 2]))).toBe(1);
    expect(starOf(row([3, 1, 2], 'high'))).toBe(3);
    expect(starOf(row([1, 1, 2]))).toBeNull();
    expect(starOf(row([1, null]))).toBeNull();
  });

  const stats = (tokens: number, calls: number) => ({
    has_spans: true,
    avg_tokens: tokens,
    avg_llm_calls: calls,
  });
  const traced = (byId: Record<string, ReturnType<typeof stats>>) => (p: ComparePayload) => {
    for (const r of p.runs) r.run.trace_stats = (byId[r.run.run_id] ?? null) as never;
  };
  const scores = { q1: { correct: 1, quality: 0.9 }, q2: { correct: 0, quality: 0.5 } };

  it('is no section when no run captured traces, and no column of the averages table', () => {
    render(
      <Harness>
        <AveragesMatrix />
        <TraceSection />
      </Harness>,
    );
    expect(document.getElementById('compare-trace')).toBeNull();
    expect(screen.queryByText('Trace statistics')).toBeNull();
  });

  it('is its own section for several runs: one row per run, a full head per stat, a star and a dash, no band', () => {
    const fixture: FixtureRun[] = [
      { id: 'a', scores },
      { id: 'b', scores },
      { id: 'c', scores },
    ];
    render(
      <AvgHarness
        fixture={fixture}
        refs={['a', 'b', 'c']}
        patch={traced({ a: stats(300, 2), b: stats(250, 1), c: stats(400, 3) })}
      >
        <AveragesMatrix />
        <TraceSection />
      </AvgHarness>,
    );
    const section = document.getElementById('compare-trace')!;
    expect(within(section).getByRole('heading', { name: 'Trace statistics' })).toBeTruthy();
    // the averages table has no trace columns
    const averages = screen.getByRole('grid', { name: 'Per-run averages' });
    expect(within(averages).queryByRole('columnheader', { name: /tokens/i })).toBeNull();
    const grid = within(section).getByRole('grid', { name: 'Trace statistics' });
    const heads = within(grid)
      .getAllByRole('columnheader')
      .map((h) => h.textContent ?? '');
    expect(heads[0]).toMatch(/^Run/);
    expect(heads.some((h) => h.includes('Avg tokens'))).toBe(true);
    expect(heads.some((h) => h.includes('Avg LLM calls'))).toBe(true);
    // no group band over the heads: one header row
    expect(grid.querySelectorAll('thead tr')).toHaveLength(1);
    const rows = grid.querySelectorAll<HTMLElement>('[data-testid="trace-row"]');
    expect([...rows].map((r) => r.dataset.run)).toEqual(['a', 'b', 'c']);
    expect(within(rows[0]!).getByText('Baseline')).toBeTruthy();
    // the best (lowest) tokens: run b, starred
    const best = grid.querySelectorAll('[data-part="trace-value"][data-best]');
    expect([...best].map((e) => e.closest<HTMLElement>('[data-testid="trace-row"]')!.dataset.run)).toEqual([
      'b',
      'b',
    ]);
  });

  it('shows a dash for a stat a run did not capture', () => {
    const fixture: FixtureRun[] = [
      { id: 'a', scores },
      { id: 'b', scores },
    ];
    render(
      <AvgHarness fixture={fixture} refs={['a', 'b']} patch={traced({ a: stats(300, 2) })}>
        <TraceSection />
      </AvgHarness>,
    );
    const rowB = document.querySelector<HTMLElement>('[data-testid="trace-row"][data-run="b"]')!;
    expect(within(rowB).getAllByTitle('Not captured').length).toBeGreaterThan(0);
  });

  it('is one row of stat tiles for the passes of one repeat run, the whole run', () => {
    const fixture: FixtureRun[] = [
      {
        id: 'rep',
        samples: 3,
        scores: { q1: { correct: [1, 0, 1] }, q2: { correct: [0, 1, 1] } },
      },
    ];
    render(
      <AvgHarness
        fixture={fixture}
        refs={['rep::pass1', 'rep::pass2']}
        columns="each"
        patch={traced({ rep: stats(8320, 2) })}
      >
        <TraceSection />
      </AvgHarness>,
    );
    const section = document.getElementById('compare-trace')!;
    expect(section.textContent).toContain('Whole run, all passes');
    expect(within(section).queryByRole('grid')).toBeNull();
    const tiles = within(section).getByRole('list', { name: 'Trace statistics' });
    expect(within(tiles).getByText('Avg LLM calls')).toBeTruthy();
    expect(within(tiles).getByText('2.0')).toBeTruthy();
  });

  it('gives each stat column a self-contained head and no group', () => {
    const calls: TraceRow = {
      id: 'llm-calls',
      label: 'Avg LLM calls',
      format: 'count',
      values: [2, 1],
      best: 'low',
    };
    const cols = traceColumns({ rows: [calls], runs: [] });
    expect(cols[0]!.header).toBe('Avg LLM calls');
    expect(cols[0]!.group).toBeUndefined();
    expect(cols[0]!.align).toBe('center');
  });
});

describe('correct per item (r18 note 4)', () => {
  it('is the run page card (passCountBars): one column per bucket, red none, green all, amber between', () => {
    const picked: number[] = [];
    const bars = passCountBars({
      counts: [2, 0, 3],
      noun: 'runs',
      selected: 2,
      onPick: (k) => picked.push(k),
    });
    expect(bars.map((b) => b.label)).toEqual(['0', '1', '2']);
    expect(bars.map((b) => b.color)).toEqual(['var(--score-1-fill)', 'var(--score-3-fill)', 'var(--score-5-fill)']);
    expect(bars.map((b) => b.count)).toEqual([2, 0, 3]);
    expect(bars[0]!.name).toBe('Correct in 0 of 2 runs: 2 items, filter the items');
    expect(bars.map((b) => !!b.selected)).toEqual([false, false, true]);
    expect(bars.map((b) => !!b.disabled)).toEqual([false, true, false]);
    bars[2]!.onPick!();
    expect(picked).toEqual([2]);
  });

  it('filters the items by the bucket on a click and clears on a second click', () => {
    render(
      <Harness>
        <OverviewTab />
      </Harness>,
    );
    const plot = document.querySelector<HTMLElement>('[data-part="distribution-bar"]')!;
    const bucket = within(plot).getByRole('button', { name: /^Correct in 1 of 2 runs: 1 item,/ });
    fireEvent.click(bucket);
    expect(seen.view!.filters.passRate).toEqual(['eq', 1]);
    fireEvent.click(within(plot).getByRole('button', { name: /^Correct in 1 of 2 runs/ }));
    expect(seen.view!.filters.passRate).toBeNull();
    // one figure per column: no "k of n correct" legend next to the counts any more
    expect(document.querySelector('[data-part="distribution-legend"]')).toBeNull();
    expect(screen.getByRole('region', { name: 'Runs correct per item' })).toBeTruthy();
    // round 25: one caption wording on both pages (the run page card)
    expect(screen.getByTestId('pass-count-card').textContent).toContain(
      'Items by how many of the 2 runs got them right',
    );
  });
});

describe('Performance by category (r19 note 5)', () => {
  const rowsOf = () => screen.getAllByTestId('category-row');

  it('is the run page Compare card for one key: a picker, a row per value, a column group per run', () => {
    render(
      <Harness>
        <CategoriesSection />
      </Harness>,
    );
    // the run page's key picker, no key toggles and no per-value cards
    const picker = screen.getByRole('radiogroup', { name: 'Category' });
    expect(within(picker).getAllByRole('radio')).toHaveLength(2);
    // r23: the platform's pick-one recipe (the nav metric control): a visible label, a key name per option, no count
    const control = document.querySelector('[data-part="category-picker"]')!;
    expect(control.firstElementChild!.textContent).toBe('Category');
    expect(within(picker).getByRole('radio', { name: 'area' })).toBeTruthy();
    expect(within(picker).getByRole('radio', { name: 'level' })).toBeTruthy();
    expect(picker.textContent).not.toMatch(/\d/);
    expect(screen.queryByRole('group', { name: 'Categories shown' })).toBeNull();
    expect(document.querySelectorAll('[data-testid="category-card"]')).toHaveLength(0);
    // the key with the widest spread of baseline averages opens: area (north 100%, south 0%) over level (100%, 50%)
    const card = screen.getByTestId('category-key');
    expect(within(card).getByRole('heading', { name: 'area' })).toBeTruthy();
    expect(card.querySelectorAll('[data-part="category-colhead"]')).toHaveLength(2);
    expect(card.querySelector('[data-part="category-table"]')).not.toBeNull();
    // best first by the baseline's average, one line per value
    expect(rowsOf().map((r) => r.getAttribute('data-value'))).toEqual(['north', 'south']);
    const north = rowsOf()[0]!;
    expect(north.querySelectorAll('[data-part="category-cell"]')).toHaveLength(2);
    // r27 (S10): both runs count the same items for every value, so one Items column (after Value) says it for both
    expect(card.querySelector('[data-items-column="shared"]')).not.toBeNull();
    expect([...north.querySelectorAll('[data-part="category-items"]')].map((n) => n.textContent)).toEqual([
      '2',
    ]);
    expect(north.getAttribute('data-items')).toBe('2');
    // the change has its own column, for the compared run only
    const changes = north.querySelectorAll('[data-part="category-change"]');
    expect(changes).toHaveLength(1);
    expect(changes[0]!.textContent).toMatch(/pts/);
  });

  it('pins Value in one cell per row (band, head and each value) and marks the scroller for the cues', () => {
    render(
      <Harness>
        <CategoriesSection />
      </Harness>,
    );
    const table = screen.getByTestId('category-key').querySelector('[data-part="category-table"]')!;
    const pins = [...table.querySelectorAll('[data-part="category-pin"]')];
    // the run band, the column heads, then one per value row
    expect(pins).toHaveLength(2 + rowsOf().length);
    // r27 (S10): the counts are equal, so the one Items column is pinned with Value
    expect([...pins[1]!.children].map((n) => n.textContent)).toEqual(['Value', 'Items']);
    for (const row of rowsOf()) {
      const pin = row.querySelectorAll('[data-part="category-pin"]');
      expect(pin).toHaveLength(1);
      expect(pin[0]!.querySelector('[data-part="name"]')!.textContent).toBe(row.getAttribute('data-value'));
      expect(pin[0]!.querySelector('[data-part="category-items"]')!.textContent).toBe(
        row.getAttribute('data-items'),
      );
    }
    // the width of the pinned cell reaches the run heads (they stay in view next to it)
    expect((table.firstElementChild as HTMLElement).style.getPropertyValue('--pin-w')).toMatch(/px$/);
  });

  it('r26 ("floaty"): the key is a titled region on the section ground, no card; the baseline tag follows the name', () => {
    render(
      <Harness>
        <CategoriesSection />
      </Harness>,
    );
    const key = screen.getByTestId('category-key');
    // a plain titled region (the run page's recipe), not a Card with a header band
    expect(key.tagName).toBe('SECTION');
    expect(screen.getByRole('region', { name: 'area' })).toBe(key);
    expect(key.firstElementChild!.querySelector('h4')!.textContent).toBe('area');
    expect(key.firstElementChild!.textContent).toContain('Overall average');
    // the baseline head: an empty twin of the tag before the letter, the tag after the name, so the name is centred
    const [base, other] = [...key.querySelectorAll('[data-part="category-colhead"]')];
    const run = base!.firstElementChild!;
    const twin = run.firstElementChild!;
    expect(twin.getAttribute('data-part')).toBe('category-tag-twin');
    expect(twin.getAttribute('aria-hidden')).toBe('true');
    expect(twin.textContent).toBe('');
    expect(run.lastElementChild!.getAttribute('data-part')).toBe('baseline-tag');
    // a compared run has neither
    expect(other!.querySelector('[data-part="category-tag-twin"]')).toBeNull();
    expect(other!.querySelector('[data-part="baseline-tag"]')).toBeNull();
  });

  it('switches the key with the picker', () => {
    render(
      <Harness>
        <CategoriesSection />
      </Harness>,
    );
    fireEvent.click(screen.getByRole('radio', { name: /^level/ }));
    expect(within(screen.getByTestId('category-key')).getByRole('heading', { name: 'level' })).toBeTruthy();
    expect(rowsOf().map((r) => r.getAttribute('data-value'))).toEqual(['easy', 'hard']);
  });

  it('filters the items by a value and clears on a second press', () => {
    render(
      <Harness>
        <CategoriesSection />
      </Harness>,
    );
    fireEvent.click(screen.getByRole('radio', { name: /^level/ }));
    const hard = rowsOf().find((b) => b.getAttribute('data-value') === 'hard')!;
    fireEvent.click(hard);
    expect(seen.view!.filters.categories).toEqual({ level: ['hard'] });
    expect(hard.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(hard);
    expect(seen.view!.filters.categories).toEqual({});
  });

  it('keeps the opened key when a press on a value filters the items (the key is ranked on every item)', () => {
    render(
      <Harness metric="quality" follow>
        <CategoriesSection />
      </Harness>,
    );
    // every item: area (north 0.85, south 0.3) spreads wider than level (easy 0.9, hard 0.55), so area opens
    const heading = () => within(screen.getByTestId('category-key')).getByRole('heading');
    expect(heading().textContent).toBe('area');
    // north alone: area has one value (no spread) and level spreads (0.9 / 0.8); the key must not jump to level
    fireEvent.click(rowsOf().find((b) => b.getAttribute('data-value') === 'north')!);
    expect(seen.view!.filters.categories).toEqual({ area: ['north'] });
    expect(heading().textContent).toBe('area');
    expect(screen.getByRole('radio', { name: 'area' })).toBeChecked();
    expect(rowsOf().map((r) => r.getAttribute('data-value'))).toEqual(['north']);
  });

  it('shows six values and the rest behind "Show N more", as on the run page', () => {
    const groups: CategoryGroup[] = Array.from({ length: 9 }, (_, i) => ({
      value: `v${i}`,
      itemIds: new Set([`q${i}`]),
      cells: [
        { score: i / 10, latency: null, itemIds: new Set([`q${i}`]) },
        { score: null, latency: null, itemIds: new Set() },
      ],
    }));
    render(
      <Harness>
        <CategoryTable
          keyName="k"
          groups={groups}
          direction="maximize"
          active={() => false}
          onPick={() => {}}
        />
      </Harness>,
    );
    expect(rowsOf().map((r) => r.getAttribute('data-value'))).toEqual(['v8', 'v7', 'v6', 'v5', 'v4', 'v3']);
    fireEvent.click(screen.getByRole('button', { name: 'Show 3 more' }));
    expect(rowsOf()).toHaveLength(9);
    expect(screen.getByRole('button', { name: 'Show fewer' })).toBeTruthy();
  });

  it('has one column template: Value, then Average, Items, Latency and Change last per compared run (r26, S3)', () => {
    expect(categoryTemplate([{ change: false }, { change: true }])).toBe(
      'minmax(120px, 220px) minmax(112px, 1fr) 64px 72px minmax(112px, 1fr) 64px 72px 96px',
    );
    expect(
      categoryMinWidth([{ change: false }, { change: true }, { change: true }, { change: true }]),
    ).toBeGreaterThan(categoryMinWidth([{ change: false }, { change: true }]));
    // r27 (S10): shared counts: one Items track after Value, none in the run groups; the baseline's Average keeps
    // the room of its Items (112 + 64 + the 14px gap), so its head with the tag is not cut
    expect(categoryTemplate([{ change: false }, { change: true }], true)).toBe(
      'minmax(120px, 220px) 64px minmax(190px, 1fr) 72px minmax(112px, 1fr) 72px 96px',
    );
    const five = [{ change: false }, ...Array.from({ length: 4 }, () => ({ change: true }))];
    expect(categoryMinWidth(five, true)).toBeLessThan(categoryMinWidth(five));
    expect(categoryGroupSpan(true)).toBe(4);
    expect(categoryGroupSpan(true, true)).toBe(3);
    expect(categoryGroupSpan(false, true)).toBe(2);
  });

  describe('r27 (S10): one Items column when every run counts the same items', () => {
    const group = (value: string, sizes: number[]): CategoryGroup => ({
      value,
      itemIds: new Set(Array.from({ length: Math.max(...sizes) }, (_, k) => `${value}${k}`)),
      cells: sizes.map((n, i) => ({
        score: n ? 0.5 + i / 10 : null,
        latency: null,
        itemIds: new Set(Array.from({ length: n }, (_, k) => `${value}${k}`)),
      })),
    });
    const renderTable = (groups: CategoryGroup[]) =>
      render(
        <Harness>
          <CategoryTable
            keyName="k"
            groups={groups}
            direction="maximize"
            active={() => false}
            onPick={() => {}}
          />
        </Harness>,
      );
    const itemsColumn = () =>
      document.querySelector('[data-items-column]')!.getAttribute('data-items-column');
    // the column heads: the row of the second pinned cell (after the run band's)
    const heads = () =>
      document.querySelectorAll('[data-part="category-pin"]')[1]!.parentElement!.textContent;
    const spans = () =>
      [...document.querySelectorAll<HTMLElement>('[data-part="category-colhead"]')].map(
        (h) => h.style.gridColumn,
      );

    it('equal counts: one Items column, pinned after Value; the run groups drop theirs', () => {
      expect(sharedItemCounts([group('x', [3, 3]), group('y', [1, 1])])).toBe(true);
      renderTable([group('x', [3, 3]), group('y', [1, 1])]);
      expect(itemsColumn()).toBe('shared');
      expect(heads()).toBe('ValueItemsAverageLatencyAverageLatencyChange');
      for (const row of rowsOf()) {
        const items = row.querySelectorAll('[data-part="category-items"]');
        expect(items).toHaveLength(1);
        expect(items[0]!.closest('[data-part="category-pin"]')).not.toBeNull();
      }
      expect(rowsOf().map((r) => r.querySelector('[data-part="category-items"]')!.textContent)).toEqual([
        '3',
        '1',
      ]);
      // the run heads span their groups without the Items track (baseline 2, compared run 3)
      expect(spans()).toEqual(['span 2', 'span 3']);
    });

    it('any count differs (even on one value): an Items column in each run group, as before', () => {
      // a run with no item for a value ("—") is a difference too
      expect(sharedItemCounts([group('x', [3, 3]), group('y', [1, 0])])).toBe(false);
      expect(sharedItemCounts([group('x', [3, 2])])).toBe(false);
      renderTable([group('x', [3, 3]), group('y', [2, 1])]);
      expect(itemsColumn()).toBe('per-run');
      expect(heads()).toBe('ValueAverageItemsLatencyAverageItemsLatencyChange');
      const [x, y] = rowsOf();
      expect([...x!.querySelectorAll('[data-part="category-items"]')].map((n) => n.textContent)).toEqual([
        '3',
        '3',
      ]);
      expect([...y!.querySelectorAll('[data-part="category-items"]')].map((n) => n.textContent)).toEqual([
        '2',
        '1',
      ]);
      expect(x!.querySelector('[data-part="category-pin"] [data-part="category-items"]')).toBeNull();
      expect(spans()).toEqual(['span 3', 'span 4']);
    });

    it('reads every value, not only the six shown, so "Show N more" never moves the columns', () => {
      const groups = Array.from({ length: 7 }, (_, i) => group(`v${i}`, [2, 2]));
      groups.push(group('late', [1, 2]));
      renderTable(groups);
      expect(rowsOf()).toHaveLength(6);
      expect(itemsColumn()).toBe('per-run');
    });
  });

  it('marks a change with ▲ / ▼ only beyond the noise band', () => {
    const stats = (mean: number, verdict: BaselineStats['verdict']): BaselineStats => ({
      paired: 10,
      counts: {} as BaselineStats['counts'],
      mean,
      halfWidth: 0.05,
      pValue: null,
      verdict,
    });
    expect(categoryChange(stats(0.2, 'improved'), 'score')).toMatchObject({ mark: '▲', tone: 'up' });
    expect(categoryChange(stats(-0.2, 'regressed'), 'score')).toMatchObject({ mark: '▼', tone: 'down' });
    expect(categoryChange(stats(0.02, 'within_noise'), 'score')).toMatchObject({ mark: '', tone: 'flat' });
    expect(categoryChange(null, 'score')).toBeNull();
  });
});
