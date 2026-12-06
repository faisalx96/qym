/**
 * Round 18: compare's step timings are the run page's Step timings with one line per compared column. Each column
 * reads its own run's answer (its pass, its kept items); a step that only one run ran keeps its row.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useMemo, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StepLatencyPayload, StepLatencyTreeNode } from '@/features/run-detail/types';
import { ToastProvider } from '@/ui';

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/http', async (importOriginal) => {
  const actual = await importOriginal<{ api: object }>();
  return { ...actual, api: { ...actual.api, get: http.get, post: http.post } };
});

import { CompareCtx, type CompareValue } from '../../../CompareContext';
import type { CompareController } from '../../../hooks/useCompareController';
import { useColumns } from '../../../hooks/useColumnStats';
import { makePayload, type FixtureRun } from '../../../lib/__tests__/fixtures';
import { emptyView, type CompareView } from '../../../lib/filters';
import { buildCompareModel } from '../../../lib/model';
import { metricCtx } from '../../../lib/scoring';
import { StepsTab } from '../StepsTab';

const runs: FixtureRun[] = [
  { id: 'a', name: 'run-a', scores: { q1: { quality: 0.9 }, q2: { quality: 0.8 } } },
  { id: 'b', name: 'run-b', scores: { q1: { quality: 0.2 }, q2: { quality: 0.7 } } },
];

function tnode(name: string | null, kind: string, ms: number, children: StepLatencyTreeNode[] = []) {
  return {
    name,
    kind,
    phase: 'task',
    step: !children.length,
    models: [],
    n: 2,
    error_count: 0,
    mean_ms: ms,
    median_ms: ms,
    p5_ms: ms,
    p25_ms: ms,
    p75_ms: ms,
    p95_ms: ms,
    in_traces: 2,
    calls: 2,
    time_per_trace_ms: ms,
    tokens_total: 0,
    children,
  } as StepLatencyTreeNode;
}

function answer(run: string, plan: number, rerank: boolean): StepLatencyPayload {
  return {
    run_ids: [run],
    rollup: 'site',
    trace_count: 2,
    groups: [
      { phase: 'task', kind: 'LLM', step_type: 'plan', name: 'plan', n: 2, mean_ms: plan, median_ms: plan },
    ],
    tree: tnode(null, 'CHAIN', plan + 100, [
      tnode('plan', 'LLM', plan),
      ...(rerank ? [tnode('rerank', 'RETRIEVER', 40)] : []),
    ]),
    kinds: [],
  };
}

function Harness({ kept }: { kept?: string[] }) {
  const model = useMemo(() => {
    const payload = makePayload(runs);
    payload.runs.forEach((r) => (r.run.trace_stats = { has_spans: true } as never));
    return buildCompareModel(
      payload,
      runs.map((r) => r.id),
    );
  }, []);
  const [view, setViewState] = useState<CompareView>(() => ({ ...emptyView(), metric: 'quality' }));
  const ctx = useMemo(() => metricCtx(model, 'quality', {}), [model]);
  const info = useColumns(model, view)!;
  const c = {
    view,
    thresholds: {},
    setView: (patch: Partial<CompareView>) => setViewState((v) => ({ ...v, ...patch })),
  } as unknown as CompareController;
  const itemIds = kept ?? model.itemIds;
  const value = {
    c,
    model,
    metric: 'quality',
    ctx,
    columns: info.columns,
    baseline: info.baseline,
    items: itemIds.map((itemId) => ({ itemId })),
    itemIds,
    letter: (i: number) => 'ABCDEFGH'[i] ?? String(i + 1),
  } as unknown as CompareValue;
  return (
    <CompareCtx.Provider value={value}>
      <StepsTab />
    </CompareCtx.Provider>
  );
}

function draw(kept?: string[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <Harness kept={kept} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  http.get
    .mockReset()
    .mockImplementation((url: string) =>
      Promise.resolve(url.includes('run_ids=a&') ? answer('a', 400, false) : answer('b', 600, true)),
    );
  http.post
    .mockReset()
    .mockImplementation((_url: string, body: { run_id: string }) =>
      Promise.resolve(body.run_id === 'a' ? answer('a', 300, false) : answer('b', 300, true)),
    );
});

describe('compare step timings (round 18)', () => {
  it('reads each run on its own and shows one line per run, with the change against the baseline', async () => {
    draw();
    const table = await screen.findByRole('table', { name: /one line per run/ });
    expect(http.get).toHaveBeenCalledTimes(2);
    expect(http.get.mock.calls.map((c) => c[0] as string).sort()).toEqual([
      '/api/runs/step-latency?run_ids=a&rollup=site',
      '/api/runs/step-latency?run_ids=b&rollup=site',
    ]);
    // The toolbar is the run page's.
    expect(screen.getByRole('toolbar', { name: 'Step timings view' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export/ })).toBeInTheDocument();
    // Folded by default: the whole trace, one line per run; open it to see its steps.
    const groups = within(table).getAllByRole('rowgroup');
    expect(groups).toHaveLength(1);
    expect(within(groups[0]!).getAllByRole('row')).toHaveLength(2);
    fireEvent.click(within(table).getByRole('button', { name: /Whole trace/ }));
    const plan = within(table)
      .getAllByRole('rowgroup')
      .find((g) => g.getAttribute('data-id')?.endsWith('›plan'))!;
    const lines = within(plan).getAllByRole('row');
    expect(lines).toHaveLength(2);
    expect(within(lines[0]!).getByText('run-a')).toBeInTheDocument();
    expect(within(lines[0]!).getByText('Baseline')).toBeInTheDocument();
    expect(within(lines[1]!).getByText('50% slower')).toHaveAttribute('data-verdict', 'slower');
  });

  it('keeps a step that only one run ran, the other run says so', async () => {
    draw();
    const table = await screen.findByRole('table', { name: /one line per run/ });
    fireEvent.click(within(table).getByRole('button', { name: /Whole trace/ }));
    const rerank = within(table)
      .getAllByRole('rowgroup')
      .find((g) => g.getAttribute('data-id')?.endsWith('›rerank'))!;
    expect(within(rerank).getByText('only in B')).toBeInTheDocument();
    expect(within(rerank).getByText('Not in this run')).toBeInTheDocument();
  });

  it('under the compare filters each run reads only its kept items', async () => {
    draw(['q2']);
    await screen.findByRole('table', { name: /one line per run/ });
    await waitFor(() => expect(http.post).toHaveBeenCalledTimes(2));
    expect(http.get).not.toHaveBeenCalled();
    const bodies = http.post.mock.calls.map((c) => c[1] as { run_id: string; item_ids: string[] });
    expect(bodies.map((b) => [b.run_id, b.item_ids])).toEqual([
      ['a', ['q2']],
      ['b', ['q2']],
    ]);
    expect(screen.getByText(/Only the traces of the 1 filtered item\./)).toBeInTheDocument();
  });
});
