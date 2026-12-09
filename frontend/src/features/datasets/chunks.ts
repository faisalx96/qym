/** The dataset detail and compare pages' modules: one loader each for their lazy routes and the link-intent preload. */
import { loader } from '@/lib/once';

export const loadDatasetDetailPage = loader(() => import('./detail/DatasetDetailPage'));
export const loadDatasetComparePage = loader(() => import('./compare/DatasetComparePage'));
