/**
 * The page skeleton for the current URL (skeleton redesign). It renders while the account (/me), the project or the
 * page's lazy chunk loads, so each gate in front of a page draws that page's own frame: its container, its real header
 * and tabs, and its real table headers with bone rows. Nothing moves when the page itself takes over, because the
 * page's own loading states use the same pieces.
 */
import { useLocation, useSearchParams } from 'react-router-dom';
import { CompareSkeleton } from '@/features/compare/components/CompareSkeleton';
import { passRefBase, readSelection } from '@/features/compare/lib/refs';
import compareStyles from '@/features/compare/ComparePage.module.css';
import { RunSkeleton } from '@/features/run-detail/components/RunSkeleton';
import { ChartsSkeleton } from '@/features/runs-list/chartsSkeleton';
import { OverviewSkeleton } from '@/features/runs-list/overviewParts';
import { RunsPageSkeleton } from '@/features/runs-list/RunsPageSkeleton';
import { PageHeader } from '@/ui';
import { parseRoute } from '../chrome/nav';
import { useDocumentTitle } from '../hooks';
import { fullWidth } from '../layout';
import { PAGE_SKELETONS, ROOT_SKELETONS } from './pages';

export function RouteSkeleton() {
  const { pathname } = useLocation();
  const { label } = parseRoute(pathname);
  // The tab names the page from the click on (the page's own title replaces it in the same commit it mounts in), not
  // the page before it while the next one loads.
  useDocumentTitle(label);
  const frame = <RouteFrame pathname={pathname} />;
  // One status for the gate, named after the page (the frames inside may carry their own, finer ones). `contents`:
  // the wrapper adds no box, so the page's own frame lays out exactly as the loaded page does.
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={`Loading ${label}`}
      data-route-skeleton=""
      style={CONTENTS}
    >
      {frame}
    </div>
  );
}

const CONTENTS = { display: 'contents' } as const;

function RouteFrame({ pathname }: { pathname: string }) {
  const [params] = useSearchParams();
  const route = parseRoute(pathname);
  const slug = route.projectSlug;
  const rest = slug ? pathname.replace(/^\/projects\/[^/]+\/?/, '').replace(/\/+$/, '') : '';
  if (slug) {
    switch (route.page) {
      case 'runs':
        return <RunsPageSkeleton slug={slug} />;
      case 'overview':
        return <OverviewSkeleton slug={slug} />;
      case 'charts':
        return <ChartsSkeleton slug={slug} />;
      case 'run-detail':
        return <RunSkeleton />;
      case 'compare':
        return <CompareRouteSkeleton params={params} />;
      default: {
        const Page = PAGE_SKELETONS.find((p) => p.match.test(rest))?.Skeleton;
        return Page ? <Page /> : null;
      }
    }
  }
  if (route.page === 'run-detail') return <RunSkeleton />;
  // /compare with no project to send it to (ProjectRedirect renders the page in place); /reviews is in ROOT_SKELETONS.
  if (route.page === 'compare') return <CompareRouteSkeleton params={params} />;
  const Page = ROOT_SKELETONS.find((p) => p.match.test(pathname))?.Skeleton;
  return Page ? <Page /> : null;
}

/** ComparePage's loading frame: no page header (the hero takes its place), the same runs, passes and refs. */
function CompareRouteSkeleton({ params }: { params: URLSearchParams }) {
  const { refs } = readSelection(params, safeSession());
  return (
    <div className={`${fullWidth} ${compareStyles.page}`}>
      {refs.length ? (
        <CompareSkeleton runs={refs.length} passes={new Set(refs.map(passRefBase)).size === 1} refs={refs} />
      ) : (
        <PageHeader title="Compare runs" />
      )}
    </div>
  );
}

function safeSession(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}
