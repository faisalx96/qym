/**
 * The three loading frames that drew the wrong layout (skeleton gaps): the run page reads the project's last run
 * shape, the Charts page its last scatter and task count, and Auto-analysis draws the loaded Setup and Targets.
 */
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { RunAnalyzeSkeleton } from '@/features/analyzer/RunAnalyzeSkeleton';
import { RunPageSkeleton, writeRunShape } from '@/features/run-detail/components/StageSkeletons';
import { readChartsShape, writeChartsShape } from '@/features/runs-list/chartsSkeleton';

afterEach(() => localStorage.clear());

describe('skeleton gaps', () => {
  it('the run skeleton draws as many score cards as the project last loaded', () => {
    writeRunShape('alpha', { scores: 3, boxes: 0, chips: false });
    const { container } = render(
      <MemoryRouter initialEntries={['/projects/alpha/runs/r1']}>
        <RunPageSkeleton />
      </MemoryRouter>,
    );
    const scores = screen.getByRole('region', { name: 'Scores' });
    expect(scores.querySelector('[data-count]')).toHaveAttribute('data-count', '3');
    expect(container.querySelector('#run-section-latency')).not.toBeNull();
  });

  it('the run skeleton falls back to two score cards in a project it has not seen', () => {
    render(
      <MemoryRouter initialEntries={['/projects/beta/runs/r1']}>
        <RunPageSkeleton />
      </MemoryRouter>,
    );
    const scores = screen.getByRole('region', { name: 'Scores' });
    expect(scores.querySelector('[data-count]')).toHaveAttribute('data-count', '2');
  });

  it('the charts shape keeps each part as it settles, and caps the task cards', () => {
    expect(readChartsShape('alpha')).toEqual({ scatter: true, tasks: 2, rows: 4 });
    writeChartsShape('alpha', { scatter: false });
    writeChartsShape('alpha', { tasks: 9 });
    expect(readChartsShape('alpha')).toEqual({ scatter: false, tasks: 4, rows: 4 });
  });

  it('auto-analysis loads under the titles of the loaded sections', () => {
    render(<RunAnalyzeSkeleton />);
    for (const name of [
      'Setup',
      'Run and metrics',
      'Input mapping',
      'Prompt contents',
      'Instructions',
      'Targets',
    ]) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    }
  });
});
