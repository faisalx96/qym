/** Round 27 (D5b): the run header's Compare menu, its disabled reasons and its two pickers. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunRow } from '@/api/dashboardTypes';

const runRow = (id: string, status: string, extra: Partial<RunRow> = {}) =>
  ({
    run_id: id,
    run_name: id,
    external_run_id: id,
    status,
    started_at: '2026-11-01T10:00:00Z',
    timestamp: '2026-11-01T10:00:00Z',
    origin: 'local',
    model_name: 'model-a',
    owner: { id: 'u1', display_name: 'Dev User', email: 'dev@local' },
    metric_averages: { accuracy: 0.8 },
    metric_specs: {},
    metrics: ['accuracy'],
    total_items: 12,
    progress_completed: 12,
    success_count: 12,
    ...extra,
  }) as unknown as RunRow;

let sameRows: RunRow[] = [];
let projectTotal = 1;
vi.mock('@/api/dashboard', () => ({
  useModelIndex: () => null,
  useRunsPage: (body: { filters: { tasks?: string[] }; limit?: number }) => {
    const same = !!body.filters.tasks?.length;
    const rows = same ? sameRows : sameRows.slice(0, body.limit);
    // total_runs counts the rows that match the filters; total_count is the whole project (99 here, never shown)
    return {
      data: same
        ? { rows, total_runs: rows.length, total_count: 99, has_more: false, offset: 0, limit: 50 }
        : {
            rows: rows.slice(0, 1),
            total_runs: projectTotal,
            total_count: 99,
            has_more: false,
            offset: 0,
            limit: 1,
          },
      isLoading: false,
      isError: false,
    };
  },
}));

const passes = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    pass_number: i + 1,
    status: 'completed',
    metric_means: { accuracy: 0.5 + i / 100 },
    items_total: 12,
    completed_count: 12,
    error_count: 0,
    avg_latency_ms: 1000,
    median_latency_ms: 900,
  }));
let passList = passes(3);
vi.mock('@/api/runs', () => ({
  usePassesQuery: () => ({ data: { passes: passList }, isLoading: false, isError: false }),
}));

let samples = 3;
vi.mock('../../RunContext', () => ({
  useRunPage: () => ({
    model: {
      samples,
      metricNames: ['accuracy'],
      metricTypes: { accuracy: 'score' },
      metricDirections: { accuracy: 'maximize' },
    },
    api: { selectedMetric: 'accuracy' },
  }),
}));

import { CompareMenu } from '../CompareMenu';
import type { Run } from '../../types';

const ME = 'me-run';
const run = {
  run_id: ME,
  run_name: 'seed-json-a2',
  external_run_id: 'seed-json-a2',
  task_name: 'seed_sql_json',
  dataset_name: 'seed-sql-json-set',
  status: 'COMPLETED',
  started_at: '2026-11-02T10:00:00Z',
  samples: 3,
  project: { slug: 'p' },
} as unknown as Run;

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname + loc.search}</output>;
}

function show(r: Run = run) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/projects/p/runs/me-run']}>
        <Routes>
          <Route path="/projects/p/runs/me-run" element={<CompareMenu run={r} slug="p" />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const user = () => userEvent.setup();
async function openMenu(u = user()) {
  await u.click(screen.getByRole('button', { name: /Compare/ }));
  return u;
}

beforeEach(() => {
  sameRows = [
    runRow(ME, 'COMPLETED', { started_at: '2026-11-02T10:00:00Z', timestamp: '2026-11-02T10:00:00Z' }),
    runRow('a1', 'COMPLETED'),
    runRow('live', 'RUNNING', { progress_completed: 0, success_count: 0 }),
    runRow('broken', 'FAILED', { progress_completed: 0, success_count: 0, total_items: 40 }),
  ];
  projectTotal = sameRows.length;
  passList = passes(3);
  samples = 3;
});

describe('Compare menu', () => {
  it('opens three entries, each with what it opens on its second line', async () => {
    show();
    await openMenu();
    const items = screen.getAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual([
      'With the reference runa1 · the previous run of this task and dataset',
      'Passes of this runPick 2 or more of the 3 passes',
      'Other runs3 other runs of seed_sql_json on seed-sql-json-set',
    ]);
  });

  it('the reference entry opens the compare at once, the reference as the baseline', async () => {
    show();
    const u = await openMenu();
    await u.click(screen.getByRole('menuitem', { name: /With the reference run/ }));
    const where = new URL(`http://x${screen.getByTestId('where').textContent}`);
    expect(where.pathname).toBe('/projects/p/compare');
    expect(where.searchParams.getAll('runs')).toEqual(['a1', ME]);
    expect(where.searchParams.get('baseline')).toBe('a1');
    expect(where.searchParams.get('reference')).toBe('previous:a1');
  });

  it('keeps an entry that cannot apply, disabled, and says why once', async () => {
    sameRows = [runRow(ME, 'COMPLETED')];
    projectTotal = 1;
    samples = 1;
    show({ ...run, samples: 1 } as Run);
    await openMenu();
    const items = screen.getAllByRole('menuitem');
    expect(items.map((i) => i.getAttribute('aria-disabled'))).toEqual(['true', 'true', 'true']);
    const reason = 'No approved, official or earlier finished run of this task and dataset';
    expect(screen.getAllByText(reason)).toHaveLength(1);
    expect(screen.getByText('This run has one pass')).toBeInTheDocument();
    expect(screen.getByText('No other run in this project')).toBeInTheDocument();
  });
});

describe('pass picker', () => {
  it('needs 2 passes, then opens the compare with the first ticked pass as the baseline', async () => {
    show();
    const u = await openMenu();
    await u.click(screen.getByRole('menuitem', { name: /Passes of this run/ }));
    const dialog = screen.getByRole('dialog', { name: 'Compare passes of this run' });
    expect(within(dialog).getByTestId('pass-picker-compare')).toBeDisabled();
    await u.click(within(dialog).getByRole('checkbox', { name: 'Pass 3' }));
    await u.click(within(dialog).getByRole('checkbox', { name: 'Pass 2' }));
    // the disabled reason wrapper is gone: a new button node
    const commit = within(dialog).getByTestId('pass-picker-compare');
    expect(commit).toHaveTextContent('Compare 2 passes');
    await u.click(commit);
    const where = new URL(`http://x${screen.getByTestId('where').textContent}`);
    expect(where.searchParams.getAll('runs')).toEqual([`${ME}::pass2`, `${ME}::pass3`]);
    expect(where.searchParams.get('baseline')).toBe(`${ME}::pass2`);
  });

  it('on 50 passes, selects the first 20 and stops there, and says the limit', async () => {
    passList = passes(50);
    samples = 50;
    show({ ...run, samples: 50 } as Run);
    const u = await openMenu();
    await u.click(screen.getByRole('menuitem', { name: /Passes of this run/ }));
    const dialog = screen.getByRole('dialog', { name: 'Compare passes of this run' });
    await u.click(within(dialog).getByRole('button', { name: 'Select the first 20' }));
    expect(within(dialog).getByTestId('pass-picker-count')).toHaveTextContent(
      '20 of 50 passes ticked. The compare view shows at most 20 passes.',
    );
    expect(within(dialog).getByRole('checkbox', { name: 'Pass 20' })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Pass 21' })).toBeDisabled();
    await u.click(within(dialog).getByRole('button', { name: 'Clear' }));
    expect(within(dialog).getByTestId('pass-picker-count')).toHaveTextContent('0 of 50 passes ticked');
  });
});

describe('run picker', () => {
  it('locks this run as the baseline; a running run says why it is off; a failed run with items can be ticked', async () => {
    show();
    const u = await openMenu();
    await u.click(screen.getByRole('menuitem', { name: /Other runs/ }));
    const dialog = screen.getByRole('dialog', { name: 'Compare with other runs' });
    // this run (its row in the list is named by its id in this fixture)
    expect(within(dialog).getByRole('checkbox', { name: ME })).toBeDisabled();
    expect(within(dialog).getByRole('checkbox', { name: ME })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'live' })).toBeDisabled();
    expect(within(dialog).getAllByText('Still running: no item has finished yet')).toHaveLength(1);
    expect(within(dialog).getByRole('checkbox', { name: 'broken' })).not.toBeDisabled();
    expect(within(dialog).getByTestId('run-picker-compare')).toBeDisabled();
    await u.click(within(dialog).getByRole('checkbox', { name: 'broken' }));
    const commit = within(dialog).getByTestId('run-picker-compare');
    expect(commit).toHaveTextContent('Compare 2 runs');
    await u.click(commit);
    const where = new URL(`http://x${screen.getByTestId('where').textContent}`);
    expect(where.searchParams.getAll('runs')).toEqual([ME, 'broken']);
    expect(where.searchParams.get('baseline')).toBe(ME);
  });
});
