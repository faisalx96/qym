import { describe, expect, it } from 'vitest';
import { columnNoun, comparesPasses, errorsLabel, sortSteps } from '../labels';

describe('r7 labels', () => {
  it('says "pass" only when every column is a pass of one repeat run', () => {
    const pass = (n: number) => ({ pass: n, run: { pass_only: true } });
    expect(comparesPasses([pass(1), pass(2)])).toBe(true);
    expect(comparesPasses([pass(1)])).toBe(false);
    expect(comparesPasses([pass(1), { pass: null, run: { pass_only: false } }])).toBe(false);
    expect(columnNoun(true)).toBe('pass');
    expect(columnNoun(true, true)).toBe('passes');
    expect(columnNoun(false, true)).toBe('runs');
  });

  it('the Errors row names only the kinds that occurred', () => {
    expect(errorsLabel(0, 0)).toBe('none');
    expect(errorsLabel(0, 1)).toBe('1 scorer error');
    expect(errorsLabel(2, 1)).toBe('2 task errors · 1 scorer error');
    expect(errorsLabel(1, 0)).toBe('1 task error');
  });

  it('orders steps: task phase first, then slowest baseline first, unrecorded last', () => {
    const rows = [
      { phase: 'scorer', name: 's1', ms: 50 },
      { phase: 'task', name: 't1', ms: 10 },
      { phase: 'task', name: 't2', ms: null },
      { phase: 'task', name: 't3', ms: 900 },
      { phase: 'scorer', name: 's2', ms: 70 },
    ];
    expect(sortSteps(rows, (r) => r.ms).map((r) => r.name)).toEqual(['t3', 't1', 't2', 's2', 's1']);
  });
});
