/** The group page's module (it carries the runs table): one loader for its lazy route and the link-intent preload. */
import { loader } from '@/lib/once';

export const loadBookmarkGroupPage = loader(() => import('./BookmarkGroupPage'));
