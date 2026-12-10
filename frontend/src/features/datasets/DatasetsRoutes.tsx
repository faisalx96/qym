/** /projects/:slug/datasets[/*] dispatcher: catalog, deleted view, detail, item page, compare. */
import { useParams, useSearchParams } from 'react-router-dom';
import { lazyPage } from '@/app/lazyPage';
import { parseDatasetRoute } from './lib/route';
import { CatalogPage } from './catalog/CatalogPage';
import { DeletedDatasetsPage } from './catalog/DeletedDatasetsPage';
import { loadDatasetComparePage, loadDatasetDetailPage } from './chunks';

// Behind the URL's route skeleton while the chunk loads; a loaded chunk renders at once.
const DatasetDetailPage = lazyPage(loadDatasetDetailPage, 'DatasetDetailPage');
const DatasetComparePage = lazyPage(loadDatasetComparePage, 'DatasetComparePage');

export function DatasetsRoutes() {
  const params = useParams();
  const [search] = useSearchParams();
  const route = parseDatasetRoute(params['*'], search);
  switch (route.mode) {
    case 'deleted':
      return <DeletedDatasetsPage />;
    case 'compare':
      return <DatasetComparePage datasetRef={route.ref} />;
    case 'detail':
    case 'item':
      return <DatasetDetailPage datasetRef={route.ref} />;
    default:
      return <CatalogPage />;
  }
}
