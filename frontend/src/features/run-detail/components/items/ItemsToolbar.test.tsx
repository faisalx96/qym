/** D11 B (round 26): the one Items toolbar of the run page and the compare view. */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ItemsToolbar } from './ItemsToolbar';

function renderBar(
  extra: { metrics?: boolean; onToggle?: () => void; onOutcome?: (v: string) => void } = {},
) {
  return render(
    <ItemsToolbar<'all' | 'changed', 'index' | 'score_asc'>
      search={{ label: 'Search items', placeholder: 'Search', value: '', onChange: () => undefined }}
      outcome={{
        options: [
          { value: 'all', label: 'All' },
          { value: 'changed', label: 'Changed' },
        ],
        value: 'all',
        onChange: extra.onOutcome ?? (() => undefined),
      }}
      quickFilters={{ open: false, onToggle: extra.onToggle ?? (() => undefined) }}
      sort={{
        options: [
          { value: 'index', label: 'Index' },
          { value: 'score_asc', label: 'Score ↑' },
        ],
        value: 'index',
        onChange: () => undefined,
      }}
      metrics={extra.metrics ? <button type="button">Metrics</button> : undefined}
      display={<span>Display body</span>}
      csv={<button type="button">CSV</button>}
      status="3 of 9 items"
      statusTestId="items-count"
    />,
  );
}

describe('ItemsToolbar', () => {
  it('lays out search, outcome, Quick filters | Sort, Metrics, Display, CSV', () => {
    renderBar({ metrics: true });
    const bar = screen.getByRole('search', { name: 'Filter items' });
    const names = within(bar)
      .getAllByRole('button')
      .map((b) => b.textContent?.trim() ?? '')
      .filter(Boolean);
    const at = (re: RegExp) => names.findIndex((n) => re.test(n));
    expect(at(/Quick filters/)).toBeLessThan(at(/Sort/));
    expect(at(/Sort/)).toBeLessThan(at(/^Metrics$/));
    expect(at(/^Metrics$/)).toBeLessThan(at(/^Display$/));
    expect(at(/^Display$/)).toBeLessThan(at(/^CSV$/));
    expect(within(bar).getAllByRole('radiogroup', { name: 'Show items' })).toHaveLength(1);
  });

  it('keeps the count out of sight: a polite status for screen readers only', () => {
    renderBar();
    const status = screen.getByTestId('items-count');
    expect(status).toHaveAttribute('role', 'status');
    expect(status).toHaveTextContent('3 of 9 items');
  });

  it('Quick filters toggles and reports its state; the outcome writes its value', () => {
    const onToggle = vi.fn();
    const onOutcome = vi.fn();
    renderBar({ onToggle, onOutcome });
    const quick = screen.getByRole('button', { name: /Quick filters/ });
    expect(quick).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(quick);
    expect(onToggle).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('radio', { name: 'Changed' }));
    expect(onOutcome).toHaveBeenCalledWith('changed');
  });
});
