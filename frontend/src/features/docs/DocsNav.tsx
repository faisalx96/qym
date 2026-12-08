/**
 * The docs navigation rail: search, then every section and page from the IA. The page draws it, and the route
 * skeleton draws the same rail (inert) while the docs chunk loads, so the rail never moves.
 */
import type { Ref } from 'react';
import { Link } from 'react-router-dom';
import { Icon, type IconName } from '@/ui';
import { SECTIONS, docsPath } from './content';
import { DocsSearch } from './DocsSearch';
import styles from './DocsPage.module.css';

const SECTION_ICON: Record<string, IconName> = {
  rocket: 'sparkles',
  grid: 'grid',
  code: 'review',
  terminal: 'flask',
};

interface DocsNavProps {
  current: { section: string; page: string };
  open?: boolean;
  onToggle?: () => void;
  onNavigate?: () => void;
  navRef?: Ref<HTMLElement>;
  /** Extra attributes for the rail (the skeleton passes `inert`). */
  railProps?: Record<string, string>;
}

export function DocsNav({ current, open = false, onToggle, onNavigate, navRef, railProps }: DocsNavProps) {
  return (
    <aside className={styles.nav} {...railProps}>
      <button
        type="button"
        className={styles.navToggle}
        aria-expanded={open}
        aria-controls="docs-nav"
        onClick={onToggle}
      >
        <Icon name="menu" size={14} /> Browse docs
      </button>
      <nav
        id="docs-nav"
        ref={navRef}
        aria-label="Documentation"
        className={styles.navBody}
        data-open={open || undefined}
      >
        <DocsSearch />
        {SECTIONS.map((s) => (
          <section key={s.id} className={styles.section}>
            <h2 className={styles.sectionTitle}>
              <Icon name={SECTION_ICON[s.icon] ?? 'book'} size={14} /> {s.title}
            </h2>
            <ul>
              {s.pages.map((p) => (
                <li key={p.id}>
                  <Link
                    to={docsPath({ section: s.id, page: p.id })}
                    aria-current={s.id === current.section && p.id === current.page ? 'page' : undefined}
                    onClick={onNavigate}
                  >
                    {p.title}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </nav>
    </aside>
  );
}
