/** lazyPage (nav polish): the route skeleton while the chunk loads, and a loaded chunk renders in the first frame. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { loader } from '@/lib/once';
import { ToastProvider } from '@/ui/Toast';
import { lazyPage } from '../lazyPage';

function Page({ name = 'page' }: { name?: string }) {
  return <h1>Loaded {name}</h1>;
}

function at(url: string, el: React.ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <MemoryRouter initialEntries={[url]}>{el}</MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('lazyPage', () => {
  it('shows the route skeleton of the URL while the chunk loads, never generic lines', async () => {
    let resolve!: (m: { Page: typeof Page }) => void;
    const Lazy = lazyPage(
      loader(() => new Promise<{ Page: typeof Page }>((r) => (resolve = r))),
      'Page',
    );
    at('/projects/alpha/settings', <Lazy />);
    const frames = screen.getAllByRole('status');
    expect(frames.map((f) => f.getAttribute('aria-label'))).not.toContain('Loading page');
    expect(screen.queryByText('Loaded page')).toBeNull();
    resolve({ Page });
    expect(await screen.findByRole('heading', { name: 'Loaded page' })).toBeInTheDocument();
  });

  it('renders a chunk that has arrived in the first frame, with its props', async () => {
    const load = loader(() => Promise.resolve({ Page }));
    await load();
    const Lazy = lazyPage(load, 'Page');
    at('/projects/alpha/settings', <Lazy name="at once" />);
    // Synchronous: no Suspense fallback committed, no await.
    expect(screen.getByRole('heading', { name: 'Loaded at once' })).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('a failed load is retried by the next call', async () => {
    let calls = 0;
    const load = loader(() =>
      ++calls === 1 ? Promise.reject(new Error('offline')) : Promise.resolve({ Page }),
    );
    await expect(load()).rejects.toThrow('offline');
    await expect(load()).resolves.toEqual({ Page });
    expect(load.value).toEqual({ Page });
    expect(calls).toBe(2);
  });
});
