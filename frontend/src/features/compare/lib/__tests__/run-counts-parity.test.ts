/**
 * r26 COUNT: "Completed" and "Errors" mean the same on the run page's Overview strip and on the compare run card
 * (lib/run-counts). Completed = finished without a task error; Errors = task errors only; so
 * Completed + Errors (+ not received) = Items, and the two pages show the same numbers for one run.
 */
import { describe, expect, it } from 'vitest';
import { executionCounts, itemCounts } from '@/lib/run-counts';
import { runCounts as runPageCounts, runErrorTally } from '@/features/run-detail/lib/overviewModel';
import type { Row } from '@/features/run-detail/types';
import { runCounts as cardCounts } from '../runInfo';
import { makeRun } from './fixtures';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `item-${i + 1}`);

describe('one meaning for Completed and Errors on both pages', () => {
  it('a failed run with 4 task errors of 11 items reads Completed 7, Errors 4 on both pages', () => {
    const items = ids(11);
    const payload = makeRun({
      id: 'failed',
      scores: Object.fromEntries(items.map((id) => [id, { correct: 1, quality: 1 }])),
      taskErrors: ['item-1', 'item-4', 'item-7', 'item-10'],
    });
    // the task-error rows carry an output text, as the server sends them ("ERROR: Task raised TimeoutError")
    payload.snapshot.rows!.forEach((r) => {
      if (r.status === 'error') r.output = 'ERROR: Task raised TimeoutError';
    });
    const page = runPageCounts(payload.snapshot.rows as Row[], false);
    const card = cardCounts(payload);
    expect({ total: page.total, completed: page.completed, errors: page.errors }).toEqual({
      total: 11,
      completed: 7,
      errors: 4,
    });
    expect({ total: card.items, completed: card.completed, errors: card.errors }).toEqual({
      total: 11,
      completed: 7,
      errors: 4,
    });
    expect(page.completed + page.errors + page.notReceived).toBe(page.total);
  });

  it('a scorer error on an item whose task finished stays under Completed, not under Errors', () => {
    const items = ids(12);
    const payload = makeRun({
      id: 'scorer',
      scores: Object.fromEntries(
        items.map((id, i) => [id, { correct: 1, quality: i >= 2 && i < 5 ? ('error' as const) : 0.8 }]),
      ),
      taskErrors: ['item-11', 'item-12'],
    });
    const page = runPageCounts(payload.snapshot.rows as Row[], false);
    const card = cardCounts(payload);
    expect([page.total, page.completed, page.errors]).toEqual([12, 10, 2]);
    expect([card.items, card.completed, card.errors]).toEqual([12, 10, 2]);
  });

  it('keeps not-received items out of Completed and Errors', () => {
    const rows = [
      { status: 'completed' },
      { status: 'error', error: 'TimeoutError', output: 'ERROR: TimeoutError' },
      { status: 'not_received' },
    ] as unknown as Row[];
    expect(itemCounts(rows)).toEqual({ total: 3, completed: 1, errors: 1, notReceived: 1, pending: 0 });
  });

  it('counts the executions of a repeat run the same way on both pages', () => {
    const payload = makeRun({
      id: 'rep',
      samples: 3,
      scores: {
        i1: { correct: [1, 0, 1], quality: [0.9, 0.4, 0.8] },
        i2: { correct: [0, 0, 1], quality: [0.3, 0.2, 0.9] },
      },
    });
    const rows = payload.snapshot.rows as Row[];
    rows[0]!.pass_attempts![2]!.status = 'error';
    // a scorer error in pass 2 of i2: the task finished, so the execution is Completed
    rows[1]!.pass_metric_meta!.quality![1] = { status: 'error', error: 'JudgeError' };
    rows[1]!.execution_error_count = 1;
    const page = runPageCounts(rows, true, 3);
    const card = cardCounts(payload).executions!;
    expect(page.executions).toBe(true);
    expect([page.total, page.completed, page.errors]).toEqual([6, 5, 1]);
    expect([card.total, card.succeeded, card.errors]).toEqual([6, 5, 1]);
    expect(executionCounts(rows, 3)).toEqual({
      total: 6,
      completed: 5,
      errors: 1,
      notReceived: 0,
      pending: 0,
    });
    // the hero's notice: 1 of 2 items had a task error, in 1 errored pass
    expect(runErrorTally(rows, true, 3)).toEqual({ items: 1, total: 2, passes: 1, repeat: true });
  });
});
