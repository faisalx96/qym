import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { project, refusal, response } from '@/features/performance/__tests__/areaHarness';
import { isUploadError, readQuestionFile } from '@/features/performance/lib/upload';
import { ProjectContext } from '@/features/shell/ProjectContext';
import type { Setup } from '../../types';
import { VizNewRunPage } from '../../VizNewRunPage';
import { VizEnvironmentsPage } from '../../VizEnvironmentsPage';
import { WorkerStrip } from '../shared';
import { matchColumns, pastedQuestions, questionItems } from './questions';
import { estimate, initialDraft, problemsOf, versionsOf } from './run';

const version = {
  id: 'published',
  version: '1',
  status: 'published' as const,
  questions: 4,
  updated_at: '2026-12-01T12:00:00Z',
  updated_by: null,
  note: '',
};
const setup: Setup = {
  worker: {
    name: 'Worker',
    state: 'connected',
    doing: 'Ready',
    last_contact_at: null,
    worker_version: null,
    chart_package_version: null,
    recorded_questions: 2,
    settings_version: 1,
    models: [],
    key: { id: 'worker', name: 'Worker', hint: '' },
    key_mismatch: false,
    api_keys: [],
    can_change_key: false,
  },
  environments: [
    {
      kind: 'chat',
      id: 'live',
      name: 'Production',
      address: 'https://production.example',
      is_production: true,
      sign_in: 'ok',
      busy: null,
    },
  ],
  datasets: [
    {
      id: 'sales',
      name: 'Sales',
      versions: [{ ...version, id: 'draft', version: '2', status: 'draft' }, version],
    },
  ],
  settings: {
    version: 1,
    judge_ready: true,
    models: ['first'],
    readings: 3,
    asks: 3,
    judge_parallel: 2,
    ask_parallel: 1,
    ask_pause_s: 0,
  },
  speed: { measured: true, seconds_per_ask: 5, seconds_per_reading: 2 },
  active_run: null,
  busy: false,
  can: { start: true, start_production: true },
};

const client = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});
afterEach(() => client.clear());

function page(environment = false) {
  render(
    <QueryClientProvider client={client}>
      <ProjectContext.Provider value={project(environment ? 'viewer' : 'manager')}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={environment ? <VizEnvironmentsPage /> : <VizNewRunPage />} />
            <Route path="/projects/demo/viz-agent/runs/started" element={<span>Run opened</span>} />
          </Routes>
        </MemoryRouter>
      </ProjectContext.Provider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

it('maps columns and pasted lines into dataset input and optional chart metadata', () => {
  const data = readQuestionFile(
    'questions.tsv',
    'Prompt\tChart asked\tGroup\tMust show\tNote\nSales?\tbar\tEast\tYear;Sales\tLocal',
  );
  if (isUploadError(data)) throw new Error(data.error);
  expect(questionItems(data.rows, { ...matchColumns(data), question: 'Prompt' })).toMatchObject([
    {
      input: 'Sales?',
      metadata: { chart_asked: 'bar', group: 'East', must_show: ['Year', 'Sales'], note: 'Local' },
    },
  ]);
  const rows = pastedQuestions(' One?\tline\r\n\nTwo?\n');
  expect(questionItems(rows, { question: 'question', chart_asked: 'chart_asked' })).toMatchObject([
    { input: 'One?', metadata: { chart_asked: 'line' } },
    { input: 'Two?', metadata: {} },
  ]);
});

it('uses the primary input for rows with and without a nested follow-up', () => {
  const data = readQuestionFile(
    'set.json',
    JSON.stringify([
      { input: 'Sales?', followUpQuestions: [{ question: 'And by year?' }] },
      { input: 'Costs?' },
    ]),
  );
  if (isUploadError(data)) throw new Error(data.error);
  expect(questionItems(data.rows, matchColumns(data)).map((item) => item.input)).toEqual([
    'Sales?',
    'Costs?',
  ]);
});

it('reads a single JSONL question with a list of required labels as one record', async () => {
  vi.stubGlobal('fetch', async () => response(setup));
  const user = page();
  await user.click(await screen.findByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: /Upload a file/ }));
  const dialog = within(await screen.findByRole('dialog'));
  const file = new File(
    [JSON.stringify({ question: 'Sales?', must_show: ['Year', 'Total'] })],
    'sales.jsonl',
  );
  await user.upload(dialog.getByLabelText('Question file'), file);
  expect(await dialog.findByText('1 question will be published in Datasets.')).toBeVisible();
  expect(dialog.getByText('Year, Total')).toBeVisible();
  expect(dialog.getByRole('button', { name: 'Save and use for this run' })).toBeEnabled();
});

