/**
 * r23 NAV (owner: "the actions button should be removed or made more subtle"): the compared run's review menu is a
 * quiet icon button named "Actions for <run>", with no visible label, and it opens the run's review items.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Run } from '@/features/run-detail/types';

vi.mock('@/features/shell', () => ({
  useAuth: () => ({ me: { id: 'u1' }, isAdmin: false }),
}));
vi.mock('@/api/projects', () => ({
  useProject: () => ({ data: { id: 'p1', role: 'MEMBER', is_active: true } }),
}));
vi.mock('@/features/runs-list/RunDialogs', () => ({ RunDialogs: () => null }));

import { RunCardActions } from '../RunCardActions';

const run = {
  run_id: 'r1',
  run_name: 'seed-run-a',
  status: 'COMPLETED',
  owner: { id: 'u1', display_name: 'Dev User' },
  project: { slug: 'demo-project', archived: false },
} as unknown as Run;

function Where() {
  return <span data-testid="location">{useLocation().pathname}</span>;
}

function renderActions() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/compare']}>
        <RunCardActions run={run} name="seed-run-a" />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('RunCardActions (r23)', () => {
  it('is an icon-only button named "Actions for <run>", with no visible label', () => {
    renderActions();
    const trigger = screen.getByRole('button', { name: 'Actions for seed-run-a' });
    expect(trigger).toHaveAttribute('data-part', 'run-actions');
    expect(trigger).toHaveAttribute('data-testid', 'compare-run-actions');
    expect(trigger.textContent?.trim()).toBe('');
  });

  it('opens the menu with "Open run" first, then the review items (round 25)', async () => {
    renderActions();
    await userEvent.click(screen.getByRole('button', { name: 'Actions for seed-run-a' }));
    const menu = await screen.findByRole('menu', { name: 'Actions for seed-run-a' });
    const items = Array.from(menu.querySelectorAll('[role="menuitem"]')).map((e) => e.textContent?.trim());
    expect(items).toEqual(['Open run', 'Submit']);
  });

  it('"Open run" opens the run page (round 25)', async () => {
    renderActions();
    await userEvent.click(screen.getByRole('button', { name: 'Actions for seed-run-a' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Open run' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/projects/demo-project/runs/r1');
  });
});
