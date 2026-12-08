import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useProject } from '@/api/projects';
import type { Me } from '@/api/types';
import { Bone, Icon, IconButton, Kbd } from '@/ui';
import { useAuth } from './AuthContext';
import { useContentScrollRestoration, useSidebarCollapsed } from './hooks';
import { Breadcrumbs } from './chrome/Breadcrumbs';
import { UserMenu, UserMenuSkeleton } from './chrome/UserMenu';
import { CommandPalette } from './chrome/CommandPalette';
import { GLOBAL_NAV, PLATFORM_NAV, isNavActive, parseRoute, projectNav, type NavItem } from './chrome/nav';
import { ShellSubbarContext } from './ShellSubbar';
import { readLastShape } from './skeletons/lastShape';
import brandIcon from '@/assets/brand/qym-icon.png';
import brandText from '@/assets/brand/qym-text.png';
import styles from './AppShell.module.css';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * Variant A (UX_DECISION.md): persistent left sidebar (brand · global · project
 * pages · Platform for admins · user footer) + 50px topbar (collapse toggle,
 * breadcrumb project switcher, read-only tag, Ctrl/Cmd+K palette). Pages keep their own counts.
 * `main#shell-content` is the only scroller; ≤1023px the sidebar auto-collapses
 * and expands as an overlay, and below 600px the collapsed rail goes too (C134).
 */
export function AppShell() {
  const { me, isAdmin } = useAuth();
  return <ShellView me={me} isAdmin={isAdmin} />;
}

/**
 * The shell while the user loads (skeleton redesign): the same sidebar, topbar and content box as the loaded shell, with
 * the nav it already knows from the URL and from the last session (Platform for an admin), bones for the user and the
 * project name, and the page skeleton inside.
 */
export function ShellSkeleton({ children }: { children: ReactNode }) {
  return (
    <ShellView me={null} isAdmin={readLastShape()?.admin ?? false}>
      {children}
    </ShellView>
  );
}

function ShellView({ me, isAdmin, children }: { me: Me | null; isAdmin: boolean; children?: ReactNode }) {
  const location = useLocation();
  const route = parseRoute(location.pathname);
  // C044: the shell names a project only when the URL has one (a legacy /run/:id link redirects into its project).
  const contextSlug = route.projectSlug;
  const projectQ = useProject(me ? (contextSlug ?? undefined) : undefined, me ?? undefined);
  const project = projectQ.data ?? null;
  // The URL names a project that has not arrived: its nav and switcher render from the slug, so nothing moves later.
  const projectPending = Boolean(contextSlug) && !project && (!me || projectQ.isPending);
  const [collapsed, toggleCollapsed, narrow] = useSidebarCollapsed();
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const contentRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  // The strip under the topbar that a page fills through <ShellSubbar> (the Live activity line).
  const [subbar, setSubbar] = useState<HTMLDivElement | null>(null);
  useContentScrollRestoration(contentRef);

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
  const projectItems = navSlug
    ? projectNav(navSlug).filter((i) => !project || project.is_active || !i.hiddenWhenArchived)
    : [];
  const platformItems = isAdmin ? PLATFORM_NAV : [];
  const onProject = Boolean(navSlug);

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
          <NavSection
            label="Global"
            items={GLOBAL_NAV}
            page={route.page}
            collapsed={sidebarCollapsed}
            activeOverride={onProject ? () => false : undefined}
          />
          {navSlug ? (
            <NavSection
              label={project ? `${project.name} pages` : 'Project pages'}
              title={project ? project.name : <Bone w="10ch" />}
              items={projectItems}
              page={route.page}
              collapsed={sidebarCollapsed}
            />
          ) : null}
          {platformItems.length ? (
            <NavSection
              label="Platform"
              title="Platform"
              items={platformItems}
              page={route.page}
              collapsed={sidebarCollapsed}
              activeOverride={onProject ? () => false : undefined}
            />
          ) : null}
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
  activeOverride,
}: {
  label: string;
  /** The heading over the items; a bone while the project's name loads. */
  title?: ReactNode;
  items: NavItem[];
  page: string;
  collapsed: boolean;
  activeOverride?: (item: NavItem) => boolean;
}) {
  if (!items.length) return null;
  return (
    <nav aria-label={label} className={styles.navSection}>
      {title && !collapsed ? (
        <div className={styles.navTitle} title={typeof title === 'string' ? title : undefined}>
          {title}
        </div>
      ) : null}
      {items.map((item) => {
        const active = activeOverride ? activeOverride(item) : isNavActive(item, page);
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
