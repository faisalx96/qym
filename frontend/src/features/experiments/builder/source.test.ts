import { describe, expect, it } from 'vitest';
import { parseLike, starter } from './source';

describe('Evaluation authoring', () => {
  it('retains strings and validates custom item types', () => {
    expect(parseLike('001', '02')).toBe('001');
    expect(parseLike('false', true)).toBe(false);
    expect(parseLike('{"key":4}', {})).toEqual({ key: 4 });
    expect(() => parseLike('[]', {})).toThrow();
    expect(() => parseLike('4', true)).toThrow();
  });
  it('builds task parameters only from input keys and config', () => {
    const task = starter(['question', 'type', 'id'], true);
    expect(task).toContain('async def task(question, type, id, config)');
    expect(task).toContain('async for event in sse(response)');
    expect(task).not.toContain('expected');
  });
});
