/** /projects/:slug/factory[/*] dispatcher: the connected datasets list, or one factory's page. */
import { useParams, useSearchParams } from 'react-router-dom';
import { lazyPage } from '@/app/lazyPage';
import { FactoryListPage } from './FactoryListPage';
import { loadFactoryDetailPage } from './chunks';
import { parseFactoryRoute } from './lib/route';

// Its fallback is the detail page's route skeleton (the URL's), the same frame the gates draw.
const FactoryDetailPage = lazyPage(loadFactoryDetailPage, 'FactoryDetailPage');

export function FactoryRoutes() {
  const params = useParams();
  const [search] = useSearchParams();
  const route = parseFactoryRoute(params['*'], search);
  if (route.mode === 'detail' && route.factoryId) return <FactoryDetailPage factoryId={route.factoryId} />;
  return <FactoryListPage />;
}

export default FactoryRoutes;
