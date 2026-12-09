/** /projects/:slug/factory[/*] dispatcher: the connected datasets list, or one factory's page. */
import { lazy, Suspense } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useProjectContext } from '@/features/shell';
import { FactoryListPage } from './FactoryListPage';
import { FactoryDetailSkeleton, useFactorySeed } from './FactorySkeletons';
import { parseFactoryRoute, type FactoryTab } from './lib/route';

const FactoryDetailPage = lazy(() =>
  import('./FactoryDetailPage').then((m) => ({ default: m.FactoryDetailPage })),
);

export function FactoryRoutes() {
  const params = useParams();
  const [search] = useSearchParams();
  const route = parseFactoryRoute(params['*'], search);
  if (route.mode === 'detail' && route.factoryId)
    return (
      <Suspense fallback={<DetailFallback factoryId={route.factoryId} tab={route.tab} />}>
        <FactoryDetailPage factoryId={route.factoryId} />
      </Suspense>
    );
  return <FactoryListPage />;
}

/** The detail page's own skeleton while its chunk loads (never a blank frame). */
function DetailFallback({ factoryId, tab }: { factoryId: string; tab: FactoryTab }) {
  const { readOnly } = useProjectContext();
  const seed = useFactorySeed(factoryId);
  return <FactoryDetailSkeleton tab={tab} seed={seed} readOnly={readOnly} />;
}

export default FactoryRoutes;
