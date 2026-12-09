/** The factory detail page's module: one loader for its lazy route and the link-intent preload. */
import { loader } from '@/lib/once';

export const loadFactoryDetailPage = loader(() => import('./FactoryDetailPage'));
