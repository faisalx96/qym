import { act, render } from '@testing-library/react';
import { useRef } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { useContentScrollRestoration } from '../hooks';

function Shell() {
  const ref = useRef<HTMLDivElement>(null);
  useContentScrollRestoration(ref);
  return <div ref={ref} data-testid="scroller" />;
}

function setup() {
  const router = createMemoryRouter([{ path: '*', element: <Shell /> }], { initialEntries: ['/p/runs'] });
  const view = render(<RouterProvider router={router} />);
  const el = view.getByTestId('scroller');
  el.scrollTop = 400;
  return { el, router };
}

describe('useContentScrollRestoration', () => {
  it('keeps the scroll when a filter or tab is pushed to the query string', async () => {
    const { el, router } = setup();
    await act(() => router.navigate('/p/runs?tab=items'));
    expect(router.state.location.search).toBe('?tab=items');
    expect(el.scrollTop).toBe(400);
  });

  it('keeps the scroll when the query string is replaced', async () => {
    const { el, router } = setup();
    await act(() => router.navigate('/p/runs?status=failed', { replace: true }));
    expect(router.state.location.search).toBe('?status=failed');
    expect(el.scrollTop).toBe(400);
  });

  it('goes to the top on a push to another page', async () => {
    const { el, router } = setup();
    await act(() => router.navigate('/p/datasets'));
    expect(el.scrollTop).toBe(0);
  });
});
