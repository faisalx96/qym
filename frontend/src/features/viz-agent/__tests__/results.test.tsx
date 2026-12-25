import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectContext, type ProjectValue } from '@/features/shell/ProjectContext';
import { VizQuestionPage } from '../VizQuestionPage';
import { VizRunPage } from '../VizRunPage';
import { VizComparePage } from '../VizComparePage';
import { vizRunActive } from '@/api/vizAgent';
import { AnswerLinks } from '../components/AnswerLinks';
import { defaultChartView } from '../results';

const tool = { key: 'new', name: 'New charts', version: '2', label: 'New charts 2' };
const run = {
  id: 'first',
  number: 1,
  settings_version: 1,
  token_needed: null,
  status: 'finished',
  tools: [tool],
  dataset: { name: 'Set', version: '1' },
  environment: { name: 'Test' },
  questions_total: 3,
  asks: 3,
  judge: { enabled: true, readings: 3 },
  steady: [],
  people: { reviewed: 0, agree: 0 },
  can: { review: true, stop: false },
};
const side = {
  tool,
  asks: 3,
  steady: 'changed',
  state: 'good',
  score: 90,
  types: [
    { key: 'line', label: 'Line', count: 2 },
    { key: 'bar', label: 'Bars', count: 1 },
  ],
  scores: [90, 85, 95],
  charts: [90, 85, 95].map((score, i) => ({
    id: String(i),
    score,
    ask: i + 1,
    delivered: true,
    state: i === 1 ? 'problems' : 'good',
    checks: [],
    marks: [
      { n: 1, box: { x: 0.1, y: 0.25, w: 0.2, h: 0.3 }, text: 'Cut label', severity: 'error' },
      { n: 2, box: null, text: 'Text too small', severity: 'warning' },
    ],
    picture: i === 1 ? null : { url: `/api/charts/${i}/picture?v=1`, width: 200, height: 100 },
    type: { label: i === 2 ? 'Bars' : 'Line' },
    judge: {
      state: i === 1 ? 'problems' : 'good',
      model: 'test',
      readings: [],
      agree: { same: 2, total: 3 },
      items: [],
      faults: [],
    },
  })),
};
const question = {
  run,
  revision: 'original',
  key: 'one',
  question: 'كم عدد المدن؟',
  sides: [side],
  result: { kind: 'single', state: 'good', reason: 'Label cut short.' },
  neighbours: { position: 1, total: 3, previous: null, next: 'two' },
  people: {
    mine: null,
    all: [{ user: { id: '2', name: 'Sam' }, agree: true, reason: 'Easy to read.', updated_at: '2026-01-01' }],
  },
};

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
afterEach(() => {
  client.clear();
  vi.unstubAllGlobals();
});

function setup(
  path: string,
  respond: (url: URL, init: RequestInit) => unknown,
  access: 'member' | 'viewer' | 'archived' = 'member',
) {
  const fetch = vi.fn(async (input: string, init: RequestInit = {}) => {
    const result = respond(new URL(input, 'http://localhost'), init);
    return result instanceof Response ? result : Response.json(result);
  });
  vi.stubGlobal('fetch', fetch);
  const context = {
    slug: 'demo',
    project: { name: 'Demo' },
    readOnly: access !== 'member',
    viewer: access === 'viewer',
    archived: access === 'archived',
  } as ProjectValue;
  render(
    <QueryClientProvider client={client}>
      <ProjectContext.Provider value={context}>
        <MemoryRouter initialEntries={[`/projects/demo/viz-agent/${path}`]}>
          <Routes>
            <Route path="/projects/demo/viz-agent/runs/:runId" element={<VizRunPage />} />
            <Route path="/projects/demo/viz-agent/runs/:runId/questions/:key" element={<VizQuestionPage />} />
            <Route path="/projects/demo/viz-agent/compare" element={<VizComparePage />} />
          </Routes>
        </MemoryRouter>
      </ProjectContext.Provider>
    </QueryClientProvider>,
  );
  return { fetch, user: userEvent.setup() };
}

