/**
 * Feedback 22 Nov: "i filter runs list, go inside a run, click runs list again and the filter selection is gone".
 * The runs list remembers its view (filters, sort, page) per project and tab: opened without a view in its URL, it
 * starts from the last one; a URL that carries a view wins; clearing every filter clears the memory.
 */
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { useRunsView } from '../useRunsView';

const KEY = 'qym:runs-view:runs:demo';

function mount(url: string, remember: string | null = 'runs') {
  const first: { statuses?: string[] } = {};
  const view = renderHook(
    () => {
      const hook = useRunsView({ remember: remember ?? undefined });
      first.statuses ??= hook.view.statuses;
      return { ...hook, search: useLocation().search };
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/projects/:slug" element={children} />
          </Routes>
        </MemoryRouter>
      ),
    },
  );
  return { ...view, first };
}

describe('the runs list remembers its view', () => {
  afterEach(() => sessionStorage.clear());

  it('stores the view of the URL and starts from it when the page opens without one', () => {
    const list = mount('/projects/demo?status=STOPPED&sort=time-asc&page=2');
    expect(sessionStorage.getItem(KEY)).toBe(list.result.current.search.slice(1));
    list.unmount();

    const again = mount('/projects/demo');
    // the first render already has the remembered filter: no load of the unfiltered rows
    expect(again.first.statuses).toEqual(['STOPPED']);
    expect(again.result.current.view).toMatchObject({ statuses: ['STOPPED'], sort: 'time-asc', page: 2 });
    expect(again.result.current.search).toBe(list.result.current.search);
  });

  it('keeps the other parameters of the URL when it restores the view', () => {
    sessionStorage.setItem(KEY, 'status=STOPPED');
    const list = mount('/projects/demo?panel=open');
    const params = new URLSearchParams(list.result.current.search);
    expect(params.get('panel')).toBe('open');
    expect(params.getAll('status')).toEqual(['STOPPED']);
  });

  it('a URL with a view wins over the memory', () => {
    sessionStorage.setItem(KEY, 'status=STOPPED');
    const list = mount('/projects/demo?status=COMPLETED');
    expect(list.result.current.view.statuses).toEqual(['COMPLETED']);
    expect(sessionStorage.getItem(KEY)).toBe('status=COMPLETED');
  });

  it('clearing every filter clears the memory, and the cleared list stays cleared', () => {
    sessionStorage.setItem(KEY, 'status=STOPPED');
    const list = mount('/projects/demo');
    expect(list.result.current.view.statuses).toEqual(['STOPPED']);
    act(() => list.result.current.setView({ statuses: [] }));
    expect(list.result.current.view.statuses).toEqual([]);
    expect(list.result.current.search).toBe('');
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('is per project, and a page that does not ask for it neither reads nor writes', () => {
    sessionStorage.setItem('qym:runs-view:runs:other', 'status=STOPPED');
    expect(mount('/projects/demo').result.current.view.statuses).toEqual([]);

    sessionStorage.setItem(KEY, 'status=STOPPED');
    const charts = mount('/projects/demo?status=COMPLETED', null);
    expect(sessionStorage.getItem(KEY)).toBe('status=STOPPED');
    charts.unmount();
    expect(mount('/projects/demo', null).result.current.view.statuses).toEqual([]);
  });

  it('drops a stored value that names no filter of this build', () => {
    sessionStorage.setItem(KEY, 'gone=1');
    const list = mount('/projects/demo');
    expect(list.result.current.search).toBe('');
  });
});
