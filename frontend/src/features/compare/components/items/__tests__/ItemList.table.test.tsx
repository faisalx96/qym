/**
 * Round 18 (owner note 8): the compare item list is the run page's items table. One set of columns for each shown
 * metric, one column for each compared column (a run, a pass, or a repeat run's average) headed by the metric's name
 * and its single letter tile, with no group band (round 21); the scores read as on the run page (pass/fail
 * colours where the metric has a threshold, Error and the ⚠ marker); the change against the baseline is a ▲/▼ glyph;
 * the Metrics menu hides metrics, keeps one, and remembers the choice.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useMemo, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { CompareCtx, type CompareValue } from '../../../CompareContext';
import type { CompareController } from '../../../hooks/useCompareController';
import { useColumns } from '../../../hooks/useColumnStats';
import { DetailsProvider, DetailsStore } from '../../../hooks/useDetails';
import { makePayload, type FixtureRun } from '../../../lib/__tests__/fixtures';
import { emptyView, type CompareView, type FilteredItem } from '../../../lib/filters';
import { buildCompareModel } from '../../../lib/model';
import { itemOutcomes, metricCtx } from '../../../lib/scoring';
import { ItemList } from '../ItemList';
import { HIDDEN_METRICS_KEY, ItemsUiHost, shownMetricsOf } from '../ItemsUi';
import { MetricsPicker } from '../MetricsPicker';

function Harness({ runs, baseline = null }: { runs: FixtureRun[]; baseline?: string | null }) {
  const model = useMemo(
    () =>
      buildCompareModel(
        makePayload(runs),
        runs.map((r) => r.id),
      ),
    [runs],
  );
  const store = useMemo(() => new DetailsStore(() => new Promise(() => {})), []);
  const [view, setViewState] = useState<CompareView>(() => ({ ...emptyView(), metric: 'quality', baseline }));
  const ctx = useMemo(() => metricCtx(model, 'quality', {}), [model]);
  const info = useColumns(model, view)!;
  const items = useMemo<FilteredItem[]>(
    () => model.itemIds.map((itemId) => ({ itemId, ...itemOutcomes(model, itemId, ctx) })),
    [model, ctx],
  );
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
    order: info.order,
    items,
    itemIds: model.itemIds,
    defs: [],
    slug: 'demo',
    searchPending: false,
    letter: (i: number) => 'ABCDEFGH'[i] ?? String(i + 1),
  } as unknown as CompareValue;
  return (
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/projects/demo/compare']}>
        <DetailsProvider store={store}>
          <CompareCtx.Provider value={value}>
            <ItemsUiHost>
              <MetricsPicker />
              <ItemList />
            </ItemsUiHost>
          </CompareCtx.Provider>
        </DetailsProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const runA: FixtureRun = {
  id: 'a',
  scores: {
    q1: { correct: 1, quality: 0.9 },
    q2: { correct: 1, quality: 0.8 },
    q3: { correct: 0, quality: 0.2 },
  },
};
const runB: FixtureRun = {
  id: 'b',
  scores: {
    q1: { correct: 0, quality: 0.4 },
    q2: { correct: 1, quality: 0.8 },
    q3: { correct: 0, quality: 'error' },
  },
  taskErrors: ['q3'],
};

const rows = () => Array.from(document.querySelectorAll<HTMLTableRowElement>('tr[data-part="item-row"]'));
const cellOf = (row: HTMLElement, metric: string, run: string) =>
  row.querySelector<HTMLElement>(`[data-col="metric:${metric}:${run}"] [data-part="item-score-chip"]`) ??
  Array.from(row.querySelectorAll<HTMLElement>('[data-part="item-score-chip"]')).find(
    (c) => c.title.includes(` · ${metric}:`) && c.title.startsWith(run),
  )!;
const frame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

beforeEach(() => localStorage.clear());

describe('the compare items table (r18)', () => {
  it('is a DataTable with the run page parts: #, Input, then a set of columns for each metric', () => {
    render(<Harness runs={[runA, runB]} />);
    const table = screen.getByRole('grid', { name: 'Items across the compared runs' });
    expect(rows()).toHaveLength(3);
    const first = rows()[0]!;
    expect(first.id).toBe('item-q1');
    expect(first.querySelector('[data-part="item-index"]')!.textContent).toBe('#1');
    expect(first.querySelector('[data-part="item-title"]')!.getAttribute('dir')).toBe('auto');
    // every metric shows by default, the analysis metric first; each has a column for each run, headed by one tile
    const heads = within(table).getAllByRole('columnheader');
    const tiles = heads.flatMap((h) => Array.from(h.querySelectorAll('[data-part="run-letter"]')));
    expect(tiles.map((t) => t.textContent)).toEqual(['A', 'B', 'A', 'B']);
    // one mark per run: no swatch beside the letter
    expect(table.querySelector('[data-part="run-swatch"]')).toBeNull();
    expect(first.querySelectorAll('[data-part="item-score-chip"]')).toHaveLength(4);
  });

  it('has no group band: each metric head names its metric and its run, in the one header row (round 21)', () => {
    render(<Harness runs={[runA, runB]} />);
    const table = screen.getByRole('grid', { name: 'Items across the compared runs' });
    // the owner's "eyebrow": no band row, no colgroup head over a metric's columns
    expect(table.querySelector('th[scope="colgroup"]')).toBeNull();
    expect(table.querySelectorAll('thead tr')).toHaveLength(1);
    const heads = Array.from(table.querySelectorAll<HTMLElement>('th[data-col^="metric:"]'));
    expect(heads).toHaveLength(4);
    // each head: its accessible name is "<metric> · <run>", it shows the metric's name and the run's letter tile
    const names = heads.map((h) => h.getAttribute('aria-label'));
    expect(names.every((n) => /^(quality|correct) · \S/.test(n ?? ''))).toBe(true);
    for (const h of heads) {
      const metric = h.getAttribute('data-col')!.split(':')[1]!;
      expect(h.getAttribute('aria-label')!.startsWith(`${metric} · `)).toBe(true);
      expect(h.querySelector('[data-part="metric-head-name"]')!.textContent).toBe(metric);
      expect(h.querySelectorAll('[data-part="run-letter"]')).toHaveLength(1);
      expect(within(table).getByRole('columnheader', { name: h.getAttribute('aria-label')! })).toBe(h);
    }
    // the second metric's set opens with a start line (head and cells); the first set does not
    const starts = heads.filter((h) => h.querySelector('[data-set-start]'));
    expect(starts.map((h) => h.getAttribute('data-col'))).toEqual([heads[2]!.getAttribute('data-col')]);
    const row = rows()[0]!;
    expect(row.querySelectorAll('[data-part="item-score-chip"][data-set-start]')).toHaveLength(1);
  });

  it('colours the results as the run page: pass/fail where the metric has a threshold, the band otherwise, Error', () => {
    render(<Harness runs={[runA, runB]} />);
    const [q1, , q3] = rows();
    // quality has a pass threshold (0.7): 90% passes (green), 40% fails (red)
    const pass = cellOf(q1!, 'quality', 'a').querySelector('[data-verdict]')!;
    expect(pass.getAttribute('data-verdict')).toBe('pass');
    expect(pass.getAttribute('data-tone')).toBe('success');
    const fail = cellOf(q1!, 'quality', 'b').querySelector('[data-verdict]')!;
    expect(fail.getAttribute('data-verdict')).toBe('fail');
    expect(fail.getAttribute('data-tone')).toBe('danger');
    // the boolean metric has no pass threshold column rule on the run page: it reads in its band colour
    const bool = cellOf(q1!, 'correct', 'a').querySelector('[data-variant="plain"]')!;
    expect(bool.hasAttribute('data-verdict')).toBe(false);
    expect(bool.getAttribute('data-band')).not.toBeNull();
    // a task error reads "Error" in the error tone, and the row takes the error state
    const err = cellOf(q3!, 'quality', 'b');
    expect(err.textContent).toContain('Error');
    expect(err.querySelector('[data-error]')).not.toBeNull();
    expect(q3!.hasAttribute('data-error')).toBe(true);
    expect(rows()[0]!.hasAttribute('data-error')).toBe(false);
  });

  it('marks the change against the baseline with one glyph: ▼ worse, nothing when the same', () => {
    render(<Harness runs={[runA, runB]} />);
    const [q1, q2] = rows();
    const worse = cellOf(q1!, 'quality', 'b');
    expect(worse.getAttribute('data-move')).toBe('regressed');
    expect(worse.querySelector('[data-part="item-chip-delta"]')!.textContent).toMatch(/^▼ −/);
    const same = cellOf(q2!, 'quality', 'b');
    expect(same.getAttribute('data-move')).toBe('same');
    expect(same.querySelector('[data-part="item-chip-delta"]')).toBeNull();
    expect(same.textContent).not.toContain('≈');
    expect(same.title).toMatch(/same as the baseline$/);
    // the baseline's own cell has no mark
    expect(cellOf(q1!, 'quality', 'a').hasAttribute('data-baseline')).toBe(true);
  });

  it('gives a repeat run one column that averages its passes', () => {
    const repeat: FixtureRun = {
      id: 'r',
      samples: 2,
      scores: { q1: { correct: [1, 1], quality: [1, 0.5] }, q2: { correct: [1, 1], quality: [0.8, 0] } },
    };
    const single: FixtureRun = {
      id: 's',
      scores: { q1: { correct: 1, quality: 0.6 }, q2: { correct: 1, quality: 0.6 } },
    };
    render(<Harness runs={[single, repeat]} />);
    const heads = screen.getAllByRole('columnheader');
    const tiles = heads.flatMap((h) => Array.from(h.querySelectorAll('[data-part="run-letter"]')));
    // one tile for the single run and one for the repeat run (the letter of its first pass), per metric
    expect(tiles).toHaveLength(4);
    const [q1] = rows();
    expect(q1!.querySelectorAll('[data-part="item-score-chip"]')).toHaveLength(4);
    const avg = q1!.querySelector<HTMLElement>(
      '[data-col="metric:quality:r"] [data-part="item-score-chip"]',
    )!;
    expect(avg.textContent).toContain('75.0%');
    // better than the baseline (60%): ▲
    expect(avg.getAttribute('data-move')).toBe('improved');
  });

  it('opens the item from its row; the open row is the current row; Escape gives the focus back to the row', async () => {
    render(<Harness runs={[runA, runB]} />);
    fireEvent.click(rows()[1]!.querySelector('[data-part="item-title"]')!);
    expect(screen.getByTestId('item-pane').getAttribute('data-item-id')).toBe('q2');
    expect(rows()[1]!.getAttribute('aria-current')).toBe('true');
    expect(rows()[1]!.getAttribute('data-open')).toBe('true');
    act(() => {
      fireEvent.keyDown(document.body, { key: 'Escape' });
    });
    expect(screen.queryByTestId('item-pane')).toBeNull();
    await frame();
    await frame();
    expect(document.activeElement).toBe(rows()[1]!);
  });

  it('r24: the pane is a named region; Enter on a row moves the focus to its heading, J keeps it, Escape returns it', async () => {
    render(<Harness runs={[runA, runB]} />);
    const row = rows()[1]!;
    row.focus();
    act(() => {
      fireEvent.keyDown(row, { key: 'Enter' });
    });
    const pane = screen.getByRole('region', { name: 'Item #2' });
    expect(pane).toBe(screen.getByTestId('item-pane'));
    await frame();
    const heading = pane.querySelector<HTMLElement>('[data-part="pane-heading"]')!;
    expect(document.activeElement).toBe(heading);
    // J steps to the next item; the focus stays on the pane's heading
    act(() => {
      fireEvent.keyDown(heading, { key: 'j' });
    });
    expect(screen.getByTestId('item-pane').getAttribute('data-item-id')).toBe('q3');
    await frame();
    expect(screen.getByTestId('item-pane').contains(document.activeElement)).toBe(true);
    act(() => {
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    });
    expect(screen.queryByTestId('item-pane')).toBeNull();
    await frame();
    await frame();
    expect(document.activeElement).toBe(rows()[2]!);
  });

  it('r24: a pointer open leaves the focus where it was (no focus move into the pane)', async () => {
    render(<Harness runs={[runA, runB]} />);
    fireEvent.click(rows()[0]!.querySelector('[data-part="item-title"]')!);
    await frame();
    expect(screen.getByTestId('item-pane').contains(document.activeElement)).toBe(false);
  });
});

describe('the baseline comes first (round 23)', () => {
  const runC: FixtureRun = {
    id: 'c',
    scores: {
      q1: { correct: 1, quality: 0.7 },
      q2: { correct: 0, quality: 0.3 },
      q3: { correct: 1, quality: 0.9 },
    },
  };
  const headRuns = () =>
    Array.from(document.querySelectorAll<HTMLElement>('th[data-col^="metric:"]')).map((h) => ({
      metric: h.getAttribute('data-col')!.split(':')[1],
      letter: h.querySelector('[data-part="run-letter"]')!.textContent,
    }));

  it('heads each metric set with the baseline when it is the last run in URL order; letters stay', () => {
    render(<Harness runs={[runA, runB, runC]} baseline="c" />);
    expect(headRuns()).toEqual([
      { metric: 'quality', letter: 'C' },
      { metric: 'quality', letter: 'A' },
      { metric: 'quality', letter: 'B' },
      { metric: 'correct', letter: 'C' },
      { metric: 'correct', letter: 'A' },
      { metric: 'correct', letter: 'B' },
    ]);
    // the cells follow the heads: the first score of the row is the baseline's
    const chips = Array.from(rows()[0]!.querySelectorAll<HTMLElement>('[data-part="item-score-chip"]'));
    expect(chips[0]!.textContent).toContain('70');
  });

  it('keeps URL order when the baseline is the first run', () => {
    render(<Harness runs={[runA, runB, runC]} />);
    expect(headRuns().map((h) => h.letter)).toEqual(['A', 'B', 'C', 'A', 'B', 'C']);
  });
});

describe('the Metrics menu (r18)', () => {
  it('orders the analysis metric first and never shows none', () => {
    expect(shownMetricsOf(['correct', 'quality'], new Set(), 'quality')).toEqual(['quality', 'correct']);
    expect(shownMetricsOf(['correct', 'quality'], new Set(['quality']), 'quality')).toEqual(['correct']);
    expect(shownMetricsOf(['correct', 'quality'], new Set(['correct', 'quality']), 'quality')).toEqual([
      'quality',
    ]);
  });

  it('hides a metric, keeps the last one, and remembers the choice', () => {
    const { unmount } = render(<Harness runs={[runA, runB]} />);
    const button = screen.getByRole('button', { name: 'Metrics (2 of 2 shown)' });
    fireEvent.click(button);
    const menu = screen.getByRole('group', { name: 'Metrics shown in the table' });
    fireEvent.click(within(menu).getByRole('checkbox', { name: 'correct' }));
    expect(rows()[0]!.querySelectorAll('[data-part="item-score-chip"]')).toHaveLength(2);
    expect(localStorage.getItem(HIDDEN_METRICS_KEY)).toBe('["correct"]');
    // the last shown metric cannot be hidden
    expect(within(menu).getByRole('checkbox', { name: 'quality' })).toBeDisabled();
    unmount();
    render(<Harness runs={[runA, runB]} />);
    expect(screen.getByRole('button', { name: 'Metrics (1 of 2 shown)' })).toBeTruthy();
    expect(rows()[0]!.querySelectorAll('[data-part="item-score-chip"]')).toHaveLength(2);
  });
});
