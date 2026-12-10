import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/ui';
import { BatchDialog } from '../BatchDialog';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

const counts = {
  matched: 12,
  affected: 452,
  enable_count: 2,
  disable_count: 450,
  other_count: 488,
  sample_item_ids: ['i0', 'i1'],
  version_status: 'draft',
  missing_item_ids: [],
};

afterEach(() => vi.unstubAllGlobals());

describe('BatchDialog: Enable only', () => {
  it('states the numbers for the whole draft and sends one enable_only request with the reason', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { dry_run: boolean };
      return json({ ...counts, dry_run: body.dry_run });
    });
    vi.stubGlobal('fetch', fetchMock);
    const ids = Array.from({ length: 12 }, (_, n) => `s${n}`);
    const onApplied = vi.fn();
    const onClose = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider>
          <BatchDialog
            slug="demo"
            datasetRef="qa"
            version="v2"
            action="enable_only"
            criteria={{ meta: [], selectedCount: 12 }}
            itemIds={ids}
            total={500}
            onClose={onClose}
            onApplied={onApplied}
          />
        </ToastProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'Enable only 12 items?' })).toBeInTheDocument();
    expect(screen.getByTestId('batch-numbers')).toHaveTextContent(
      '12selected items will be enabled. The other 488 items in this draft will be disabled, also those outside this page and filter.',
    );
    expect(screen.getByTestId('batch-changes')).toHaveTextContent(
      'Now: 2 selected items to enable, 450 other items to disable.',
    );

    await userEvent.type(screen.getByLabelText('Reason'), 'subset');
    await userEvent.click(screen.getByTestId('batch-confirm'));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());

    const calls = fetchMock.mock.calls.map(([url, init]) => ({
      url: String(url),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    }));
    const [dry, apply] = calls as [(typeof calls)[number], (typeof calls)[number]];
    expect(dry.url).toContain('/v1/datasets/qa/versions/v2/items:batch');
    expect(dry.body).toEqual({
      filter: { item_ids: ids, state: 'all' },
      action: 'enable_only',
      dry_run: true,
    });
    expect(apply.body).toEqual({
      filter: { item_ids: ids, state: 'all' },
      action: 'enable_only',
      reason: 'subset',
      dry_run: false,
      expected_affected: 452,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('Enabled only 12 items; disabled 450 others')).toBeInTheDocument();
  });
});
