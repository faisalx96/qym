/** The Factory route skeletons draw the loaded page's frame, with one loading status and the URL's tab. */
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { FactoryRouteSkeleton } from '../FactorySkeleton';

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <FactoryRouteSkeleton />
    </MemoryRouter>,
  );
}

function onlyStatus(container: HTMLElement, label: string) {
  const status = container.querySelectorAll('[role="status"]');
  expect(status).toHaveLength(1);
  expect(status[0]).toHaveAttribute('aria-label', label);
}

describe('factory route skeletons', () => {
  it('the list draws the real header and the dataset cards', () => {
    const { container } = renderAt('/projects/alpha/factory');
    expect(screen.getByRole('heading', { level: 1, name: 'Factory' })).toBeInTheDocument();
    expect(screen.getByText('Connect dataset')).toBeInTheDocument();
    onlyStatus(container, 'Loading the factory');
  });

  it.each([
    ['', 'Rules', 'Loading rules'],
    ['?tab=categories', 'Categories', 'Loading categories'],
    ['?tab=generation', 'Generation', 'Loading jobs'],
    ['?tab=access', 'Access', 'Loading access'],
    ['?tab=settings', 'Settings', 'Loading settings'],
  ])('the detail page selects the URL tab %s', (query, tab, label) => {
    const { container } = renderAt(`/projects/alpha/factory/f1${query}`);
    expect(screen.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByText('Generate data').length).toBeGreaterThan(0);
    onlyStatus(container, label);
  });

  it('the rules tab draws the real column headers', () => {
    renderAt('/projects/alpha/factory/f1');
    for (const name of ['Rule', 'Status', 'Categories', 'Group', 'Source', 'Added'])
      expect(screen.getAllByText(name).length).toBeGreaterThan(0);
  });
});
