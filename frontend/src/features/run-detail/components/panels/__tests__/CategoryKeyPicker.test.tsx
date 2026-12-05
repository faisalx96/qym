/** r23: the category key picker of both Categories sections is the section nav's metric control recipe. */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CategoryKeyPicker } from '../CategoryKeyPicker';

const few = [
  { key: 'area', count: 12 },
  { key: 'level', count: 3 },
];
const many = Array.from({ length: 9 }, (_, i) => ({ key: `key_${i}`, count: i + 1 }));

describe('CategoryKeyPicker (r23)', () => {
  it('puts a visible "Category" label before the segments, one per key, with the key name only', () => {
    const { container } = render(
      <CategoryKeyPicker keys={few} value="area" onChange={() => {}} width={1600} />,
    );
    const picker = container.querySelector('[data-part="category-picker"]')!;
    expect(picker.firstElementChild!.textContent).toBe('Category');
    const group = screen.getByRole('radiogroup', { name: 'Category' });
    const radios = within(group).getAllByRole('radio');
    // no count badge: an option's name is the key alone
    expect(radios).toHaveLength(2);
    expect(within(group).getByRole('radio', { name: 'area' })).toBeTruthy();
    expect(within(group).getByRole('radio', { name: 'level' })).toBeTruthy();
    expect(group.textContent).not.toMatch(/\d/);
    expect(group.querySelector('[class*=countTile], [data-part="count-tile"]')).toBeNull();
  });

  it('marks the chosen key and reports a new pick', () => {
    const onChange = vi.fn();
    render(<CategoryKeyPicker keys={few} value="area" onChange={onChange} width={1600} />);
    expect(screen.getByRole('radio', { name: 'area' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'level' })).not.toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'level' }));
    expect(onChange).toHaveBeenCalledWith('level');
  });

  it('turns into one Select for many keys, and for few keys that do not fit the column', () => {
    const { container, rerender } = render(
      <CategoryKeyPicker keys={many} value="key_0" onChange={() => {}} width={2400} />,
    );
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.getByRole('button', { name: /Category/ }).textContent).toContain('key_0');
    expect(container.querySelector('[data-part="category-picker"]')!.firstElementChild!.textContent).toBe(
      'Category',
    );
    rerender(<CategoryKeyPicker keys={few} value="level" onChange={() => {}} width={300} />);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.getByRole('button', { name: /Category/ }).textContent).toContain('level');
  });

  it('shows nothing for a single key', () => {
    const { container } = render(
      <CategoryKeyPicker keys={few.slice(0, 1)} value="area" onChange={() => {}} width={1600} />,
    );
    expect(container.innerHTML).toBe('');
  });
});
