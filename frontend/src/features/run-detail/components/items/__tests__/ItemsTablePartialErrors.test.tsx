/**
 * The items table of a repeat run (17 Nov R5 on the item level): an item with some errored passes shows its value with
 * the ⚠ marker and its Pass/Fail status; "Error" only when no pass has a value. A single-pass error stays "Error".
 * r27 (D7b): in the all-passes view the Status cell is the strip of the passes (no word); one pass keeps the tag.
 */
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { effectiveThresholds, type FilterContext, type FilteredItem } from '../../../lib/filterRules';
import { buildRunModel } from '../../../lib/runModel';
import type { Row, RunPayload } from '../../../types';
import { ItemsUi, type ItemsUiValue } from '../ItemsUi';

let current: ReturnType<typeof makeContext>;
vi.mock('../../../RunContext', () => ({ useRunPage: () => current }));

import { ItemsTable } from '../ItemsTable';

const SCORER_ERROR = { status: 'error', error: 'scorer timed out' };
const specs = {
  accuracy: { score_type: 'percentage', direction: 'maximize', pass_threshold: 0.7, schema_version: 2 },
};
const names = Object.keys(specs);

function makeContext(rows: Row[], samples: number, pass: number | null = null) {
  const payload = {
    run: { run_id: 'r', status: 'COMPLETED', samples, metric_names: names, metric_specs: specs },
    snapshot: { rows, metric_names: names, metric_specs: specs },
  } as unknown as RunPayload;
  const model = buildRunModel(payload, pass);
  const ctx: FilterContext = {
    model,
    thresholds: effectiveThresholds(model, { metric: null, threshold: null }),
    selectedMetric: 'accuracy',
    repeatAggregate: samples > 1 && !model.viewPass,
  };
  return {
    payload,
    model,
    api: { ctx, selectedMetric: 'accuracy' },
    hasGroup: () => true,
  };
}

function show(rows: Row[], samples: number, pass: number | null = null) {
  current = makeContext(rows, samples, pass);
  const ui = {
    expanded: new Set<string>(),
    toggleExpanded: vi.fn(),
    highlight: null,
    openTrace: vi.fn(),
    scrollTarget: null,
    clearScroll: vi.fn(),
  } as unknown as ItemsUiValue;
  const items: FilteredItem[] = current.model.rows.map((row) => ({ row, score: null }));
  render(
    <MemoryRouter>
      <ItemsUi.Provider value={ui}>
        <ItemsTable
          items={items}
          page={1}
          onPage={vi.fn()}
          onSort={vi.fn()}
          sort="index"
          sectionRef={{ current: null }}
        />
      </ItemsUi.Provider>
    </MemoryRouter>,
  );
  return screen.getByRole('grid', { name: 'Items' });
}

const lineOf = (table: HTMLElement, id: string) =>
  table.querySelector<HTMLElement>(`tr[data-item-id="${id}"]`)!;

const repeatItem = (index: number, itemId: string, scores: number[], metas: object[], value: number) =>
  ({
    index,
    item_id: itemId,
    status: 'completed',
    input: `Question ${index + 1}`,
    metric_values: [value],
    pass_scores: { accuracy: scores },
    pass_metric_meta: { accuracy: metas },
    pass_attempts: scores.map(() => ({ status: 'completed' })),
  }) as unknown as Row;

describe('ItemsTable: repeat items with errored passes', () => {
  it('1 of 4 passes errored: the value, the ⚠ marker and Pass; every pass errored: "Error"', () => {
    const table = show(
      [
        repeatItem(0, 'some', [1, 1, 0, 1], [{}, {}, SCORER_ERROR, {}], 0.75),
        repeatItem(1, 'all', [0, 0, 0, 0], [SCORER_ERROR, SCORER_ERROR, SCORER_ERROR, SCORER_ERROR], 0),
      ],
      4,
    );
    const some = lineOf(table, 'some');
    // the item still counts as Pass (filters, row data); its Status is the strip of its passes, no word (r27, D7b)
    expect(some.getAttribute('data-status')).toBe('pass');
    expect(within(some).queryByText('Pass')).toBeNull();
    const strip = within(some).getByRole('img', { name: '3 of 4 passed, 1 error' });
    expect(strip.getAttribute('title')).toBe('3 of 4 passed, 1 error\nError: pass 3');
    // the errored pass has the error look (the ⚠ marker's colour), not the fail red
    expect([...strip.children].map((s) => s.getAttribute('data-seg'))).toEqual([
      'pass',
      'pass',
      'error',
      'pass',
    ]);
    expect(within(some).getByText('75.0%')).toBeTruthy();
    expect(
      within(some).getByRole('img', { name: '1 of 4 passes: accuracy scorer error (counted as 0%)' }),
    ).toBeTruthy();
    expect(within(some).queryByText('Error')).toBeNull();

    const all = lineOf(table, 'all');
    expect(all.getAttribute('data-status')).toBe('error');
    // the score reads "Error"; the Status is the strip with four errored passes
    expect(within(all).getAllByText('Error').length).toBe(1);
    expect(within(all).getByRole('img', { name: '0 of 4 passed, 4 errors' })).toBeTruthy();
    expect(all.querySelector('[data-part="score-error-marker"]')).toBeNull();
  });

  it('one selected pass (?pass=N) keeps the status tag with its word', () => {
    const table = show([repeatItem(0, 'some', [1, 1, 0, 1], [{}, {}, SCORER_ERROR, {}], 0.75)], 4, 3);
    const line = lineOf(table, 'some');
    expect(line.querySelector('[data-part="pass-strip"]')).toBeNull();
    expect(within(line).getAllByText('Error').length).toBe(2);
  });

  it('a single-pass run: one scorer error reads "Error"', () => {
    const single = {
      index: 0,
      item_id: 'single',
      status: 'completed',
      input: 'Question 1',
      metric_values: [null],
      metric_meta: { accuracy: SCORER_ERROR },
    } as unknown as Row;
    const table = show([single], 1);
    const line = lineOf(table, 'single');
    expect(line.getAttribute('data-status')).toBe('error');
    expect(line.querySelector('[data-part="pass-strip"]')).toBeNull();
    expect(within(line).getAllByText('Error').length).toBe(2);
    expect(line.querySelector('[data-part="score-error-marker"]')).toBeNull();
  });
});
