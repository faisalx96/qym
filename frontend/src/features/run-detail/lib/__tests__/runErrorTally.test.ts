/** RF2 (C097): the task errors a failed run's notice counts. */
import { describe, expect, it } from 'vitest';
import type { Row } from '../../types';
import { runErrorTally } from '../overviewModel';

const row = (over: Partial<Row>) => ({ item_id: 'i', status: 'completed', ...over }) as Row;

describe('runErrorTally', () => {
  it('counts items with an error in at least one pass, and the errored passes of a repeat run', () => {
    const passes = (...statuses: string[]) => statuses.map((status) => ({ status }));
    const rows = [
      row({ item_id: 'a', pass_attempts: passes('error', 'error', 'failed'), pass_scores: { q: [1, 1, 1] } }),
      row({
        item_id: 'b',
        pass_attempts: passes('completed', 'completed', 'completed'),
        pass_scores: { q: [1, 1, 1] },
      }),
      row({
        item_id: 'c',
        pass_attempts: passes('completed', 'error', 'completed'),
        pass_scores: { q: [1, 1, 1] },
      }),
      // r26 COUNT: the server's execution_error_count also counts scorer errors; the notice counts task errors only
      row({
        item_id: 'd',
        execution_error_count: 2,
        pass_attempts: passes('completed', 'completed', 'completed'),
        pass_scores: { q: [1, 1, 1] },
      }),
    ] as Row[];
    expect(runErrorTally(rows, true, 3)).toEqual({ items: 2, total: 4, passes: 4, repeat: true });
  });

  it('a single-pass run counts its errored rows', () => {
    const rows = [row({ item_id: 'a', status: 'error', error: 'boom' }), row({ item_id: 'b' })];
    expect(runErrorTally(rows, false)).toMatchObject({ items: 1, total: 2, passes: 1, repeat: false });
  });
});
