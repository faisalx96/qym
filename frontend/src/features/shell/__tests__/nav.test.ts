import { describe, expect, it } from 'vitest';
import { HELP_NAV, isNavActive, parseRoute, projectNav, projectNavGroups, projectSettingsNav } from '../chrome/nav';
import { slugify } from '../dialogs/CreateProjectDialog';
import { wordDiff } from '../settings/PromptsTab';

describe('parseRoute', () => {
  it('reads project pages and run ids with slashes', () => {
    expect(parseRoute('/projects/demo')).toMatchObject({ page: 'runs', projectSlug: 'demo' });
    expect(parseRoute('/projects/demo/settings')).toMatchObject({
      page: 'settings',
      label: 'Project settings',
    });
    expect(parseRoute('/projects/demo/runs/a/b/c')).toMatchObject({ page: 'run-detail', runId: 'a/b/c' });
    expect(parseRoute('/projects/demo/runs/a%2Fb/analyzer')).toMatchObject({
      page: 'analyzer',
      runId: 'a/b',
    });
    expect(parseRoute('/projects/demo/experiments/queue')).toMatchObject({ page: 'experiments-queue' });
    expect(parseRoute('/projects/demo/datasets/x/y')).toMatchObject({ page: 'datasets' });
    expect(parseRoute('/')).toMatchObject({ page: 'projects' });
    expect(parseRoute('/run/x/y')).toMatchObject({ page: 'run-detail', runId: 'x/y', projectSlug: null });
    expect(parseRoute('/docs-guide')).toMatchObject({ page: 'docs' });
    expect(parseRoute('/trash')).toMatchObject({ page: 'trash', label: 'Deleted runs' });
  });
  it('shows Viz agent for its question links unless the project switches it off', () => {
    const item = projectNav('demo').find((entry) => entry.id === 'viz-agent')!;
    expect(isNavActive(item, parseRoute('/projects/demo/viz-agent/runs/1/questions/abcd').page)).toBe(true);
    expect(isNavActive(item, parseRoute('/projects/demo/viz-agent/compare/questions/abcd').page)).toBe(true);
    expect(projectNav('demo', false)).not.toContainEqual(item);
  });
  it('maps child routes onto parent nav items', () => {
    const nav = projectNav('demo');
    const runs = nav.find((n) => n.id === 'runs')!;
    expect(isNavActive(runs, 'run-detail')).toBe(true);
    expect(
      isNavActive(
        nav.find((n) => n.id === 'experiments')!,
        'experiments-queue',
      ),
    ).toBe(true);
    expect(
      isNavActive(
        nav.find((n) => n.id === 'analysis')!,
        'analyzer',
      ),
    ).toBe(true);
    expect(isNavActive(runs, 'charts')).toBe(false);
  });
});

describe('helpers', () => {
  it('slugs', () => {
    expect(slugify('Customer Support Bot!')).toBe('customer-support-bot');
  });
  it('word diff marks additions and deletions', () => {
    const d = wordDiff('a b c', 'a x c');
    expect(d.filter((p) => p.kind === 'del').map((p) => p.text)).toEqual(['b']);
    expect(d.filter((p) => p.kind === 'add').map((p) => p.text)).toEqual(['x']);
  });
  it('word diff marks one changed word in a long prompt, not the whole prompt (round 11)', () => {
    const base = Array.from({ length: 1800 }, (_, i) => `word${i}`).join(' ');
    const d = wordDiff(base, base.replace('word900', 'changed'));
    expect(d.filter((p) => p.kind === 'del').map((p) => p.text)).toEqual(['word900']);
    expect(d.filter((p) => p.kind === 'add').map((p) => p.text)).toEqual(['changed']);
  });
});

describe('sidebar groups', () => {
  it('splits the project pages into Overview, Evaluate, Data and Production', () => {
    const groups = projectNavGroups('demo');
    expect(groups.map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([
      ['Overview', ['overview', 'charts']],
      ['Evaluate', ['runs', 'experiments', 'analysis', 'bookmarks']],
      ['Data', ['datasets', 'reviews', 'factory']],
      ['Production', ['live', 'performance', 'viz-agent']],
    ]);
  });
  it('keeps the flat list for the command palette: the groups in order, then Project settings', () => {
    const flat = projectNav('demo').map((i) => i.id);
    expect(flat).toEqual([...projectNavGroups('demo').flatMap((g) => g.items.map((i) => i.id)), 'settings']);
    expect(projectSettingsNav('demo').to).toBe('/projects/demo/settings');
  });
  it('puts only Docs and Feedback in the help links', () => {
    expect(HELP_NAV.map((i) => i.id)).toEqual(['docs', 'feedback']);
  });
});
