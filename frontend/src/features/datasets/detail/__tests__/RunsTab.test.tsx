/** C130: a published version's empty Runs tab offers a run when the project can launch, else the SDK line. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type * as DatasetsApi from '@/api/datasets';
import type { DatasetVersion } from '@/api/datasets';
import { ToastProvider } from '@/ui';
import { RunsTab } from '../RunsTab';

const runsTotal = vi.hoisted(() => ({ value: 0 }));
const useDatasetRuns = vi.hoisted(() =>
  vi.fn((..._args: unknown[]) => ({
    data: { runs: [], total: runsTotal.value, metric_names: [] },
    isPending: false,
    isError: false,
    refetch: () => undefined,
  })),
);

vi.mock('@/api/datasets', async (importOriginal) => {
  const actual = await importOriginal<typeof DatasetsApi>();
  return { ...actual, useDatasetRuns };
});

const version = { id: 'v-2', version: 'v2', status: 'published' } as DatasetVersion;

function tree(canLaunch: boolean, v: DatasetVersion) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <MemoryRouter>
          <RunsTab slug="proj" datasetRef="faq" datasetName="FAQ set" version={v} canLaunch={canLaunch} />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}

function mount(canLaunch: boolean, v: DatasetVersion = version) {
  return render(tree(canLaunch, v));
}

describe('RunsTab empty state (C130)', () => {
  it('offers Run experiment on v2 with the dataset and version in the launch link', () => {
    mount(true);
    const link = screen.getByRole('link', { name: 'Run experiment on v2' });
    expect(link.getAttribute('href')).toBe('/projects/proj/experiments/new?dataset=FAQ+set&version=v2');
  });

  it('keeps a copyable SDK line with the project slug without an environment, or on a draft', () => {
    mount(false);
    expect(screen.queryByRole('link', { name: /Run experiment/ })).not.toBeInTheDocument();
    expect(screen.getByText(/with an API key of project proj/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy the SDK line' })).toBeInTheDocument();
  });

  it('does not offer a run on a draft version', () => {
    mount(true, { ...version, status: 'draft' } as DatasetVersion);
    expect(screen.queryByRole('link', { name: /Run experiment/ })).not.toBeInTheDocument();
  });
});

describe('RunsTab paging', () => {
  it('starts another version at page 1 (no stale offset from the previous version)', () => {
    runsTotal.value = 250;
    try {
      const view = mount(true);
      fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
      expect(useDatasetRuns.mock.lastCall?.[3]).toBe(100);
      view.rerender(tree(true, { ...version, id: 'v-3', version: 'v3' } as DatasetVersion));
      expect(useDatasetRuns.mock.lastCall?.[2]).toBe('v3');
      expect(useDatasetRuns.mock.lastCall?.[3]).toBe(0);
    } finally {
      runsTotal.value = 0;
    }
  });
});
