/**
 * Every page route has a route skeleton (nav polish): the auth gate, the project gate and each lazy page's chunk all
 * draw RouteSkeleton, and a route it does not know would show a blank main area. This walks the router's own route
 * table, so a new route fails here until it has a skeleton (or a sample URL below).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Navigate, type RouteObject } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { routes } from '@/app/router';
import { FIRST_PAGE } from '@/features/docs/content';
import { DocsRedirect } from '@/features/docs/DocsRedirect';
import { LegacyRunRedirect } from '@/features/shell/LegacyRunRedirect';
import { NotFound } from '@/features/shell/NotFound';
import { RunsIndexRedirect } from '@/features/shell/RunsIndexRedirect';
import { ToastProvider } from '@/ui/Toast';
import { RouteSkeleton } from '../RouteSkeleton';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** Elements that only redirect or report a missing page: they draw no page of their own. */
const NOT_PAGES = new Set<unknown>([Navigate, DocsRedirect, LegacyRunRedirect, NotFound, RunsIndexRedirect]);

/** Concrete URLs for the patterns with parameters or a splat (each splat's pages). */
const SAMPLES: Record<string, string[]> = {
  '/admin/:tab': ['/admin/runs', '/admin/projects', '/admin/users', '/admin/maintenance', '/admin/feedback'],
  '/feedback/:ref': ['/feedback/FB-12', '/feedback/3f1c2a4e-draft'],
  '/docs/:section/:page': [`/docs/${FIRST_PAGE.section}/${FIRST_PAGE.page}`],
  '/projects/:slug': ['/projects/alpha'],
  '/projects/:slug/overview': ['/projects/alpha/overview'],
  '/projects/:slug/charts': ['/projects/alpha/charts'],
  '/projects/:slug/experiments/queue': ['/projects/alpha/experiments/queue'],
  '/projects/:slug/experiments': ['/projects/alpha/experiments'],
  '/projects/:slug/experiments/*': ['/projects/alpha/experiments/new', '/projects/alpha/experiments/exp-1'],
  '/projects/:slug/environments/*': ['/projects/alpha/environments', '/projects/alpha/environments/env-1'],
  '/projects/:slug/datasets': ['/projects/alpha/datasets'],
  '/projects/:slug/datasets/*': [
    '/projects/alpha/datasets/qa-set',
    '/projects/alpha/datasets/qa-set?item=i1',
    '/projects/alpha/datasets/qa-set/compare',
  ],
  '/projects/:slug/analysis': ['/projects/alpha/analysis'],
  '/projects/:slug/reviews': ['/projects/alpha/reviews'],
  '/projects/:slug/bookmarks': ['/projects/alpha/bookmarks'],
  '/projects/:slug/bookmarks/*': ['/projects/alpha/bookmarks/g1', '/projects/alpha/bookmarks/g1?show=notes'],
  '/projects/:slug/factory': ['/projects/alpha/factory'],
  '/projects/:slug/factory/*': ['/projects/alpha/factory/f1', '/projects/alpha/factory/f1?tab=rules'],
  '/projects/:slug/compare': ['/projects/alpha/compare'],
  '/projects/:slug/settings': ['/projects/alpha/settings'],
  '/projects/:slug/live': ['/projects/alpha/live'],
  '/projects/:slug/live/worker': ['/projects/alpha/live/worker'],
  '/projects/:slug/live/turns': ['/projects/alpha/live/turns'],
  '/projects/:slug/live/turns/*': ['/projects/alpha/live/turns/t-1'],
  '/projects/:slug/performance': ['/projects/alpha/performance'],
  '/projects/:slug/performance/new': ['/projects/alpha/performance/new'],
  '/projects/:slug/performance/runner': ['/projects/alpha/performance/runner'],
  '/projects/:slug/performance/targets': ['/projects/alpha/performance/targets'],
  '/projects/:slug/performance/runs/:runId': ['/projects/alpha/performance/runs/pr-1'],
  '/projects/:slug/viz-agent': ['/projects/alpha/viz-agent'],
  '/projects/:slug/viz-agent/new': ['/projects/alpha/viz-agent/new'],
  '/projects/:slug/viz-agent/environments': ['/projects/alpha/viz-agent/environments'],
  '/projects/:slug/viz-agent/settings': ['/projects/alpha/viz-agent/settings'],
  '/projects/:slug/viz-agent/runs/:runId': ['/projects/alpha/viz-agent/runs/1'],
  '/projects/:slug/viz-agent/runs/:runId/questions/:key': ['/projects/alpha/viz-agent/runs/1/questions/abcd'],
  '/projects/:slug/viz-agent/compare': ['/projects/alpha/viz-agent/compare'],
  '/projects/:slug/viz-agent/compare/questions/:key': ['/projects/alpha/viz-agent/compare/questions/abcd'],
  '/projects/:slug/runs/*': ['/projects/alpha/runs/run-1'],
};

function join(base: string, path: string | undefined): string {
  if (!path) return base || '/';
  if (path.startsWith('/')) return path;
  return `${base.replace(/\/$/, '')}/${path}`;
}

/** Every route that draws a page, as its full pattern. */
function pagePatterns(list: RouteObject[], base = ''): string[] {
  const out: string[] = [];
  for (const r of list) {
    const full = r.index ? base || '/' : join(base, r.path);
    if (r.children?.length) {
      out.push(...pagePatterns(r.children, full));
      continue;
    }
    const el = r.element as ReactElement | undefined;
    if (!el || NOT_PAGES.has(el.type)) continue;
    out.push(full);
  }
  return out;
}

function renderAt(url: string) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <MemoryRouter initialEntries={[url]}>
          <RouteSkeleton />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const patterns = pagePatterns(routes);
const urls = patterns.flatMap((p) => SAMPLES[p] ?? [p]);

describe('route skeleton coverage', () => {
  it('finds the page routes, and every pattern with a parameter has sample URLs', () => {
    expect(patterns.length).toBeGreaterThan(30);
    const missing = patterns.filter((p) => /[:*]/.test(p) && !SAMPLES[p]);
    expect(missing).toEqual([]);
  });

  it.each(urls)('%s draws its own frame', (url) => {
    const { container } = renderAt(url);
    const status = container.querySelectorAll('[role="status"]');
    expect(status.length).toBeGreaterThan(0);
    const labels = Array.from(status, (s) => s.getAttribute('aria-label') ?? '');
    expect(labels).not.toContain('Loading page');
    // A frame, not a blank box: the page's header text or its bones.
    const text = (container.textContent ?? '').trim();
    expect(text.length + container.querySelectorAll('[data-bone]').length).toBeGreaterThan(0);
  });
});
