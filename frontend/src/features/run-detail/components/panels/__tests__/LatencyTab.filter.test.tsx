/** "Inside the traces" follows the page filter: the kept items' traces only, the whole run when nothing is filtered. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StepLatencyPayload } from '../../../types';

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const page = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/http', async (importOriginal) => {
  const actual = await importOriginal<{ api: object }>();
  return { ...actual, api: { ...actual.api, get: http.get, post: http.post } };
});
vi.mock('../../../RunContext', () => ({ useRunPage: () => page.current }));
vi.mock('../../../hooks/useItemSearch', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useItemSearch: () => ({ searchMatcher: undefined, outputMatcher: undefined }),
}));
// The charts are not under test here: the request, the description and the empty state are.
vi.mock('../../latency/ResponseTime', () => ({ ResponseTime: () => null }));
vi.mock('../../latency/TimeBudget', () => ({ TimeBudget: () => <div data-testid="budget" /> }));
vi.mock('../../latency/KindCards', () => ({ KindCards: () => null }));
vi.mock('../../latency/StepTimings', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  StepTimings: ({ D }: { D: { steps: Array<{ name: string; mean: number }> } }) => (
    <ul data-testid="steps">
      {D.steps.map((s) => (
        <li key={s.name}>{`${s.name} ${s.mean}`}</li>
      ))}
    </ul>
  ),
}));

import { LatencyTab } from '../LatencyTab';

const rows = ['a', 'b', 'c', 'd'].map((id) => ({ item_id: id, status: 'completed', latency_ms: 1000 }));

function setPage(kept: typeof rows) {
  page.current = {
    items: kept.map((row) => ({ row, score: null })),
    runId: 'r1',
    api: { view: { q: '', filters: { latency: null, rules: [] } }, ctx: {}, defs: [], selectedMetric: null },
    model: { rows, viewPass: null, metricNames: [] },
    payload: { run: { trace_stats: { has_spans: true } }, snapshot: { detail_mode: 'full' } },
  };
}

function payload(traces: number, step: string, mean: number, itemCount?: number): StepLatencyPayload {
  return {
    run_ids: ['r1'],
    rollup: 'site',
    trace_count: traces,
    ...(itemCount != null ? { item_count: itemCount } : {}),
    groups: traces
      ? [{ phase: 'task', step_type: step, kind: 'TOOL', n: traces, error_count: 0, mean_ms: mean } as never]
      : [],
  };
}

function draw() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = () => (
    <QueryClientProvider client={client}>
      <LatencyTab />
    </QueryClientProvider>
  );
  const result = render(view());
  return { rerender: () => result.rerender(view()) };
}

beforeEach(() => {
  http.get.mockReset().mockResolvedValue(payload(4, 'retrieve', 1100));
  http.post
    .mockReset()
    .mockImplementation((_url: string, body: { item_ids: string[] }) =>
      Promise.resolve(
        body.item_ids.length
          ? payload(body.item_ids.length, 'retrieve', 2000, body.item_ids.length)
          : payload(0, '', 0, 0),
      ),
    );
});

describe('LatencyTab: Inside the traces follows the page filter', () => {
  it('no filter: the whole run as before (the GET of the stored summary)', async () => {
    setPage(rows);
    draw();
    expect(await screen.findByText('retrieve 1100')).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith('/api/runs/step-latency?run_ids=r1&rollup=site');
    expect(http.post).not.toHaveBeenCalled();
    expect(screen.getByText('Where an average trace’s time goes, across 4 traces.')).toBeInTheDocument();
  });

  it('a filter: only the kept items, in a POST body, and the description names them', async () => {
    setPage(rows.slice(0, 2));
    draw();
    expect(await screen.findByText('retrieve 2000')).toBeInTheDocument();
    expect(http.post).toHaveBeenCalledWith('/api/runs/step-latency', {
      run_id: 'r1',
      rollup: 'site',
      item_ids: ['a', 'b'],
    });
    expect(http.get).not.toHaveBeenCalled();
    expect(
      screen.getByText('Where an average trace’s time goes, across 2 traces of the 2 filtered items.'),
    ).toBeInTheDocument();
  });

  it('a burst of filter edits sends one request and keeps the last numbers on screen meanwhile', async () => {
    setPage(rows.slice(0, 2));
    const { rerender } = draw();
    await screen.findByText('retrieve 2000');
    setPage(rows.slice(0, 3));
    rerender();
    setPage(rows.slice(1, 4));
    rerender();
    // The last numbers stay (no skeleton) until the settled filter answers.
    expect(screen.getByText('retrieve 2000')).toBeInTheDocument();
    expect(screen.queryByLabelText('Loading trace timings')).toBeNull();
    await waitFor(() => expect(http.post).toHaveBeenCalledTimes(2));
    expect(http.post.mock.calls[1]![1]).toMatchObject({ item_ids: ['b', 'c', 'd'] });
    await screen.findByText(/across 3 traces of the 3 filtered items/);
  });

  it('no kept item with a trace: the subsection stays with an empty state', async () => {
    setPage([]);
    draw();
    expect(await screen.findByText('No traces match these filters')).toBeInTheDocument();
    expect(screen.getByText('Inside the traces')).toBeInTheDocument();
    expect(screen.queryByTestId('steps')).toBeNull();
  });
});
