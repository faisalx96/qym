import { describe, expect, it } from 'vitest';
import { toneFill } from '../toneFill';

describe('toneFill', () => {
  it('maps a colour token to its -fill token', () => {
    expect(toneFill('var(--chart-5)')).toBe('var(--chart-5-fill)');
    expect(toneFill('var(--score-4)')).toBe('var(--score-4-fill)');
    expect(toneFill('var(--error)')).toBe('var(--error-fill)');
    expect(toneFill('var(--metric-error)')).toBe('var(--metric-error-fill)');
  });

  it('keeps any other expression', () => {
    expect(toneFill('var(--text-muted)')).toBe('var(--text-muted)');
    expect(toneFill('var(--info)')).toBe('var(--info)');
    expect(toneFill('#123456')).toBe('#123456');
  });
});
