import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Card, EmptyState, ErrorState, Icon, Text } from '@/ui';
import { DocsArticleSkeleton } from '@/features/shell/skeletons/pages';
import { docsPath, type DocsHeading } from './content';
import { DocsArticle, scrollToHeading } from './DocsArticle';
import { DocsNav } from './DocsNav';
import { useDocsPage } from './useDocsPage';
import { useScrollSpy } from './useScrollSpy';
import styles from './DocsPage.module.css';

function Toc({ headings, active }: { headings: DocsHeading[]; active: string | null }) {
  const { pathname } = useLocation();
  if (!headings.length) return null;
  return (
    <nav aria-label="On this page" className={styles.toc} data-docs-toc>
      <p className={styles.tocTitle}>On this page</p>
      <ul>
        {headings.map((h) => (
          <li key={h.id}>
            <Link
              to={{ pathname, hash: h.id }}
              replace
              data-level={h.level}
              aria-current={active === h.id ? 'location' : undefined}
              onClick={(e) => {
                if (scrollToHeading(h.id, true)) {
                  e.preventDefault();
                  history.replaceState(
                    history.state,
                    '',
                    `${window.location.pathname}${window.location.search}#${h.id}`,
                  );
                }
              }}
            >
              {h.text}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** /docs/:section/:page — nav · article · TOC (hybrid layout), search popover with `/`. */
export function DocsPage() {
  const state = useDocsPage();
  const { ref, payload, prev, next } = state;
  const active = useScrollSpy(state.headingIds, payload !== undefined && payload !== null);
  const [navOpen, setNavOpen] = useState(false);
  const h1 = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const first = useRef(true);

  // New page: move focus to the article (screen readers announce the new h1), unless a deep-link heading was asked.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!window.location.hash) h1.current?.focus({ preventScroll: true });
  }, [ref.key]);
  // Keep the current page visible in the sticky nav rail. Only the rail scrolls: scrollIntoView would also scroll the
  // shell scroller when the rail runs past the visible area, moving the new page off its top.
  useEffect(() => {
    const link = navRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    const rail = navRef.current?.parentElement;
    if (!link || !rail || rail.scrollHeight <= rail.clientHeight) return;
    const box = rail.getBoundingClientRect();
    const at = link.getBoundingClientRect();
    if (at.top < box.top) rail.scrollTop += at.top - box.top;
    else if (at.bottom > box.bottom) rail.scrollTop += at.bottom - box.bottom;
  }, [ref.key]);

  const headings: DocsHeading[] = payload ? payload.headings : [];

  return (
    <div className={styles.page} data-docs-page>
      <DocsNav
        current={ref}
        open={navOpen}
        onToggle={() => setNavOpen((o) => !o)}
        onNavigate={() => setNavOpen(false)}
        navRef={navRef}
      />
      <div className={styles.main} aria-busy={payload === undefined || undefined}>
        <div ref={h1} tabIndex={-1} className={styles.focusTarget}>
          {payload === undefined ? (
            <DocsArticleSkeleton page={ref} />
          ) : payload === null && state.error ? (
            <ErrorState
              error={state.error}
              title={`Couldn’t load ${ref.title}`}
              onRetry={() => window.location.reload()}
              compact
            />
          ) : payload === null ? (
            <article>
              <p className={styles.notWrittenEyebrow}>{ref.sectionTitle}</p>
              <EmptyState
                icon={<Icon name="warning" />}
                title={ref.title}
                body="This page hasn’t been written yet."
              />
            </article>
          ) : (
            <>
              <details className={styles.tocNarrow}>
                <summary>On this page</summary>
                <Toc headings={headings} active={active} />
              </details>
              <DocsArticle
                hast={payload.hast}
                footer={
                  <nav aria-label="Previous and next page" className={styles.pager}>
                    {prev ? (
                      <Card to={docsPath(prev)} compact className={styles.prev}>
                        <span className={styles.pagerLabel}>Previous</span>
                        <span className={styles.pagerTitle}>{prev.title}</span>
                      </Card>
                    ) : (
                      <span />
                    )}
                    {next ? (
                      <Card to={docsPath(next)} compact className={styles.next}>
                        <span className={styles.pagerLabel}>Next</span>
                        <span className={styles.pagerTitle}>{next.title}</span>
                      </Card>
                    ) : null}
                  </nav>
                }
              />
            </>
          )}
        </div>
        <Text variant="sm" tone="muted" className={styles.hint} aria-hidden="true">
          Press / to search
        </Text>
      </div>
      <div className={styles.tocRail}>
        <Toc headings={headings} active={active} />
      </div>
    </div>
  );
}
