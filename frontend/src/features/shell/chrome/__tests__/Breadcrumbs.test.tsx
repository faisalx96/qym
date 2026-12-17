import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Project } from '@/api/types';
import { Breadcrumbs } from '../Breadcrumbs';
import type { RouteContext } from '../nav';

vi.mock('../ProjectSwitcher', () => ({ ProjectSwitcher: () => <span>Project</span> }));

const project = { slug: 'p', name: 'P' } as Project;

function crumbs(page: string, url: string) {
  const route: RouteContext = { page, projectSlug: 'p', runId: null, label: page };
  render(
    <MemoryRouter initialEntries={[url]}>
      <Breadcrumbs route={route} project={project} />
    </MemoryRouter>,
  );
  return within(screen.getByRole('navigation', { name: 'Breadcrumb' }))
    .getAllByRole('listitem')
    .slice(1);
}

describe('Breadcrumbs', () => {
  it.each([
    ['viz-question', 'runs/1'],
    ['viz-compare-question', 'compare'],
  ])('uses the page name without the question key in a %s breadcrumb', (page, parent) => {
    const key = 'abcde01234567890-2';
    const items = crumbs(page, `/projects/p/viz-agent/${parent}/questions/${key}`);
    expect(items.at(-1)).toHaveTextContent(/^Question$/);
  });

  it('E-04: the Environments list reads Experiments › Environments', () => {
    const [experiments, environments] = crumbs('environments', '/projects/p/environments');
    expect(within(experiments!).getByRole('link', { name: 'Experiments' })).toBeInTheDocument();
    expect(environments).toHaveTextContent('Environments');
    expect(within(environments!).getByText('Environments')).toHaveAttribute('aria-current', 'page');
  });

  it('E-05: a dataset item page ends with the item crumb after a dataset link', () => {
    const items = crumbs('datasets', '/projects/p/datasets/d?item=tkt-0001');
    const last = items[items.length - 1]!;
    const before = items[items.length - 2]!;
    const label = within(last).getByText('tkt-0001');
    expect(label).toHaveAttribute('aria-current', 'page');
    expect(label).not.toHaveAttribute('data-mono');
    expect(within(before).getByRole('link')).toHaveAttribute('href', '/projects/p/datasets/d');
  });

  it('a dataset tab below Items reads Datasets › <dataset> › Lineage, the dataset linking to its main page', () => {
    const [datasets, dataset, lineage] = crumbs('datasets', '/projects/p/datasets/d?tab=lineage&v=v2');
    expect(within(datasets!).getByRole('link', { name: 'Datasets' })).toHaveAttribute(
      'href',
      '/projects/p/datasets',
    );
    expect(within(dataset!).getByRole('link')).toHaveAttribute(
      'href',
      '/projects/p/datasets/d?tab=items&v=v2',
    );
    expect(within(lineage!).getByText('Lineage')).toHaveAttribute('aria-current', 'page');
  });

  it('a factory tab below Rules reads Factory › <dataset> › Settings', () => {
    const [factory, dataset, settings] = crumbs('factory', '/projects/p/factory/f1?tab=settings');
    expect(within(factory!).getByRole('link', { name: 'Factory' })).toHaveAttribute(
      'href',
      '/projects/p/factory',
    );
    expect(within(dataset!).getByRole('link')).toHaveAttribute('href', '/projects/p/factory/f1');
    expect(within(settings!).getByText('Settings')).toHaveAttribute('aria-current', 'page');
  });

  it('round 19: a project comparison reads Runs › Compare, as a run reads Runs › <run>', () => {
    const [runs, compare] = crumbs('compare', '/projects/p/compare?runs=a&runs=b');
    expect(within(runs!).getByRole('link', { name: 'Runs' })).toHaveAttribute('href', '/projects/p');
    expect(within(compare!).getByText('compare')).toHaveAttribute('aria-current', 'page');
  });
});
