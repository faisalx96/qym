import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/ui';
import type { IndexHealth, MaintenanceJob } from '@/api/admin';
import { IndexHealthNotice } from '../IndexHealthNotice';

const broken: IndexHealth = {
  indexes: [
    {
      name: 'ix_span_run_start_cover',
      table: 'spans',
      state: 'incomplete',
      partitions: 54,
      partitions_indexed: 12,
      invalid_parts: ['spans_default_run_start_cover'],
    },
    { name: 'ix_run_events_run_type_seq', table: 'run_events', state: 'ok' },
    { name: 'ix_dashboard_event_published', table: 'dashboard_change_events', state: 'missing' },
  ],
  invalid: ['ix_span_run_start_cover', 'spans_default_run_start_cover', 'ix_stray'],
  other_invalid: ['ix_stray'],
};

function job(status: MaintenanceJob['status']): MaintenanceJob {
  return {
    id: 'j1',
    kind: 'create_deferred_indexes',
    status,
    params: {},
    progress: {},
    log: '',
    created_at: '2026-12-08T07:19:19Z',
  };
}

function renderNotice(health: IndexHealth | null, jobs: MaintenanceJob[] = []) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <IndexHealthNotice health={health} jobs={jobs} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('IndexHealthNotice', () => {
  it('shows nothing off PostgreSQL', () => {
    renderNotice(null);
    expect(screen.queryByTestId('index-health')).not.toBeInTheDocument();
  });

  it('says so in one quiet line when every deferred index is complete', () => {
    renderNotice({
      indexes: [
        {
          name: 'ix_span_run_start_cover',
          table: 'spans',
          state: 'ok',
          partitions: 3,
          partitions_indexed: 3,
        },
      ],
      invalid: [],
      other_invalid: [],
    });
    expect(screen.getByTestId('index-health')).toHaveTextContent('all 1 deferred indexes are complete');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('lists each index that needs a build and queues them in one job', async () => {
    const calls: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        calls.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify(job('queued')), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );
    renderNotice(broken);
    const list = screen.getByRole('list', { name: 'Indexes that need a build' });
    const items = within(list)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(items).toEqual([
      'ix_span_run_start_cover: on 12 of 54 partitions of spans (1 INVALID left by a stopped build)',
      'ix_dashboard_event_published: missing on dashboard_change_events',
      'ix_stray: INVALID. Drop it with DROP INDEX CONCURRENTLY, or rebuild it.',
    ]);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Build missing indexes' }));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      kind: 'create_deferred_indexes',
      params: { indexes: ['ix_span_run_start_cover', 'ix_dashboard_event_published'] },
    });
  });

  it('disables the button while a build job is active', () => {
    renderNotice(broken, [job('running')]);
    expect(screen.getByRole('button', { name: 'Build missing indexes' })).toBeDisabled();
    expect(screen.getByTestId('index-health')).toHaveTextContent('retries by itself');
  });

  it('offers no build when only unrelated indexes are INVALID', () => {
    renderNotice({ indexes: [], invalid: ['ix_stray'], other_invalid: ['ix_stray'] });
    expect(screen.getByTestId('index-health')).toHaveTextContent('ix_stray: INVALID');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
