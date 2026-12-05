/**
 * S11 (round 27): the run page shows its active filters in one place, the ScopeBar above the report. The Items bar
 * does not repeat them; the ScopeBar chips keep their own × (on the run page) so one filter can still be removed.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ScopeBar } from '@/ui';
import { emptyView, type RunView } from '../../lib/filterRules';

const long = `RateLimitError: ${'the upstream service refused the call '.repeat(6)}`;
const view: RunView = {
  ...emptyView(),
  filters: { ...emptyView().filters, errors: { task: { kind: 'Task error', label: long } } },
};

vi.mock('../../RunContext', () => ({
  useRunPage: () => ({
    api: { view, defs: [], selectedMetric: 'quality', setView: () => {}, replaceView: () => {} },
    model: { allMetadataKeys: [], allMetricMetaKeys: [], samples: 1 },
    items: [],
    payload: { run: { run_id: 'r1' }, snapshot: { rows: [] } },
  }),
}));

import { FilterBar } from './FilterBar';

describe('S11: the active filter chips show in the page filter bar only', () => {
  it('the Items bar shows no chip for an active filter', () => {
    render(<FilterBar display={{ textMode: 'wrap' as never, onTextMode: () => {} }} />);
    expect(screen.queryByTestId('active-filter')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove filter/ })).toBeNull();
    expect(screen.getByTestId('items-toolbar')).not.toHaveTextContent('Task error');
  });

  it('the ScopeBar chip has its own × when removable, and × clears only that filter', () => {
    const clearTask = vi.fn();
    const clearSearch = vi.fn();
    const chips = [
      { key: 'err', label: `Task error: ${long}`, onClear: clearTask },
      { key: 'q', label: 'Search: policy', onClear: clearSearch },
    ];
    const props = {
      shown: 3,
      total: 12,
      chips,
      onJumpToItems: () => {},
      sidebarOpen: false,
      onToggleSidebar: () => {},
    };
    const { unmount } = render(<ScopeBar {...props} />);
    expect(screen.queryByRole('button', { name: /from scope$/ })).toBeNull();
    unmount();
    render(<ScopeBar {...props} removable />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Search: policy from scope' }));
    expect(clearSearch).toHaveBeenCalledTimes(1);
    expect(clearTask).not.toHaveBeenCalled();
  });
});
