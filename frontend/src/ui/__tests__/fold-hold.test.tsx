/**
 * The page stays still on an in-page change: a JSON node's own toggle still works after Expand all / Collapse all,
 * and a table that reloads with rows keeps them under the refresh bar (no skeleton swap, no height collapse).
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { DataTable, JsonTree, type Column } from '@/ui';

describe('JsonTree node toggle after Expand all / Collapse all', () => {
  it('folds a node opened by Expand all, and opens a node closed by Collapse all', async () => {
    const user = userEvent.setup();
    render(<JsonTree data={{ a: { b: { c: 1 } } }} expandDepth={1} label="Doc" />);
    await user.click(screen.getByRole('button', { name: 'Expand all' }));
    const a = () => screen.getByRole('button', { name: 'a' }).closest('[role="treeitem"]')!;
    expect(a().getAttribute('aria-expanded')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'a' }));
    expect(a().getAttribute('aria-expanded')).toBe('false');

    await user.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(screen.queryByRole('button', { name: 'a' })).not.toBeNull();
    expect(a().getAttribute('aria-expanded')).toBe('false');
    await user.click(screen.getByRole('button', { name: 'a' }));
    expect(a().getAttribute('aria-expanded')).toBe('true');
  });
});

type R = { id: string; name: string };
const COLS: Column<R>[] = [{ id: 'name', header: 'Name', cell: (r) => r.name }];

describe('DataTable loading with rows', () => {
  it('keeps the rows and draws no skeleton; with no rows it draws the skeleton', () => {
    const { container, rerender } = render(
      <DataTable
        aria-label="t"
        columns={COLS}
        rows={[{ id: '1', name: 'kept' }]}
        rowKey={(r) => r.id}
        loading
      />,
    );
    expect(screen.getByText('kept')).toBeTruthy();
    expect(container.querySelector('[data-skeleton-row]')).toBeNull();
    rerender(<DataTable aria-label="t" columns={COLS} rows={[]} rowKey={(r) => r.id} loading />);
    expect(container.querySelector('[data-skeleton-row]')).not.toBeNull();
  });
});
