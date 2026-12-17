import { useEffect, useMemo } from 'react';
import { Outlet, useLocation, useParams } from 'react-router-dom';
import { useProject, isNoAccess, isNotFound } from '@/api/projects';
import { KEYS, writeLocal } from '@/lib/storage';
import { EmptyState } from '@/ui';
import { useAuth } from './AuthContext';
import { ProjectContext, type ProjectValue } from './ProjectContext';
import { ProjectNotFound } from './ProjectNotFound';
import { ArchivedBanner } from './ArchivedBanner';
import { RouteSkeleton } from './skeletons/RouteSkeleton';

/** Pages where the archived banner shows (shell.js ARCHIVED_NOTICE_PAGES). */
const ARCHIVED_NOTICE =
  /^(|overview|live(\/.*)?|charts|models|datasets(\/.*)?|settings|runs\/.*|experiments(\/.*)?|environments(\/.*)?|bookmarks(\/.*)?|factory(\/.*)?|performance(\/.*)?|viz-agent(\/.*)?)$/;
/** Pages an archived project does not have (server 404s them). */
const ARCHIVED_HIDDEN = /^(analysis|reviews)$/;

/**
 * Resolves the project from me.projects or GET /v1/projects/by-slug; provides
 * readOnly for archived projects and Viewers; renders the Not Found / Access Denied panel.
 */
export function ProjectLayout() {
  const { slug = '' } = useParams();
  const { me, isAdmin } = useAuth();
  const query = useProject(slug, me);
  const location = useLocation();
  const sub = location.pathname.replace(/^.*?\/projects\/[^/]+\/?/, '').replace(/\/$/, '');

  useEffect(() => {
    if (query.data?.is_active) writeLocal(KEYS.lastProjectSlug, slug);
  }, [query.data, slug]);

  const value = useMemo<ProjectValue | null>(() => {
    if (!query.data) return null;
    const p = query.data;
    const archived = !p.is_active;
    // A Viewer reads every page and changes nothing (C033); the archived banner stays tied to archived.
    const viewer = !isAdmin && p.role === 'VIEWER';
    return {
      project: p,
      slug,
      readOnly: archived || viewer,
      archived,
      viewer,
      canManage: isAdmin || p.role === 'MANAGER',
      isAdmin,
    };
  }, [query.data, slug, isAdmin]);

  // The page's own skeleton while the project resolves (skeleton redesign): no blank frame, no generic lines.
  if (query.isPending) return <RouteSkeleton />;
  if (query.isError || !value) {
    const kind = isNoAccess(query.error) ? 'forbidden' : isNotFound(query.error) ? 'not_found' : 'error';
    return <ProjectNotFound slug={slug} kind={kind} error={query.error} onRetry={() => query.refetch()} />;
  }
  if (value.project.viz_agent_enabled === false && /^viz-agent(\/|$)/.test(sub)) {
    return (
      <EmptyState
        title="Viz agent is switched off"
        body="An operator has switched this area off on the platform. Runs and results are kept and show again when it is switched back on."
      />
    );
  }
  if (value.archived && ARCHIVED_HIDDEN.test(sub)) {
    return <ProjectNotFound slug={slug} kind="not_found" archived />;
  }
  return (
    <ProjectContext.Provider key={slug} value={value}>
      {value.archived && ARCHIVED_NOTICE.test(sub) ? <ArchivedBanner project={value.project} /> : null}
      <Outlet />
    </ProjectContext.Provider>
  );
}
