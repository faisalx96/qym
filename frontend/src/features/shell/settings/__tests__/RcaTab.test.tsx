import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, it, expect, vi } from 'vitest';
import { api } from '@/lib/http';
import { ToastProvider } from '@/ui';
import { RcaTab } from '../RcaTab';

vi.mock('../../ProjectContext', () => ({
  useProjectContext: () => ({ project: { id: 'p', slug: 'demo' }, readOnly: false }),
}));
afterEach(() => {
  vi.restoreAllMocks();
});

function open() {
  const data = {
    version: 2,
    stored: ['dd_api'],
    encryption: true,
    check: { tools: { orders: ['lookup', 'details'] } },
    config: {
      enabled: true,
      investigator: { connection: 'first', reasoning: '', prompt: 'Find causes' },
      reviewer: { connection: '', reasoning: '', prompt: 'Check claims' },
      langfuse: { enabled: false },
      datadog: { enabled: false },
      dataiku: { enabled: false },
      mcp: [
        {
          name: 'orders',
          url: 'https://orders.test/mcp',
          enabled: true,
          tools: ['lookup'],
          audience: 'both',
        },
      ],
      method: 'Read the case',
      taxonomy: 'Application > Missing context',
      examples: '',
    },
  };
  vi.spyOn(api, 'get').mockImplementation(async (url) =>
    url.endsWith('llm-connections')
      ? {
          connections: [
            { id: 'first', name: 'First', llm_model: 'model-a' },
            { id: 'second', name: 'Second', llm_model: 'model-b' },
          ],
        }
      : data,
  );
  const save = vi.spyOn(api, 'put').mockResolvedValue({ ...data, version: 3 });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: '/', element: <RcaTab /> }]);
  render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return save;
}

it('saves agent and tool edits across tabs without resending credentials', async () => {
  const save = open();
  const actor = userEvent.setup();
  const prompt = await screen.findByRole('textbox', { name: 'Reviewer instructions' });
  await actor.clear(prompt);
  await actor.type(prompt, 'Verify spans');
  await actor.click(screen.getByRole('tab', { name: 'MCP servers' }));
  await actor.click(screen.getByRole('checkbox', { name: 'details' }));
  await actor.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith('/v1/projects/p/rca', {
      version: 2,
      credentials: {},
      config: expect.objectContaining({
        reviewer: expect.objectContaining({ prompt: 'Verify spans' }),
        mcp: [expect.objectContaining({ tools: ['lookup', 'details'] })],
      }),
    }),
  );
});

it('runs an optional worker smoke test on saved settings', async () => {
  const test = vi.spyOn(api, 'post').mockImplementation(() => new Promise(() => {}));
  open();
  const actor = userEvent.setup();
  await actor.click(await screen.findByRole('checkbox', { name: /OpenCode workspace/ }));
  await actor.click(screen.getByRole('button', { name: 'Test agent' }));
  expect(test).toHaveBeenCalledWith(
    '/v1/projects/p/rca/test',
    expect.objectContaining({ smoke: true, version: 2 }),
  );
});
