import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useProject } from '@/api/projects';
import type { Me } from '@/api/types';
import { Icon, IconButton, Kbd } from '@/ui';
import { KEYS, writeLocal } from '@/lib/storage';
import { toggleTheme, useTheme } from '@/lib/theme';
import { useAuth } from './AuthContext';
import { useContentScrollRestoration, useSidebarCollapsed } from './hooks';
import { Breadcrumbs } from './chrome/Breadcrumbs';
import { UserMenu, UserMenuSkeleton } from './chrome/UserMenu';
import { CommandPalette } from './chrome/CommandPalette';
import { ProjectSwitcher, ProjectSwitcherSkeleton } from './chrome/ProjectSwitcher';
import {
  GLOBAL_NAV,
  HELP_NAV,
  isNavActive,
  parseRoute,
  projectNavGroups,
  projectSettingsNav,
  type NavGroup,
  type NavItem,
} from './chrome/nav';
import { ShellSubbarContext } from './ShellSubbar';
import { useRoutePreload } from './useRoutePreload';
import brandIcon from '@/assets/brand/qym-icon.png';
import brandText from '@/assets/brand/qym-text.png';
import styles from './AppShell.module.css';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * Variant A (UX_DECISION.md): persistent left sidebar + 50px topbar. Inside a project the sidebar has
 * "All projects" and the project switcher at the top, the project pages in four groups (Overview,
 * Evaluate, Data, Production), and Project settings, Docs and Feedback at the bottom, above the account
 * (Admin and Deleted runs are in the account menu). Outside a project: Projects, then Docs and Feedback
 * at the bottom. The topbar has (collapse toggle,
 * breadcrumb project switcher, read-only tag, Ctrl/Cmd+K palette). Pages keep their own counts.
 * `main#shell-content` is the only scroller; ≤1023px the sidebar auto-collapses
 * and expands as an overlay, and below 600px the collapsed rail goes too (C134).
 */
export function AppShell() {
  const { me } = useAuth();
  return <ShellView me={me} />;
}

/**
 * The shell while the user loads (skeleton redesign): the same sidebar, topbar and content box as the loaded shell, with
 * the nav it already knows from the URL, bones for the user and the project name, and the page skeleton inside.
 */
export function ShellSkeleton({ children }: { children: ReactNode }) {
  return <ShellView me={null}>{children}</ShellView>;
}