it('opens the checked picture for marks or problems and the live chart otherwise', () => {
  const clear = { marks: [], failure: null, state: 'good' as const };
  const mark = { n: 1, kind: 'text', text: 'Cut label', severity: 'error' as const, box: null };
  expect(defaultChartView(clear)).toBe('live');
  expect(defaultChartView({ ...clear, marks: [mark] })).toBe('picture');
  expect(defaultChartView({ ...clear, state: 'problems' })).toBe('picture');
  expect(defaultChartView({ ...clear, state: 'wrong' })).toBe('picture');
});

it('only links to HTTP and HTTPS answers', () => {
  const links = { chat_url: 'https://chat.test/one', trace_url: 'http://trace.test/two' };
  const { rerender } = render(<AnswerLinks links={links} />);
  expect(screen.getByRole('link', { name: 'Open in Insightor' })).toHaveAttribute('href', links.chat_url);
  expect(screen.getByRole('link', { name: 'Open in Langfuse' })).toHaveAttribute('href', links.trace_url);
  rerender(<AnswerLinks links={{ chat_url: 'javascript:alert(1)', trace_url: 'data:text/html,test' }} />);
  expect(screen.queryAllByRole('link')).toHaveLength(0);
});

it('keeps the question result separate from a reading, changes asks and hides only the picture marks', async () => {
  const { user } = setup('runs/1/questions/one?steady=not&type=line', () => question, 'viewer');
  expect(
    await screen.findByText('Asked 3 times: line twice, bars once. The chart type is not steady.'),
  ).toBeVisible();
  expect(
    screen.getByText('Score 90: the average of 90, 85 and 95. Good, because at least 2 of 3 are good.'),
  ).toBeVisible();
  expect(screen.queryByText('Has problems')).toBeNull();
  expect(screen.getByRole('link', { name: 'Next' })).toHaveAttribute(
    'href',
    '/projects/demo/viz-agent/runs/1/questions/two?steady=not&type=line',
  );
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  expect(screen.getByText('Sam')).toBeVisible();
  const picture = screen.getByRole('img', { name: 'Chart for ask 1' }).parentElement!;
  expect(picture.querySelector('[style*="width: 20%"]')).toBeTruthy();
  await user.click(screen.getByRole('switch'));
  expect(picture.querySelector('[style*="width: 20%"]')).toBeNull();
  expect(screen.getByText('Text too small')).toBeVisible();
  await user.click(screen.getByRole('button', { name: /Ask 2/ }));
  expect(screen.getByText('Has problems')).toBeVisible();
  expect(screen.getByText('No picture available')).toBeVisible();
});

it('warns for a measured deduction even above the pass threshold and passes only a clean check', async () => {
  const charts = [
    {
      ...side.charts[0],
      marks: [{ n: 1, kind: 'shortened', severity: 'warning', text: 'Shortened label', box: null }],
      checks: [
        { key: 'drawing', ok: true, text: '1 label is shortened.' },
        { key: 'numbers', ok: true, text: 'All points match.' },
      ],
    },
    {
      ...side.charts[1],
      marks: [],
      checks: [
        { key: 'drawing', ok: true, text: 'The labels fit the picture.' },
        { key: 'numbers', ok: false, text: 'One point differs.' },
      ],
    },
  ];
  const { user } = setup('runs/1/questions/one', () => ({ ...question, sides: [{ ...side, charts }] }));
  const badge = (text: string, label: string) =>
    within(screen.getByText(text).parentElement!).getByText(label);
  await screen.findByText('Checked by code');
  expect(badge('1 label is shortened.', 'Check')).toHaveAttribute('data-tone', 'warning');
  expect(badge('All points match.', 'Pass')).toHaveAttribute('data-tone', 'success');
  await user.click(screen.getByRole('button', { name: /Ask 2/ }));
  expect(badge('The labels fit the picture.', 'Pass')).toHaveAttribute('data-tone', 'success');
  expect(badge('One point differs.', 'Check')).toHaveAttribute('data-tone', 'warning');
});

