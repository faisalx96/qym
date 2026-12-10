/** /projects/:slug/runs/* — the run page (brief 04). Loads the run, owns live updates and the error states. */
import { useEffect } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { projectPath, runPath } from '@/app/routes';
import { classifyError } from '@/lib/http';
import { NotFound } from '@/features/shell/NotFound';
import { useProjectContext } from '@/features/shell';
import { fullWidth } from '@/features/shell/layout';
import { useRunQuery, useRunSummaryQuery } from '@/api/runs';
import { ErrorState } from '@/ui';
import { loadItemsSection, loadOverviewTab } from './chunks';
import { RunBody } from './RunBody';
import { RunSkeleton } from './components/RunSkeleton';
import { runShape, writeRunShape } from './components/StageSkeletons';

// The Overview and the Items table are what the rows paint: their chunks start with this page (with the summary and
// the core rows already in flight), before the item texts and every other chunk. The Items table is read most.
void loadOverviewTab();
void loadItemsSection();

/** Name the failure: a missing run, no access, an ended session or a server problem each say so. */
const RUN_ERROR_TITLES: Record<string, string> = {
  not_found: 'Run not found',
  forbidden: 'No access to this run',
  auth: 'Signed out',
  server: 'Server error',
  network: 'Network error',
};

function RunLoader({ runId }: { runId: string }) {
  const { slug, project } = useProjectContext();
  const location = useLocation();
  // Staged loading (perf round 6): the header paints from the runs list cache (stage 0) and the summary (stage 1)
  // while the rows (stage 2) are on their way in parallel; the late row groups load when their section nears.
  const summary = useRunSummaryQuery(runId, slug, {
    id: project.id,
    slug: project.slug,
    name: project.name,
  });
  const rows = useRunQuery(runId);
  const payload = rows.data ?? summary.data;
  const failed = !payload && (rows.isError || summary.isError);
  const error = rows.error ?? summary.error;
  // The next reload's skeleton draws this run's shape (score cards, box plots, chip band) for this project.
  const full = rows.data ?? (summary.isPlaceholderData ? undefined : summary.data);
  const shape = full ? runShape(full) : null;
  const shapeKey = shape ? `${shape.scores}:${shape.boxes}:${shape.chips}` : '';
  const shapeSlug = full?.run.project?.slug ?? slug;
  useEffect(() => {
    if (shape) writeRunShape(shapeSlug, shape);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- written once per shape, not per payload object
  }, [shapeKey, shapeSlug]);
  // The page's frame at once (its shimmer fades in after 300 ms), never a blank page.
  if (!payload && !failed) return <RunSkeleton />;
  if (failed || !payload) {
    const kind = classifyError(error).kind;
    return (
      <div className={fullWidth}>
        <ErrorState
          error={error}
          title={RUN_ERROR_TITLES[kind] ?? 'Couldn’t load this run'}
          notFoundMessage="It may have been deleted, or the link is wrong."
          onRetry={() => {
            void summary.refetch();
            void rows.refetch();
          }}
          parent={{ to: projectPath(slug), label: 'Runs' }}
        />
      </div>
    );
  }
  // A link carrying the wrong project (old bookmark, hand-edited URL) lands under the run's own project.
  const ownSlug = payload.run.project?.slug;
  if (ownSlug && ownSlug !== slug) {
    return <Navigate to={runPath(ownSlug, runId) + location.search + location.hash} replace />;
  }
  // A summary that is only the list row (stage 0) has no review count or neighbours yet.
  const summaryData = summary.isPlaceholderData ? undefined : summary.data;
  return (
    <RunBody
      runId={runId}
      payload={payload}
      rowsPending={!rows.data}
      rowsError={!rows.data && rows.isError ? rows.error : undefined}
      onRetryRows={() => void rows.refetch()}
      summary={summaryData}
      summaryPending={summary.isPlaceholderData || summary.isPending}
    />
  );
}

export function RunDetailPage() {
  const params = useParams();
  const { slug } = useProjectContext();
  const splat = params['*'] ?? '';
  // `runs/<id>/analyzer` is redirected to the analysis workspace before this page renders (router.tsx).
  const runId = splat.replace(/\/analyzer$/, '');
  if (!runId) return <NotFound />;
  return <RunLoader key={`${slug}/${runId}`} runId={runId} />;
}
