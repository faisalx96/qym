/**
 * S13 (round 27): the Display menu of the Items toolbar is one list in one order on the run page and the compare view:
 * the shared entries first (Text, Item fields), the page-only entries last (Layout, Metric fields).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DISPLAY_LABEL, DISPLAY_ORDER, DisplayMenu } from './DisplayMenu';

const fields = (keys: string[], hidden: string[] = [], onHiddenChange = () => {}) => ({
  keys,
  hidden: new Set(hidden),
  onHiddenChange,
});
const layout = {
  options: [
    { value: 'cards', label: 'Cards' },
    { value: 'heatmap', label: 'Heatmap' },
  ],
  value: 'cards',
  onChange: () => {},
};
const text = { value: 'raw' as const, onChange: () => {} };

/** The entry labels in the order the menu shows them (the switches are radiogroups, the field pickers buttons). */
function shownOrder(container: HTMLElement): string[] {
  const found: Array<[string, Element]> = [];
  for (const label of Object.values(DISPLAY_LABEL)) {
    const el =
      within(container).queryByRole('radiogroup', { name: label }) ??
      within(container).queryByRole('button', { name: new RegExp(`^${label}`) });
    if (el) found.push([label, el]);
  }
  return found
    .sort(([, a], [, b]) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map(([label]) => label);
}

describe('S13: one Display list, one order', () => {
  it('the order is Text, Item fields, then the page-only Layout and Metric fields', () => {
    expect(DISPLAY_ORDER).toEqual(['text', 'itemFields', 'layout', 'metricFields']);
    expect(DISPLAY_ORDER.map((e) => DISPLAY_LABEL[e])).toEqual([
      'Text',
      'Item fields',
      'Layout',
      'Metric fields',
    ]);
  });

  it('the run page: every entry, in that order', () => {
    const { container } = render(
      <DisplayMenu
        text={text}
        itemFields={fields(['domain'])}
        layout={layout}
        metricFields={fields(['judge'])}
      />,
    );
    expect(shownOrder(container)).toEqual(['Text', 'Item fields', 'Layout', 'Metric fields']);
  });

  it('the compare view: the shared entries only, in the same order and with the same controls', () => {
    const { container } = render(<DisplayMenu text={text} itemFields={fields(['domain'])} />);
    expect(shownOrder(container)).toEqual(['Text', 'Item fields']);
    expect(screen.getByRole('radiogroup', { name: 'Text' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Item fields/ })).toBeInTheDocument();
  });

  it('each switch shows its label in its own row and keeps the same accessible name', () => {
    render(<DisplayMenu text={text} layout={layout} />);
    for (const label of ['Text', 'Layout']) {
      const group = screen.getByRole('radiogroup', { name: label });
      const row = group.parentElement as HTMLElement;
      expect(row.firstElementChild).toHaveTextContent(label);
      expect(row.firstElementChild).not.toBe(group);
    }
  });

  it('an empty field list shows no entry', () => {
    const { container } = render(
      <DisplayMenu text={text} itemFields={fields([])} metricFields={fields([])} />,
    );
    expect(shownOrder(container)).toEqual(['Text']);
  });

  it('Item fields writes the hidden keys back', () => {
    const onHiddenChange = vi.fn();
    render(<DisplayMenu text={text} itemFields={fields(['domain', 'tier'], [], onHiddenChange)} />);
    fireEvent.click(screen.getByRole('button', { name: /Item fields/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'tier' }));
    expect(onHiddenChange).toHaveBeenCalledWith(['tier']);
  });

  it('both pages build their Display menu from DisplayMenu', () => {
    const root = resolve(__dirname, '../../..');
    for (const p of [
      'run-detail/components/items/FilterBar.tsx',
      'compare/components/items/ItemsToolbar.tsx',
    ]) {
      const src = readFileSync(resolve(root, p), 'utf8');
      expect(src, p).toMatch(/display=\{[\s\S]*?<DisplayMenu\b/);
      expect(src, p).not.toMatch(
        /<(SegmentedControl|MultiSelect|Switch)\b[^>]*label="(Text|Text mode|Layout)"/,
      );
    }
  });
});