it('keeps asks separate from readings and blocks production, active runs and missing connections', () => {
  const draft = initialDraft(setup);
  expect(estimate(setup, draft, 4, false)).toEqual({ charts: 24, asking: 60, judging: 72, total: 132 });
  expect(estimate(setup, { ...draft, asks: 1, judge: false }, 4, true)).toEqual({
    charts: 8,
    asking: 0,
    judging: 0,
    total: 0,
  });
  const blocked = {
    ...setup,
    can: { start: true, start_production: false },
    active_run: { id: 'busy', number: 3 },
    settings: { ...setup.settings, judge_ready: false },
  };
  expect(problemsOf(blocked, draft, setup.environments[0], versionsOf(setup)[0]).map((p) => p.fix)).toEqual([
    'Run',
    'Environment',
    'Questions',
    'Judge',
  ]);
});

it('times parallel asks in batches with a pause only between batches', () => {
  const draft = initialDraft(setup);
  const parallel = { ...setup, settings: { ...setup.settings, ask_parallel: 10, ask_pause_s: 0.5 } };
  expect(estimate(parallel, draft, 4, false)).toEqual({ charts: 24, asking: 10.5, judging: 72, total: 82.5 });
  expect(estimate(parallel, draft, 4, true).asking).toBe(0);
  expect(estimate(parallel, draft, 0, false).asking).toBe(0);
  const older = structuredClone(setup);
  Reflect.deleteProperty(older.settings, 'ask_parallel');
  Reflect.deleteProperty(older.settings, 'ask_pause_s');
  expect(estimate(older, draft, 4, false).asking).toBe(60);
});

it('blocks Start without linking to an active run the person cannot open', async () => {
  vi.stubGlobal('fetch', async () => response({ ...setup, busy: true }));
  const user = page();
  await user.click(await screen.findByRole('button', { name: 'Skip to review' }));
  const review = within(screen.getByRole('region', { name: 'Review and start' }));
  expect(review.getByText('Another run is active in this project.')).toBeVisible();
  expect(review.queryByRole('link')).toBeNull();
  expect(screen.getByRole('button', { name: 'Start run' })).toBeDisabled();
});