it('reloads a replaced picture and thumbnail even when the first image failed', async () => {
  let url = '/api/charts/0/picture?v=1';
  setup('runs/1/questions/one', () => ({
    ...question,
    sides: [
      {
        ...side,
        charts: side.charts.map((chart, i) => (i ? chart : { ...chart, picture: { ...chart.picture, url } })),
      },
    ],
  }));
  const picture = await screen.findByRole('img', { name: 'Chart for ask 1' });
  expect(picture).toHaveAttribute('src', url);
  fireEvent.error(picture);
  expect(screen.getByText('No picture available')).toBeVisible();
  url = '/api/charts/0/picture?v=2';
  await client.invalidateQueries();
  expect(await screen.findByRole('img', { name: 'Chart for ask 1' })).toHaveAttribute('src', url);
  expect(screen.getByRole('button', { name: /Ask 1/ }).querySelector('img')).toHaveAttribute('src', url);
});

it('keeps the review form off until all charts are in', async () => {
  let complete = false;
  setup('runs/1/questions/one', () => ({ ...question, complete }));
  const message = 'You can review when all charts are in.';
  expect(await screen.findByRole('button', { name: 'Agree' })).toHaveAccessibleDescription(message);
  for (const name of ['Agree', 'Disagree', 'Save'])
    expect(screen.getByRole('button', { name })).toBeDisabled();
  expect(screen.getByRole('textbox')).toBeDisabled();
  complete = true;
  await client.invalidateQueries();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Agree' })).toBeEnabled());
  expect(screen.queryByText(message)).toBeNull();
});

it('saves a named review for the current question only', async () => {
  const { user, fetch } = setup('runs/1/questions/one', () => question);
  await user.click(await screen.findByRole('button', { name: 'Disagree' }));
  await user.type(screen.getByRole('textbox'), 'Wrong scale');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      '/api/projects/demo/viz-agent/runs/first/questions/one/review',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ agree: false, reason: 'Wrong scale', revision: question.revision }),
      }),
    ),
  );
});

it.each(['PUT', 'DELETE'])(
  'reloads a changed question after %s and keeps the draft for retry',
  async (method) => {
    const message = 'The charts changed. Read them again.';
    const revisions: string[] = [];
    const { user } = setup('runs/first/questions/one', (_url, init) => {
      if (init.method === method) {
        revisions.push(JSON.parse(String(init.body)).revision);
        if (revisions.length === 1)
          return Response.json({ error: { code: 'question_changed', message } }, { status: 409 });
        return {};
      }
      return {
        ...question,
        revision: revisions.length ? 'replaced' : question.revision,
        people: { mine: { agree: false, reason: '' }, all: [] },
      };
    });
    const name = method === 'PUT' ? 'Save' : 'Remove my answer';
    await user.type(await screen.findByRole('textbox'), 'Check the scale');
    await user.click(screen.getByRole('button', { name }));
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.getByRole('textbox')).toHaveValue('Check the scale');
    await user.click(screen.getByRole('button', { name }));
    await waitFor(() => expect(revisions).toEqual(['original', 'replaced']));
  },
);

