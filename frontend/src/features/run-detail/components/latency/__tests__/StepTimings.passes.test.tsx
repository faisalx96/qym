/** Round 18: a repeat run's all-passes Step timings links to its passes side by side on the compare page. */
import { render, screen } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/ui';
import { normalizeLatency } from '../../../lib/latencyModel';
import type { StepLatencyPayload } from '../../../types';

const page = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('../../../RunContext', () => ({ useRunPage: () => page.current }));

import { comparePassesHref, filteredTracesNote, STEPS_VIEW, StepTimings } from '../StepTimings';

const payload: StepLatencyPayload = {
  run_ids: ['r1'],
  rollup: 'site',
  trace_count: 2,
  groups: [
    {
      phase: 'task',
      step_type: 'llm:plan',
      name: 'plan',
      kind: 'LLM',
      n: 2,
      error_count: 0,
      mean_ms: 100,
      median_ms: 100,
    } as never,
  ],
};

function Card({ itemIds }: { itemIds?: string[] | null }) {
  const [view, setView] = useState(STEPS_VIEW);
  return (
    <StepTimings D={normalizeLatency(payload)} view={view} setView={setView} flash={null} itemIds={itemIds} />
  );
}

function draw(samples: number, viewPass: number | null, itemIds: string[] | null = null) {
  page.current = { runId: 'r1', slug: 'demo', model: { samples, viewPass } };
  render(
    <MemoryRouter>
      <ToastProvider>
        <Card itemIds={itemIds} />
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('Step timings: Compare passes', () => {
  it('builds the compare URL with one column per pass', () => {
    expect(comparePassesHref('demo', 'r1', 3)).toBe(
      '/projects/demo/compare?runs=r1%3A%3Apass1&runs=r1%3A%3Apass2&runs=r1%3A%3Apass3',
    );
  });

  it('a repeat run on its all-passes page links to its passes compared', () => {
    draw(3, null);
    expect(screen.getByRole('link', { name: /Compare passes/ })).toHaveAttribute(
      'href',
      comparePassesHref('demo', 'r1', 3),
    );
  });

  it('no link on a pass-scoped page (?pass=N)', () => {
    draw(3, 2);
    expect(screen.queryByRole('link', { name: /Compare passes/ })).toBeNull();
  });

  it('no link on a run of one pass', () => {
    draw(1, null);
    expect(screen.queryByRole('link', { name: /Compare passes/ })).toBeNull();
  });
});

describe('Step timings: the filter note (r24 QA)', () => {
  it('is the compare card text, one helper for both pages', () => {
    expect(filteredTracesNote(null)).toBe('');
    expect(filteredTracesNote(1)).toBe('Only the traces of the 1 filtered item.');
    expect(filteredTracesNote(4)).toBe('Only the traces of the 4 filtered items.');
  });

  it('names the kept items under a page filter, and is absent without one', () => {
    draw(1, null, ['i1', 'i2', 'i3', 'i4']);
    expect(screen.getByText(/Only the traces of the 4 filtered items\./)).toBeInTheDocument();
  });

  it('no note without a filter', () => {
    draw(1, null);
    expect(screen.queryByText(/filtered item/)).toBeNull();
  });
});
