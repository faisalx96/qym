/**
 * Round 18 (owner note 1): one run mark (the letter tile, no swatch or dot), the Baseline as the platform Tag after
 * the name, and the run cards share the row by count (at most four, the rows as even as they can be).
 */
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { cardColumns } from '../RunCards';
import { RunTag } from '../RunTag';

describe('the run tag (r18)', () => {
  it('is one letter tile then the name, with no swatch', () => {
    const { container } = render(<RunTag index={1} name="run-two" bare />);
    expect(container.querySelectorAll('[data-part="run-letter"]')).toHaveLength(1);
    expect(container.querySelector('[data-part="run-letter"]')!.textContent).toBe('B');
    expect(container.querySelector('[data-part="run-swatch"]')).toBeNull();
    expect(container.querySelector('[data-part="baseline-tag"]')).toBeNull();
    expect(container.textContent).toBe('Brun-two');
  });

  it('marks the baseline with the platform Tag in the info tone, after the name', () => {
    const { container } = render(<RunTag index={0} name="run-one" baseline bare />);
    const tag = container.querySelector('[data-part="baseline-tag"]')!;
    expect(tag.getAttribute('data-tone')).toBe('info');
    expect(tag.textContent).toBe('Baseline');
    const parts = Array.from(container.querySelector('[data-part="run-name"]')!.children);
    expect(parts.at(-1)).toBe(tag);
  });

  it('shows the tile alone in a table head', () => {
    const { container } = render(<RunTag index={2} showName={false} title="run-three" bare />);
    expect(container.textContent).toBe('C');
    expect(container.querySelector('[data-part="run-name"]')!.getAttribute('title')).toBe('run-three');
  });
});

describe('the run cards per row (r18)', () => {
  it('fills the row by count, at most four, with even rows', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map(cardColumns)).toEqual([1, 2, 3, 4, 3, 3, 4, 4, 3]);
    expect(cardColumns(0)).toBe(1);
  });
});
