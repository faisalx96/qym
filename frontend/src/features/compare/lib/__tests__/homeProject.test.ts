import { describe, expect, it } from 'vitest';
import { homeCompareUrl, sharedProjectSlug } from '../homeProject';

describe('sharedProjectSlug', () => {
  it('names the project every run belongs to', () => {
    expect(sharedProjectSlug(['demo', 'demo', 'demo'])).toBe('demo');
  });
  it('is null when the runs differ, one has no project, or there are none', () => {
    expect(sharedProjectSlug(['demo', 'other'])).toBeNull();
    expect(sharedProjectSlug(['demo', null])).toBeNull();
    expect(sharedProjectSlug([undefined, undefined])).toBeNull();
    expect(sharedProjectSlug([])).toBeNull();
  });
});

describe('homeCompareUrl', () => {
  it('moves a global comparison into the project of its runs, keeping the query and the hash', () => {
    expect(homeCompareUrl(['demo', 'demo'], undefined, '?runs=a&runs=b', '#compare-items')).toBe(
      '/projects/demo/compare?runs=a&runs=b#compare-items',
    );
  });
  it('moves a comparison opened in another project', () => {
    expect(homeCompareUrl(['demo', 'demo'], 'other', '?runs=a', '')).toBe('/projects/demo/compare?runs=a');
  });
  it('stays when it is already home or the runs span projects', () => {
    expect(homeCompareUrl(['demo', 'demo'], 'demo', '?runs=a', '')).toBeNull();
    expect(homeCompareUrl(['demo', 'other'], undefined, '?runs=a', '')).toBeNull();
  });
});
