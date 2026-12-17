import { useLayoutEffect, useMemo, useRef } from 'react';
import { runPath } from '@/app/routes';
import { useAnalysisFeed } from '../run-detail/components/investigation/useInvestigation';
import { Navigate, useNavigationType } from 'react-router-dom';
import { useRunSummary } from '@/api/analysis';
import { useDocumentTitle } from '@/features/shell/hooks';
import { useProjectContext } from '@/features/shell/ProjectContext';
import { AnalyzerFrame } from './AnalyzerFrame';
import { GuidanceArea } from './GuidanceArea';
import { ProjectLanding } from './ProjectLanding';
import { RunShell } from './RunShell';
import { useAnalyzerRoute } from './useAnalyzerRoute';
import { scrollShellToTop } from '@/lib/keepInPlace';

/** /projects/:slug/analysis[?run=&pass=&metric=&scope=] — the auto-analysis workspace. */
export function AnalyzerPage() {
  const { slug, canManage, readOnly } = useProjectContext();
  const route = useAnalyzerRoute();
  const feed = useAnalysisFeed(route.runId, route.scope === 'run' && !readOnly);
  const runName = useRunSummary(route.runId || undefined).data?.run;
  useDocumentTitle(runName ? `Auto-analysis · ${runName.run_name || runName.run_id}` : 'Auto-analysis');
  const manage = canManage && !readOnly;
  const scope = useMemo(() => ({ slug, runId: route.runId || undefined }), [slug, route.runId]);

  // `?run=` and the pass picked on the pass list swap the whole page on the same pathname, where the shell keeps the
  // scroll offset (it does so for the tabs and the pass select). Opening another run, or the workspace from the pass
  // list, starts at the top, except on Back / Forward, where the shell restores the offset the reader left.
  const navigationType = useNavigationType();
  const last = useRef({ runId: route.runId, pass: route.pass });
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { runId: route.runId, pass: route.pass };
    const swapped = was.runId !== route.runId || (was.pass == null && route.pass != null);
    if (!swapped || navigationType === 'POP') return;
    scrollShellToTop();
  }, [route.runId, route.pass, navigationType]);

  if (route.runId && route.scope === 'run' && !readOnly) {
    if (feed.isLoading) return null;
    if (feed.data?.enabled)
      return (
        <Navigate
          replace
          to={runPath(slug, route.runId) + '?' + new URLSearchParams({ rca: route.metric || 'all' })}
        />
      );
  }
  if (route.runId)
    return (
      <RunShell
        key={route.runId}
        slug={slug}
        runId={route.runId}
        canManage={manage}
        scope={scope}
        route={route}
      />
    );

  return (
    <AnalyzerFrame
      scope={scope}
      tab={route.scope}
      onTab={route.setScope}
      description="Diagnose failed metric targets, and keep the project guidance the analyzer uses up to date."
    >
      {route.scope === 'run' ? (
        <ProjectLanding slug={slug} onGuidance={() => route.setScope('categories')} />
      ) : (
        <GuidanceArea scope={scope} slug={slug} canManage={manage} tab={route.scope} />
      )}
    </AnalyzerFrame>
  );
}