it('keeps partial results and combines a fault click with the address filters, resetting the page', async () => {
  const { user, fetch } = setup('runs/1?type=line&steady=not&page=2', (url) =>
    url.pathname.endsWith('/questions')
      ? {
          total: 26,
          total_all: 30,
          types: side.types,
          not_steady: 1,
          items: [{ ...question, people: { mine: null, agree: 0, disagree: 0 } }],
          result: {
            kind: 'single',
            tool,
            total: 26,
            counts: { good: 25, problems: 1, wrong: 0, not_judged: 0 },
          },
          faults: [{ key: 'cut', label: 'Labels cut off', counts: { new: 1 } }],
        }
      : { ...run, status: 'stopped' },
  );
  expect(await screen.findByText(question.question)).toHaveAttribute('dir', 'auto');
  expect(screen.getByRole('link', { name: 'v1' })).toHaveAttribute(
    'href',
    '/projects/demo/viz-agent/settings?version=1&run=1',
  );
  await user.click(screen.getByRole('button', { name: /Labels cut off/ }));
  await waitFor(() =>
    expect(
      fetch.mock.calls.some(([path]) => {
        const params = new URL(path, 'http://localhost').searchParams;
        return (
          params.get('fault') === 'cut' &&
          params.get('type') === 'line' &&
          params.get('steady') === 'not' &&
          params.get('page') === '1'
        );
      }),
    ).toBe(true),
  );
});

it('allows clearing unavailable filters after a refused request or an empty result', async () => {
  const { user, fetch } = setup('runs/1?type=stale&fault=overlap&q=cities&page=4', (url) => {
    if (!url.pathname.endsWith('/questions')) return run;
    if (url.searchParams.has('type'))
      return Response.json(
        { error: { code: 'invalid_filter', message: 'Unknown value for type.' } },
        { status: 422 },
      );
    return { total: 0, total_all: 3, types: [], items: [], result: null, faults: [], not_steady: 0 };
  });
  await user.click(await screen.findByRole('button', { name: /Chart type · stale/ }));
  expect(await screen.findByText('No questions match')).toBeVisible();
  await user.click(screen.getByRole('button', { name: /Fault · overlap/ }));
  await waitFor(() => {
    const url = new URL(fetch.mock.calls.at(-1)![0], 'http://localhost');
    expect(Object.fromEntries(url.searchParams)).toEqual({ q: 'cities', page: '1', page_size: '25' });
  });
});

it('lets a cached question recover when discovering a second tool invalidates its result filter', async () => {
  let discovered = false;
  const { user, fetch } = setup('runs/first/questions/one?result=good&q=cities&page=2', (url) => {
    if (discovered && url.searchParams.has('result'))
      return Response.json(
        { error: { code: 'invalid_filter', message: 'Unknown result.' } },
        { status: 422 },
      );
    return { ...question, question: discovered ? 'Updated question' : question.question };
  });
  expect(await screen.findByText(question.question)).toBeVisible();
  discovered = true;
  await client.invalidateQueries();
  await user.click(await screen.findByRole('button', { name: /Result · good/ }));
  expect(await screen.findByText('Updated question')).toBeVisible();
  const url = new URL(fetch.mock.calls.at(-1)![0], 'http://localhost');
  expect(Object.fromEntries(url.searchParams)).toEqual({ q: 'cities', page: '1', page_size: '25' });
});

it('shows chart progress before the first question finishes and keeps the reason on both pages', async () => {
  const active = {
    ...run,
    status: 'running',
    progress: { questions_done: 0, charts_done: 2, charts_total: 8, step: 'Reading', warnings: [] },
  };
  const result = { kind: 'single', state: 'not_judged', reason: 'Not all charts are in yet.' };
  const { user } = setup('runs/1', (url) => {
    if (url.pathname.endsWith('/one')) return { ...question, run: active, result };
    if (!url.pathname.endsWith('/questions')) return active;
    return {
      total: 1,
      total_all: 1,
      types: [],
      items: [{ ...question, result, people: { mine: null, agree: 0, disagree: 0 } }],
      result: null,
      faults: [],
      not_steady: 0,
    };
  });
  expect(await screen.findByText(result.reason)).toBeVisible();
  expect(document.querySelector('[style*="width: 25%"]')).toBeTruthy();
  await user.click(screen.getByText(question.question));
  expect(await screen.findByText('The chart')).toBeVisible();
  expect(screen.getByText(result.reason)).toBeVisible();
});

