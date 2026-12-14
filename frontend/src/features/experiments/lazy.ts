/**
 * The launch form and the detail page, fetched on first visit (C081): the list route then loads only its table.
 * The router's lazy pages and the "New experiment" prefetch share these imports (`once`, so the CSS is waited for).
 */
import { loader } from '@/lib/once';

export const loadBuilderPage = loader(() => import('./builder/BuilderPage'));
export const loadLaunchPage = loader(() => import('./launch/LaunchPage'));
export const loadExperimentDetailPage = loader(() => import('./detail/ExperimentDetailPage'));
