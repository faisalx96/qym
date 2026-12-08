/**
 * r26 D10b-A (owner: one name on both pages): the section that shows the scores of each metric is "Scores" and the
 * section on agreement between passes or runs is "Consistency", on the run page and on the compare view. The ids and
 * hooks stay (`#run-section-overview`, `#run-section-repeat`, `section-averages`, `section-overview`).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { RunPageSkeleton } from '@/features/run-detail/components/StageSkeletons';
import { CompareSkeleton } from '../CompareSkeleton';

const src = (rel: string) => readFileSync(resolve(__dirname, rel), 'utf8');

describe('D10b-A section names', () => {
  it('the compare loading frame uses the loaded titles, on the same hooks', () => {
    const { container } = render(<CompareSkeleton runs={3} />);
    expect(screen.getByRole('region', { name: 'Scores' })).toHaveAttribute('data-part', 'section-averages');
    expect(screen.getByRole('region', { name: 'Consistency' })).toHaveAttribute(
      'data-part',
      'section-overview',
    );
    expect(container.textContent).not.toMatch(/Per-run averages|Overview/);
  });

  it('the run page loading frame titles its first section Scores, on the old id', () => {
    render(
      <MemoryRouter>
        <RunPageSkeleton />
      </MemoryRouter>,
    );
    expect(screen.getByRole('region', { name: 'Scores' })).toHaveAttribute('id', 'run-section-overview');
  });

  it('both navs and both report titles use the same two names', () => {
    const compare = src('../ReportSections.tsx');
    const run = src('../../../run-detail/components/ReportSections.tsx');
    expect(compare).toContain("{ key: 'averages', label: 'Scores' }");
    expect(compare).toContain("{ key: 'overview', label: 'Consistency' }");
    expect(run).toContain("{ id: 'overview', label: 'Scores' }");
    expect(run).toContain("label: 'Consistency' }");
    for (const file of [compare, run]) {
      expect(file).toContain('title="Scores"');
      expect(file).toContain('title="Consistency"');
      expect(file).not.toMatch(/title="Overview"|title="Repeat run analysis"|title=\{`Per-/);
    }
  });
});