it('requires a model only for judged runs and links to Settings on review', async () => {
  const empty = { ...setup, settings: { ...setup.settings, models: [] } };
  vi.stubGlobal('fetch', async () => response(empty));
  const user = page();
  await user.click(await screen.findByRole('button', { name: 'Skip to review' }));
  const review = within(screen.getByRole('region', { name: 'Review and start' }));
  expect(review.getByText(/Add a judge model name/)).toBeVisible();
  expect(review.getByRole('link', { name: 'Settings' })).toHaveAttribute(
    'href',
    '/projects/demo/viz-agent/settings',
  );
  expect(screen.getByRole('button', { name: 'Start run' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Back' }));
  await user.click(screen.getByRole('radio', { name: /No judge/ }));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(screen.getByRole('button', { name: 'Start run' })).toBeEnabled();
});

it('distinguishes worker keys with the same name by their supplied hints', async () => {
  const user = userEvent.setup();
  const keys = ['first', 'second'].map((hint) => ({ id: hint, name: 'default', hint }));
  render(
    <QueryClientProvider client={client}>
      <WorkerStrip
        slug="demo"
        worker={{ ...setup.worker, key: null, can_change_key: true, api_keys: keys }}
      />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole('button', { name: /Worker key/ }));
  expect(await screen.findByRole('option', { name: 'default · first' })).toBeVisible();
  expect(screen.getByRole('option', { name: 'default · second' })).toBeVisible();
});

it('uses the published version and waits for the production name before starting', async () => {
  const start = vi.fn();
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    if (init.method !== 'POST') return response(setup);
    start(JSON.parse(String(init.body)));
    return response({ id: 'started' }, 201);
  });
  const user = page();
  await user.click(await screen.findByRole('button', { name: 'Continue' }));
  expect(screen.getByRole('radio', { name: /Sales v2/ })).toBeDisabled();
  expect(screen.getByRole('radio', { name: /Sales v1/ })).toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Skip to review' }));
  await user.click(screen.getByRole('button', { name: 'Start run' }));
  const dialog = within(await screen.findByRole('alertdialog'));
  expect(dialog.getByRole('button', { name: 'Start run' })).toBeDisabled();
  expect(start).not.toHaveBeenCalled();
  await user.type(dialog.getByRole('textbox'), 'Production');
  await user.click(dialog.getByRole('button', { name: 'Start run' }));
  expect(await screen.findByText('Run opened')).toBeVisible();
  expect(start).toHaveBeenCalledWith({
    environment_kind: 'chat',
    target_id: 'live',
    dataset_version_id: 'published',
    asks: 3,
    judge: true,
    readings: 3,
    confirm_production: true,
  });
});

it('publishes pasted questions in Datasets and selects the returned version', async () => {
  const saved = { id: 'new', name: 'Trend', versions: [{ ...version, id: 'new-version', questions: 2 }] };
  const uploads: FormData[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (String(url).endsWith('/v1/datasets:upload') && init.body instanceof FormData) {
      uploads.push(init.body);
      return response({ dataset: saved, version: saved.versions[0] }, 201);
    }
    return response(uploads.length ? { ...setup, datasets: [...setup.datasets, saved] } : setup);
  });
  const user = page();
  await user.click(await screen.findByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: /Write questions/ }));
  const dialog = within(await screen.findByRole('dialog'));
  await user.click(dialog.getByRole('textbox', { name: 'Question 1' }));
  await user.paste('Sales?\tline\nTotals?\tbar');
  expect(dialog.getByRole('textbox', { name: 'Chart asked 2' })).toHaveValue('bar');
  await user.type(dialog.getByRole('textbox', { name: /Dataset name/ }), 'Trend');
  await user.click(dialog.getByRole('button', { name: 'Save and use for this run' }));
  expect(await screen.findByRole('radio', { name: /Trend v1/ })).toBeChecked();
  expect(uploads).toHaveLength(1);
  expect(Object.fromEntries(uploads[0]!)).toMatchObject({
    name: 'Trend',
    create_only: 'true',
    publish: 'true',
    format: 'jsonl',
  });
});

it('links back to question selection if a version becomes unavailable during review', async () => {
  const environments = setup.environments.map((env) => ({ ...env, is_production: false }));
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) =>
    init.method === 'POST'
      ? refusal(409, 'dataset_not_published', 'Choose a published project dataset.')
      : response({ ...setup, environments }),
  );
  const user = page();
  await user.click(await screen.findByRole('button', { name: 'Skip to review' }));
  await user.click(screen.getByRole('button', { name: 'Start run' }));
  const review = within(screen.getByRole('region', { name: 'Review and start' }));
  await user.click(await review.findByRole('button', { name: 'Questions' }));
  expect(screen.getByRole('radio', { name: /Sales v1/ })).toBeChecked();
});

it('shows viewers only open chat targets and the available recorded answers', async () => {
  const target = {
    id: 'chat',
    name: 'Sandbox',
    kind: 'chat',
    base_url: 'https://chat.example',
    tokens: [],
    sign_in_ready: false,
  };
  vi.stubGlobal('fetch', async (url: string) =>
    response(
      String(url).endsWith('/worker')
        ? setup.worker
        : {
            targets: [
              target,
              { ...target, id: 'archived', name: 'Archived', archived_at: '2026-12-01' },
              { ...target, id: 'other', name: 'Other target', kind: 'estishraf_platform' },
            ],
            can_manage: false,
            encryption_ready: true,
          },
    ),
  );
  page(true);
  expect(await screen.findByText('Recorded answers')).toBeVisible();
  expect(screen.getByText('Sandbox')).toBeVisible();
  expect(screen.queryByText(/Archived|Other target/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Add environment|Edit|Sign in/ })).not.toBeInTheDocument();
});
