/** The page size of the compare item list: the rows follow it, the first row of the page stays, the choice lasts. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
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
import { ItemsUiHost } from '../ItemsUi';

const ids = Array.from({ length: 120 }, (_, i) => `q${i + 1}`);
const run = (id: string, score: number): FixtureRun => ({
  id,
  model: id,
  scores: Object.fromEntries(ids.map((item) => [item, { quality: score }])),
});
const runs = [run('a', 0.9), run('b', 0.4)];

function Harness({ page, item = null }: { page: number; item?: string | null }) {
  const model = useMemo(
    () =>
      buildCompareModel(
        makePayload(runs),
        runs.map((r) => r.id),
      ),
    [],
  );
  const store = useMemo(() => new DetailsStore(() => new Promise(() => {})), []);
  const [view, setViewState] = useState<CompareView>(() => ({
    ...emptyView(),
    metric: 'quality',
    page,
    item,
  }));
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
              <ItemList />
            </ItemsUiHost>
          </CompareCtx.Provider>
        </DetailsProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const numbers = () =>
  Array.from(document.querySelectorAll('[data-part="item-index"]')).map((n) => n.textContent?.trim());

beforeEach(() => localStorage.clear());

describe('the page size of the compare item list', () => {
  it('shows as many rows as the size, keeps the first row of the page in view, and keeps the choice', () => {
    // page 4 of 20: rows #61 to #80
    const { unmount } = render(<Harness page={4} />);
    expect(numbers()).toHaveLength(20);
    expect(numbers()[0]).toBe('#61');
    fireEvent.click(screen.getByRole('button', { name: /items per page/i }));
    fireEvent.click(screen.getByRole('option', { name: '50 / page' }));
    // 50 rows; the page that holds #61 (#51 to #100)
    expect(numbers()).toHaveLength(50);
    expect(numbers()[0]).toBe('#51');
    expect(numbers()).toContain('#61');
    expect(screen.getByText('51–100 of 120 items')).toBeInTheDocument();
    expect(localStorage.getItem('qym:compare-page-size')).toBe('50');
    // the next visit opens with 50 rows
    unmount();
    render(<Harness page={1} />);
    expect(numbers()).toHaveLength(50);
  });

  it('lands on a shared ?item= link once; paging away with that item open stays on the new page', () => {
    // jsdom has no element scrolling
    Element.prototype.scrollTo ??= () => {};
    Element.prototype.scrollIntoView ??= () => {};
    // #45 is on page 3 of 20-row pages: the link opens page 3
    render(<Harness page={1} item="q45" />);
    expect(numbers()[0]).toBe('#41');
    fireEvent.click(screen.getByRole('button', { name: /next page/i }));
    // the open item does not pull the list back to its page (the page did not jump back)
    expect(numbers()[0]).toBe('#61');
  });
});