const waiting = {
  ...run,
  status: 'waiting_for_token',
  environment: { id: 'target', name: 'Test', is_production: false },
  progress: { questions_done: 0, charts_done: 0, charts_total: 6, warnings: [] },
};
const empty = { total: 0, total_all: 0, types: [], items: [], result: null, faults: [], not_steady: 0 };

it.each([
  ['running', 'None yet', 'Not reported', 'Waiting for the first result'],
  ['failed', 'None', 'Not used', 'No results'],
  ['stopped', 'None', 'Not used', 'No results'],
])('describes a %s run with no charts', async (status, charts, model, results) => {
  setup('runs/1', (url) => (url.pathname.endsWith('/questions') ? empty : { ...waiting, status, tools: [] }));
  expect(await screen.findByText(results)).toBeVisible();
  expect(screen.getByText(charts)).toBeVisible();
  expect(screen.getByText(model)).toBeVisible();
});

const failure = 'The environment could not finish the answer.';
const unanswered = {
  tool,
  state: 'not_judged',
  score: null,
  asks: 0,
  steady: null,
  types: [],
  says: failure,
};

it('shows the failure in the run row and keeps unanswered asks separate from a missing chart', async () => {
  const result = { kind: 'single', state: 'not_judged', reason: `Not judged. ${failure}` };
  const charts = side.charts.map(({ id, ask }) => ({
    id,
    ask,
    state: 'not_judged',
    delivered: false,
    score: null,
    failure: ask === 3 ? 'The request timed out.' : failure,
    picture: null,
    type: null,
    marks: [],
    judge: null,
  }));
  const { user } = setup('runs/1', (url) => {
    if (url.pathname.endsWith('/questions'))
      return {
        ...empty,
        total: 1,
        total_all: 1,
        items: [{ ...question, result, sides: [unanswered], people: { mine: null, agree: 0, disagree: 0 } }],
        result: { kind: 'single', tool, total: 1, counts: { good: 0, problems: 0, wrong: 0, not_judged: 1 } },
      };
    if (!url.pathname.endsWith('/one')) return run;
    return {
      ...question,
      result,
      sides: [{ ...unanswered, scores: [null, null, null], charts }],
    };
  });
  expect(await screen.findByText(result.reason)).toBeVisible();
  expect(screen.queryByText('No result yet')).toBeNull();
  await user.click(screen.getByText(question.question));
  expect(await screen.findByText('The chart')).toBeVisible();
  expect(screen.getAllByText(failure)).toHaveLength(2);
  expect(screen.queryByText(result.reason)).toBeNull();
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Agree' })).toBeNull();
  expect(screen.queryByText('What the judge said')).toBeNull();
  expect(screen.queryByText('No chart')).toBeNull();
  const third = screen.getByRole('button', { name: /Ask 3/ });
  expect(within(third).getByText('Not judged')).not.toHaveAttribute('data-tone', 'danger');
  await user.click(third);
  expect(screen.getByText('The request timed out.')).toBeVisible();
});

it('shows the unjudged side and reason in a comparison with no score difference', async () => {
  const result = {
    kind: 'pair',
    verdict: 'not_comparable',
    difference: null,
    reason: `Not compared. ${failure}`,
  };
  setup('compare?a=first:new&b=second:new', (url) =>
    url.pathname.endsWith('/options')
      ? []
      : {
          ...empty,
          total: 1,
          in_both: 1,
          only_a: 0,
          only_b: 0,
          settings_differ: [],
          a: { value: 'first:new', run, tool },
          b: { value: 'second:new', run: { ...run, id: 'second', number: 2 }, tool },
          counts: { a_better: 0, b_better: 0, both_good: 0, both_bad: 0, not_comparable: 1 },
          items: [
            {
              key: question.key,
              question: question.question,
              a: unanswered,
              b: side,
              result,
              data_changed: false,
            },
          ],
        },
  );
  expect(await screen.findByText(result.reason)).toBeVisible();
  expect(screen.getByText('Not judged')).toBeVisible();
  expect(screen.queryByText('No result yet')).toBeNull();
});

