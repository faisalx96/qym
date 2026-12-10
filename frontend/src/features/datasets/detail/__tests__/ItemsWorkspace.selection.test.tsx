/**
 * The items selection (owner's decision 2026-12-10): the selection actions take a line above the search and filters,
 * which stay usable, and a search keeps the selection; the count names the selected rows it hides.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { screen, render, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type * as DatasetsApi from '@/api/datasets';
import type { Dataset, DatasetItem, DatasetVersion } from '@/api/datasets';
import { ToastProvider } from '@/ui';
import { ItemsWorkspace } from '../ItemsWorkspace';

const items: DatasetItem[] = ['ct-001', 'ct-002', 'ct-003'].map(
  (id, index) =>
    ({
      id: index + 1,
      item_id: id,
      index,
      input: `question ${index}`,
      expected_output: `answer ${index}`,
      metadata: {},
      labels: [],
      state: 'active',
      created_at: '2026-11-01T00:00:00Z',
      updated_at: '2026-11-01T00:00:00Z',
    }) as DatasetItem,
);

// One stable result per search term, as the query cache gives: a new object per render would loop through onRows.
const results = new Map<string, unknown>();

vi.mock('@/api/datasets', async (importOriginal) => {
  const actual = await importOriginal<typeof DatasetsApi>();
  return {
    ...actual,
    // the server search: the rows whose input contains the term
    useDatasetItems: (_s: string, _d: string, _v: string, q: { search?: string }) => {
      const term = q.search ?? '';
      if (!results.has(term)) {
        const shown = items.filter((i) => !term || String(i.input).includes(term));
        results.set(term, {
          data: {
            items: shown,
            total: shown.length,
            metric_names: [],
            metric_directions: {},
            counts: { all: shown.length, active: shown.length, disabled: 0 },
          },
          isPending: false,
          isFetching: false,
          isError: false,
          isPlaceholderData: false,
          refetch: () => undefined,
        });
      }
      return results.get(term);
    },
  };
});

const dataset = { slug: 'gold', name: 'Gold', items_visible: true } as Dataset;
const version = {
  id: 'ver-2',
  version: 'v2',
  status: 'draft',
  labels: [],
  item_count: 3,
} as unknown as DatasetVersion;

function mount() {
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <ItemsWorkspace
            slug="proj"
            dataset={dataset}
            version={version}
            readOnly={false}
            onAddItem={() => undefined}
            onImport={() => undefined}
          />
        ),
      },
    ],
    { initialEntries: ['/projects/proj/datasets/gold?v=v2'] },
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

async function selectFirstTwo(user: ReturnType<typeof userEvent.setup>) {
  const boxes = screen.getAllByRole('checkbox', { name: 'Select row' });
  await user.click(boxes[0]!);
  await user.click(boxes[1]!);
}

describe('ItemsWorkspace selection', () => {
  it('keeps the search and filters visible and usable under the selection line', async () => {
    const user = userEvent.setup();
    mount();
    await selectFirstTwo(user);
    const region = screen.getByRole('region', { name: 'Selection actions' });
    expect(region).toHaveTextContent('2 selected');
    const search = screen.getByRole('searchbox', { name: 'Search items' });
    expect(search).toBeVisible();
    expect(search.closest('[aria-hidden="true"]')).toBeNull();
    expect(screen.getByRole('group', { name: 'Item filters' })).toBeVisible();
  });

  it('keeps the selection across a search and names the selected rows it hides', async () => {
    const user = userEvent.setup();
    mount();
    await selectFirstTwo(user);
    await user.type(screen.getByRole('searchbox', { name: 'Search items' }), 'question 0');
    expect(await screen.findByText('2 selected (1 not shown)')).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(2); // the header and ct-001
    const region = screen.getByRole('region', { name: 'Selection actions' });
    expect(within(region).getByTestId('bulk-delete-items')).toHaveTextContent('Delete 2');
  });
});