function ShellView({ me, children }: { me: Me | null; children?: ReactNode }) {
  const location = useLocation();
  const route = parseRoute(location.pathname);
  // C044: the shell names a project only when the URL has one (a legacy /run/:id link redirects into its project).
  const contextSlug = route.projectSlug;
  const projectQ = useProject(me ? (contextSlug ?? undefined) : undefined, me ?? undefined);
  const project = projectQ.data ?? null;
  // The URL names a project that has not arrived: its nav and switcher render from the slug, so nothing moves later.
  const projectPending = Boolean(contextSlug) && !project && (!me || projectQ.isPending);
  // The name a reload's switcher and breadcrumb show while the project loads (ProjectSwitcherSkeleton).
  useEffect(() => {
    if (project) writeLocal(KEYS.projectName(project.slug), project.name);
  }, [project]);
  const [collapsed, toggleCollapsed, narrow] = useSidebarCollapsed();
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const theme = useTheme();
  const contentRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  // The strip under the topbar that a page fills through <ShellSubbar> (the Live activity line).
  const [subbar, setSubbar] = useState<HTMLDivElement | null>(null);
  useContentScrollRestoration(contentRef);
  useRoutePreload(Boolean(me));

  const sidebarCollapsed = narrow ? !overlayOpen : collapsed;

  // Route change: close the overlay sidebar (state adjusted during render) and
  // move focus to the content region.
  const [seenPath, setSeenPath] = useState(location.pathname);
  if (seenPath !== location.pathname) {
    setSeenPath(location.pathname);
    setOverlayOpen(false);
  }
  useEffect(() => {
    contentRef.current?.focus({ preventScroll: true });
  }, [location.pathname]);

  // Overlay sidebar: Escape / outside click close it and return focus to the toggle.
  useEffect(() => {
    if (!narrow || !overlayOpen) return;
    const close = () => {
      setOverlayOpen(false);
      toggleRef.current?.focus();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    const onPointer = (e: PointerEvent) => {
      if (
        sidebarRef.current &&
        !sidebarRef.current.contains(e.target as Node) &&
        !toggleRef.current?.contains(e.target as Node)
      )
        close();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [narrow, overlayOpen]);

  // Ctrl/Cmd+K opens the command palette.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // The URL's project, loaded or pending: its nav renders from the slug, so nothing moves when it arrives.
  const navSlug = project?.slug ?? (projectPending ? contextSlug : null);
  // An archived project hides the pages that exist to change things; a group left empty goes too.
  const projectGroups: NavGroup[] = navSlug
    ? projectNavGroups(navSlug)
        .map((g) => ({
          ...g,
          items: g.items.filter((i) => !project || project.is_active || !i.hiddenWhenArchived),
        }))
        .filter((g) => g.items.length > 0)
    : [];
  const bottomItems: NavItem[] = navSlug ? [projectSettingsNav(navSlug), ...HELP_NAV] : HELP_NAV;

  return (
    <div
      className={styles.shell}
      data-app-shell
      data-collapsed={sidebarCollapsed ? '' : undefined}
      data-narrow={narrow ? '' : undefined}
    >
      <a
        href="#shell-content"
        className={styles.skip}
        onClick={(e) => {
          // The page has a <base href>, so a bare #fragment would navigate to the base URL.
          e.preventDefault();
          const target = document.getElementById('shell-content');
          target?.focus();
          target?.scrollIntoView?.();
        }}
      >
        Skip to content
      </a>
      <aside
        ref={sidebarRef}
        id="qym-sidebar"
        className={styles.sidebar}
        aria-label="Sidebar"
        data-sidebar
        data-user-role={me?.role}
      >
        <div className={styles.sidebarTop}>
          <Link to="/" className={styles.brand} title="Projects">
            <img src={brandIcon} alt="" className={styles.brandIcon} width={32} height={32} />
            <img src={brandText} alt="qym" className={styles.brandName} width={51} height={32} />
          </Link>
        </div>
        <div className={styles.sidebarScroll}>
          {navSlug ? (
            <>
              <div className={styles.projectHead}>
                {!sidebarCollapsed ? (
                  <Link to="/" className={styles.allProjects} data-nav="projects">
                    <Icon name="chevron-left" size={12} />
                    <span>All projects</span>
                  </Link>
                ) : null}
                {project ? (
                  <ProjectSwitcher current={project} variant={sidebarCollapsed ? 'rail' : 'sidebar'} />
                ) : (
                  <ProjectSwitcherSkeleton slug={navSlug} variant={sidebarCollapsed ? 'rail' : 'sidebar'} />
                )}
              </div>
              {projectGroups.map((g) => (
                <NavSection
                  key={g.id}
                  label={g.label}
                  title={g.label}
                  items={g.items}
                  page={route.page}
                  collapsed={sidebarCollapsed}
                  group
                />
              ))}
            </>
          ) : (
            <NavSection
              label="Projects"
              items={GLOBAL_NAV.filter((i) => i.id === 'projects')}
              page={route.page}
              collapsed={sidebarCollapsed}
            />
          )}
          <div className={styles.sidebarBottom}>
            <NavSection
              label={navSlug ? 'Project settings and help' : 'Help'}
              items={bottomItems}
              page={route.page}
              collapsed={sidebarCollapsed}
            />
          </div>
        </div>
        <div className={styles.sidebarFooter}>
          {me ? (
            <UserMenu compact={sidebarCollapsed} placement="top start" />
          ) : (
            <UserMenuSkeleton compact={sidebarCollapsed} />
          )}
        </div>
      </aside>

      <div className={styles.main}>
        <header className={styles.topbar} data-topbar>
          <IconButton
            ref={toggleRef}
            label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            icon={<Icon name="sidebar" size={18} />}
            aria-expanded={!sidebarCollapsed}
            aria-controls="qym-sidebar"
            onPress={() => (narrow ? setOverlayOpen((o) => !o) : toggleCollapsed())}
            data-sidebar-toggle
          />
          <Breadcrumbs route={route} project={project} projectPending={projectPending} />
          <div className={styles.topbarEnd}>
            <IconButton
              label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
              icon={<Icon name={theme === 'light' ? 'moon' : 'sun'} size={16} />}
              onPress={toggleTheme}
              data-theme-toggle
            />
            <button
              type="button"
              className={styles.paletteButton}
              onClick={() => setPaletteOpen(true)}
              aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}
              data-palette-trigger
            >
              <Icon name="search" size={12} />
              <span className={styles.paletteLabel}>Go to</span>
              <Kbd>{isMac ? '⌘K' : 'Ctrl K'}</Kbd>
            </button>
          </div>
        </header>
        <div ref={setSubbar} className={styles.subbar} data-shell-subbar />
        <main
          ref={contentRef}
          id="shell-content"
          className={styles.content}
          tabIndex={-1}
          data-shell-content
          data-shell-pending={me ? undefined : ''}
        >
          <ShellSubbarContext.Provider value={subbar}>{children ?? <Outlet />}</ShellSubbarContext.Provider>
        </main>
      </div>
      {me ? <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} project={project} /> : null}
    </div>
  );
}

function NavSection({
  label,
  title,
  items,
  page,
  collapsed,
  group,
}: {
  label: string;
  title?: string;
  items: NavItem[];
  page: string;
  collapsed: boolean;
  /** A project group: a heading when expanded, a thin line in the collapsed rail. */
  group?: boolean;
}) {
  if (!items.length) return null;
  return (
    <nav aria-label={label} className={styles.navSection} data-group={group ? '' : undefined}>
      {title && !collapsed ? (
        <div className={styles.navTitle} aria-hidden="true">
          {title}
        </div>
      ) : null}
      {items.map((item) => {
        const active = isNavActive(item, page);
        return (
          <Link
            key={item.id}
            to={item.to}
            className={styles.navItem}
            aria-current={active ? 'page' : undefined}
            aria-label={collapsed ? item.label : undefined}
            data-tooltip={collapsed ? item.label : undefined}
            data-collapsed={collapsed ? '' : undefined}
            data-nav={item.id}
          >
            <span className={styles.navIcon}>
              <Icon name={item.icon} size={16} />
            </span>
            {!collapsed ? <span className={styles.navLabel}>{item.label}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}
