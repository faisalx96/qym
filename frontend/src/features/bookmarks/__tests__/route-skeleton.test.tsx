/** The Bookmarks route skeletons draw the loaded page's frame, with one loading status. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { ToastProvider } from '@/ui/Toast';
import { BookmarksRouteSkeleton } from '../BookmarksSkeleton';

function renderAt(url: string) {
  return render(
    // The app's providers: the group's runs frame is the Runs page's own table.
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <MemoryRouter initialEntries={[url]}>
          <BookmarksRouteSkeleton />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('bookmarks route skeletons', () => {
  it('the list draws the real header and the group cards', () => {
    const { container } = renderAt('/projects/alpha/bookmarks');
    expect(screen.getByRole('heading', { level: 1, name: 'Bookmarks' })).toBeInTheDocument();
    expect(screen.getByText('New group')).toBeInTheDocument();
    const status = container.querySelectorAll('[role="status"]');
    expect(status).toHaveLength(1);
    expect(status[0]).toHaveAttribute('aria-label', 'Loading bookmarks');
    expect(container.querySelectorAll('li')).toHaveLength(4);
  });

  it('a group draws its runs table by default', () => {
    const { container } = renderAt('/projects/alpha/bookmarks/g1');
    const status = container.querySelectorAll('[role="status"]');
    expect(status).toHaveLength(1);
    expect(status[0]).toHaveAttribute('aria-label', 'Loading runs');
    expect(screen.getByText('Notes')).toBeInTheDocument();
  });

  it('a group draws its bookmark cards with ?show=notes', () => {
    const { container } = renderAt('/projects/alpha/bookmarks/g1?show=notes');
    const status = container.querySelectorAll('[role="status"]');
    expect(status).toHaveLength(1);
    expect(status[0]).toHaveAttribute('aria-label', 'Loading bookmarks');
    expect(container.querySelectorAll('li')).toHaveLength(3);
  });
});
