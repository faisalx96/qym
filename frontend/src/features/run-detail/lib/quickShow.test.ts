/** D11 B (round 26): the run page's Quick filters "Show" picks list only the states some item of the run has. */
import { describe, expect, it } from 'vitest';
import type { Row } from '../types';
import { quickShowOptions } from './quickShow';

const row = (patch: Partial<Row>): Row => ({ index: 0, item_id: 'i', metric_values: [], ...patch }) as Row;

describe('quickShowOptions', () => {
  it('lists nothing when no item has an edited score or a retry', () => {
    expect(quickShowOptions([row({}), row({ retry_count: 0 })])).toEqual([]);
  });

  it('counts the items with retries', () => {
    expect(quickShowOptions([row({ retry_count: 2 }), row({ retry_count: 1 }), row({})])).toEqual([
      { id: 'retries', label: 'With retries', count: 2 },
    ]);
  });
});
