/**
 * The page skeleton for the current URL (skeleton redesign). It renders while the account (/me), the project or the
 * page's lazy chunk loads, so each gate in front of a page draws that page's own frame: its container, its real header
 * and tabs, and its real table headers with bone rows. Nothing moves when the page itself takes over, because the
 * page's own loading states use the same pieces.
 */
import { useLocation, useSearchParams } from 'react-router-dom';
import { CompareSkeleton } from '@/features/compare/components/CompareSkeleton';
import { readSelection } from '@/features/compare/lib/refs';
import compareStyles from '@/features/compare/ComparePage.module.css';
import { RunSkeleton } from '@/features/run-detail/components/RunSkeleton';
import { ChartsSkeleton } from '@/features/runs-list/chartsSkeleton';
import { OverviewSkeleton } from '@/features/runs-list/overviewParts';
import { RunsPageSkeleton } from '@/features/runs-list/RunsPageSkeleton';
import { PageHeader } from '@/ui';
import { parseRoute } from '../chrome/nav';
import { fullWidth } from '../layout';
import { PAGE_SKELETONS, ROOT_SKELETONS } from './pages';

export function RouteSkeleton() {
  const { pathname } = useLocation();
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
        return (
          <div className={`${fullWidth} ${compareStyles.page}`}>
            <PageHeader title="Compare runs" />
            <CompareSkeleton runs={readSelection(params, safeSession()).refs.length} />
          </div>
        );
      default: {
        const Page = PAGE_SKELETONS.find((p) => p.match.test(rest))?.Skeleton;
        return Page ? <Page /> : null;
      }
    }
  }
  if (route.page === 'run-detail') return <RunSkeleton />;
  const Page = ROOT_SKELETONS.find((p) => p.match.test(pathname))?.Skeleton;
  return Page ? <Page /> : null;
}

function safeSession(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}
