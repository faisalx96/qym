import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { project, response } from '@/features/performance/__tests__/areaHarness';
import { ProjectContext } from '@/features/shell/ProjectContext';
import type { SettingsValues } from '../../types';
import { VizSettingsPage } from '../../VizSettingsPage';
import { formOf, validate } from './form';

const values: SettingsValues = {
  judge: {
    connection_id: null,
    models: ['first'],
    readings: 3,
    parallel: 3,
    timeout_s: 120,
    max_tokens: 16384,
    retries: 2,
    sample_rows: 30,
    uncertain_spread: 1,
  },
  instructions: { text: null },
  scoring: {
    weights: { answers: 30, type: 20, numbers: 20, clear: 20, title: 10 },
    code_weights: { type: 35, numbers: 30, drawing: 20, text: 15 },
    good_min: 50,
    better_by: 9,
    serious_drawing_below: 50,
    clear_cap: 50,
  },
  drawing: {
    width: 736,
    mode: 'dark',
    theme: 'account',
    scale: 2,
    tiny_text_px: 11,
    map_min_area_px2: 36,
    map_name_limit: 7,
    shortened_weight: 50,
    shortened_cap: 50,
  },
  chart_types: {
    same: [['bar', 'horizontal_bar']],
    names: [],
    use_lists: true,
    list_scores: { best: 100, acceptable: 70, unlisted: 40, never: 0 },
  },
  answers: { contract: null },
  asking: { asks: 3, parallel: 1, timeout_s: 300, pause_s: 0 },
  links: { langfuse_url: null },
};

const client = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});
afterEach(() => client.clear());

function renderSettings(editable = true, saved = values, search = '') {
  const writes = vi.fn();
  const previous = {
    version: 1,
    note: 'Earlier',
    created_at: '2026-12-02T08:00:00Z',
    values: { ...values, asking: { ...values.asking, asks: 5 } },
  };
  const current = {
    ...previous,
    version: 2,
    note: 'Current',
    values: saved,
  };
  const page = {
    current,
    versions: [current, previous],
    connections: [],
    can: { save: editable },
    running_version: 1,
    worker: { state: 'connected', models: [] },
    defaults: { instructions: 'Read the title.', contract: { event: 'chart' }, chart_types: [] },
  };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (String(url).endsWith('/versions/1?run=1'))
      return response({
        ...previous,
        values: { ...previous.values, drawing: { ...values.drawing, width: 702 } },
      });
    if (String(url).endsWith('/versions/1')) return response(previous);
    if (init.method === 'POST') {
      writes(JSON.parse(String(init.body)));
      return response({ ...page, current: { ...previous, version: 3 } }, 201);
    }
    return response(page);
  });
  const path = '/projects/demo/viz-agent/settings';
  const router = createMemoryRouter([{ path, element: <VizSettingsPage /> }], {
    initialEntries: [path + search],
  });
  render(
    <QueryClientProvider client={client}>
      <ProjectContext.Provider value={project(editable ? 'manager' : 'viewer')}>
        <RouterProvider router={router} />
      </ProjectContext.Provider>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), writes };
}

it('checks both weight totals, numeric bounds and JSON objects without changing the saved settings', () => {
  const form = formOf(values);
  for (const group of ['weights', 'code_weights']) {
    const result = validate({
      ...form,
      numbers: { [`${group}.type`]: '1', 'asking.pause_s': '0.25', 'judge.retries': '11' },
      contract: '[]',
    });
    expect(result.errors).toMatchObject({
      scoring: expect.any(String),
      answers: expect.any(String),
      judge: expect.any(String),
    });
    expect(result.values.asking.pause_s).toBe(0.25);
  }
  expect(validate(form)).toEqual({ values, errors: {} });
  expect(validate({ ...form, contract: '{"name":"value"}' }).values.answers.contract).toEqual({
    name: 'value',
  });
});

it.each([null, 'unavailable'])(
  'keeps legacy settings clean until an edit with judge connection %s',
  async (connection) => {
    const legacy = structuredClone(values);
    legacy.drawing.width = 702;
    Reflect.deleteProperty(legacy.drawing, 'theme');
    delete legacy.links;
    legacy.judge.connection_id = connection;
    const { user } = renderSettings(true, legacy);
    expect(await screen.findByText('Same as v2')).toBeVisible();
    const save = () => screen.getByRole('button', { name: 'Save as v3' });
    expect(save()).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /Drawing limits/ }));
    const width = screen.getByRole('textbox', { name: /Picture width/ });
    fireEvent.change(width, { target: { value: '800' } });
    expect(screen.getByText('Unsaved changes since v2')).toBeVisible();
    if (connection) expect(save()).toBeDisabled();
    else expect(save()).toBeEnabled();
  },
);

it('shows an empty model list as saved and validates the first added model', async () => {
  const { user } = renderSettings(true, { ...values, judge: { ...values.judge, models: [] } });
  await user.click(await screen.findByRole('button', { name: /Add a model name/ }));
  expect(screen.getByText('Same as v2')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Add a model name' }));
  expect(screen.getByRole('button', { name: 'Save as v3' })).toBeDisabled();
  await user.type(screen.getByRole('textbox', { name: /Model 1/ }), 'first');
  expect(screen.getByRole('button', { name: 'Save as v3' })).toBeEnabled();
});

it('starts from the built-in text, blocks invalid JSON and restores a version only on save', async () => {
  const { user, writes } = renderSettings();
  await user.click(await screen.findByRole('button', { name: /Reading the answers/ }));
  const input = screen.getByRole('textbox', { name: /Event and field names/ });
  expect(input).toHaveAttribute('readonly');
  await user.click(screen.getByRole('button', { name: 'Change' }));
  expect(input).toHaveValue(JSON.stringify({ event: 'chart' }, null, 2));
  fireEvent.change(input, { target: { value: '{' } });
  expect(screen.getByRole('button', { name: 'Save as v3' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Use the built-in text' }));
  await user.click(screen.getByRole('button', { name: 'Restore v1' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save as v3' })).toBeEnabled());
  expect(writes).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Save as v3' }));
  await waitFor(() =>
    expect(writes).toHaveBeenCalledWith({
      based_on: 2,
      note: '',
      values: { ...values, asking: { ...values.asking, asks: 5 } },
    }),
  );
});

it.each([true, false])(
  'opens the settings used by a run read-only even when save permission is %s',
  async (editable) => {
    const { user, writes } = renderSettings(editable, undefined, '?version=1&run=1');
    expect(await screen.findByText('Settings version 1, used by run 1')).toBeVisible();
    expect(screen.getByText(/Ask each question 5 times/)).toBeVisible();
    expect(screen.getByText(/702 px wide/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /Save as|Restore/ })).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Current settings' }));
    expect(await screen.findByText(/Ask each question 3 times/)).toBeVisible();
    expect(!!screen.queryByRole('button', { name: 'Save as v3' })).toBe(editable);
    expect(writes).not.toHaveBeenCalled();
  },
);

it('allows inspection without editing or restoring for a viewer', async () => {
  const { user } = renderSettings(false);
  await user.click(await screen.findByRole('button', { name: /What the judge is asked/ }));
  expect(screen.getByDisplayValue('Read the title.')).toHaveAttribute('readonly');
  expect(screen.queryByRole('button', { name: /Save as|Change|Restore/ })).not.toBeInTheDocument();
});
