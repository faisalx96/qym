/** routeChunks (nav polish): an app path maps to the modules its page needs, so a link's intent preloads them. */
import { describe, expect, it } from 'vitest';
import { loadBookmarkGroupPage } from '@/features/bookmarks/chunks';
import { loadDatasetComparePage, loadDatasetDetailPage } from '@/features/datasets/chunks';
import { loadExperimentDetailPage, loadLaunchPage } from '@/features/experiments/lazy';
import { loadFactoryDetailPage } from '@/features/factory/chunks';
import { appPathOf, CHUNKS, chunksForPath } from '../routeChunks';

describe('chunksForPath', () => {
  it.each([
    ['/projects/a/overview', [CHUNKS.overview]],
    ['/projects/a/charts', [CHUNKS.charts]],
    ['/projects/a/runs/r1', [CHUNKS.runDetail]],
    ['/projects/a/experiments', [CHUNKS.experiments]],
    ['/projects/a/experiments/queue', [CHUNKS.queue]],
    ['/projects/a/experiments/new', [CHUNKS.experiments, loadLaunchPage]],
    ['/projects/a/experiments/e1', [CHUNKS.experiments, loadExperimentDetailPage]],
    ['/projects/a/datasets/d1', [CHUNKS.datasets, loadDatasetDetailPage]],
    ['/projects/a/datasets/d1/compare', [CHUNKS.datasets, loadDatasetComparePage]],
    ['/projects/a/bookmarks/g1', [CHUNKS.bookmarks, loadBookmarkGroupPage]],
    ['/projects/a/factory/f1', [CHUNKS.factory, loadFactoryDetailPage]],
    ['/projects/a/live/turns/t1', [CHUNKS.live]],
    ['/projects/a/performance/runner', [CHUNKS.performance]],
    ['/feedback/new', [CHUNKS.feedback]],
    ['/docs/start/intro', [CHUNKS.docs]],
    ['/login', [CHUNKS.login]],
  ])('%s', (path, expected) => {
    expect(chunksForPath(path)).toEqual(expected);
  });

  it('pages in the entry chunk need nothing', () => {
    expect(chunksForPath('/projects/a')).toEqual([]);
    expect(chunksForPath('/')).toEqual([]);
  });
});

describe('appPathOf', () => {
  const a = (href: string, attrs: Record<string, string> = {}) => {
    const el = document.createElement('a');
    el.href = href;
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  };
  it('reads in-app links and skips the others', () => {
    expect(appPathOf(a('/projects/a/charts?x=1'))).toBe('/projects/a/charts');
    expect(appPathOf(a('https://example.com/projects/a'))).toBeNull();
    expect(appPathOf(a('/projects/a', { target: '_blank' }))).toBeNull();
    expect(appPathOf(a('/files/x.json', { download: '' }))).toBeNull();
  });
});