it.each([
  ['refresh_token', 'access_token', 'Access token', 'Refresh token'],
  ['access_token', 'refresh_token', 'Refresh token', 'Access token'],
])('saves the awaited %s last and retries only that write', async (awaited, first, saved, retry) => {
  const writes: string[] = [];
  const { user } = setup('runs/1', (url, init) => {
    if (url.pathname.endsWith('/questions')) return empty;
    if (url.pathname.endsWith('/targets'))
      return { targets: [{ id: 'target', tokens: [{ name: 'refresh_token' }, { name: 'access_token' }] }] };
    if (init.method === 'PUT') {
      writes.push(url.pathname.split('/').at(-1)!);
      return writes.length === 2 ? Response.json({}, { status: 409 }) : {};
    }
    return { ...waiting, token_needed: awaited };
  });
  await user.type(await screen.findByLabelText('Refresh token'), 'one');
  await user.type(screen.getByLabelText('Access token'), 'two');
  const submit = screen.getByRole('button', { name: 'Use these tokens and carry on' });
  await user.click(submit);
  expect(await screen.findByText(new RegExp(`${saved} saved`))).toBeVisible();
  expect(writes).toEqual([first, awaited]);
  expect(screen.getByLabelText(saved)).toBeDisabled();
  await user.type(screen.getByLabelText(retry), 'again');
  await user.click(submit);
  expect(await screen.findByText(/Tokens saved/)).toBeVisible();
  expect(writes).toEqual([first, awaited, awaited]);
});

it('lets a member confirm Stop in an archived project without enabling sign-in', async () => {
  const { user, fetch } = setup(
    'runs/1',
    (url) =>
      url.pathname.endsWith('/questions') ? empty : { ...waiting, can: { stop: true, review: false } },
    'archived',
  );
  await user.click(await screen.findByRole('button', { name: 'Stop run' }));
  expect(screen.queryByLabelText('Access token')).toBeNull();
  const confirm = within(await screen.findByRole('alertdialog'));
  await user.click(confirm.getByRole('button', { name: 'Stop run' }));
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      '/api/projects/demo/viz-agent/runs/first/stop',
      expect.objectContaining({ method: 'POST' }),
    ),
  );
});

it('keeps old before new when defaulting to two tools from the same run', async () => {
  const options = ['old', 'new'].map((key) => ({
    tool: { ...tool, key, label: key },
    run_id: run.id,
    number: run.number,
    value: `${run.id}:${key}`,
  }));
  const { fetch } = setup('compare', (url) =>
    url.pathname.endsWith('/options')
      ? options
      : { a: options[0], b: options[1], in_both: 0, only_a: 1, only_b: 1, settings_differ: [] },
  );
  await screen.findByText('No shared questions');
  const params = new URL(fetch.mock.calls.at(-1)![0], 'http://localhost').searchParams;
  expect(params.get('a')).toBe('first:old');
  expect(params.get('b')).toBe('first:new');
});

it('compares a linked partial run with the only other choice and reports no shared questions', async () => {
  const sides = ['first', 'second'].map((id) => ({ run, tool, run_id: id, number: 1, value: `${id}:new` }));
  setup('compare?b=second:new', (url) =>
    url.pathname.endsWith('/options')
      ? [sides[0]]
      : {
          a: sides[0],
          b: sides[1],
          in_both: 0,
          only_a: 2,
          only_b: 1,
          settings_differ: [],
        },
  );
  expect(await screen.findByText('No shared questions')).toBeVisible();
});

it('polls every active state through stopping and leaves completed runs alone', () => {
  expect(
    (['queued', 'running', 'waiting_for_token', 'stopping', 'finished', 'failed', 'stopped'] as const).map(
      vizRunActive,
    ),
  ).toEqual([true, true, true, true, false, false, false]);
});
