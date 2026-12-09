import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { cachedRunRow, cachedRunnerState, cachedTargetCount } from '../cached';

const slug = 'demo';

function client(entries: [readonly unknown[], unknown][]) {
  const qc = new QueryClient();
  for (const [key, data] of entries) qc.setQueryData(key, data);
  return qc;
}

describe('performance cache seeds', () => {
  it('finds a run row in the home read or in a runs page', () => {
    const fromHome = client([
      [['project', slug, 'performance', 'home'], { runs: { rows: [{ id: 'r1', number: 4 }] } }],
    ]);
    expect(cachedRunRow(fromHome, slug, 'r1')).toMatchObject({ number: 4 });
    const fromPage = client([
      [['project', slug, 'performance', 'mixed-runs', {}], { rows: [{ id: 'r2', number: 7 }] }],
    ]);
    expect(cachedRunRow(fromPage, slug, 'r2')).toMatchObject({ number: 7 });
    expect(cachedRunRow(fromPage, slug, 'r1')).toBeUndefined();
    expect(cachedRunRow(fromPage, 'other', 'r2')).toBeUndefined();
  });

  it('reads the runner state and the target count from a cached read', () => {
    expect(cachedRunnerState(client([]), slug)).toBeUndefined();
    const key = ['project', slug, 'performance', 'mixed-home'];
    expect(cachedRunnerState(client([[key, { runner: null }]]), slug)).toBe('none');
    expect(cachedRunnerState(client([[key, { runner: { fresh: false } }]]), slug)).toBe('offline');
    expect(cachedRunnerState(client([[key, { runner: { fresh: true } }]]), slug)).toBe('online');
    expect(cachedTargetCount(client([[key, { targets: [{}, {}] }]]), slug)).toBe(2);
    expect(cachedTargetCount(client([[key, {}]]), slug)).toBeUndefined();
  });
});
