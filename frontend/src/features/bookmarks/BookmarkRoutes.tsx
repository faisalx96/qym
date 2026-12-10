/** /projects/:slug/bookmarks[/*] dispatcher: the groups list, or one group's page (lazy: it carries the runs table). */
import { useParams } from 'react-router-dom';
import { lazyPage } from '@/app/lazyPage';
import { BookmarksPage } from './BookmarksPage';
import { loadBookmarkGroupPage } from './chunks';
import { parseBookmarkRoute } from './lib/route';

// Its fallback is the group's route skeleton (the URL's), the same frame the gates draw.
const BookmarkGroupPage = lazyPage(loadBookmarkGroupPage, 'BookmarkGroupPage');

export function BookmarkRoutes() {
  const params = useParams();
  const route = parseBookmarkRoute(params['*']);
  if (route.mode === 'group' && route.groupId) return <BookmarkGroupPage groupId={route.groupId} />;
  return <BookmarksPage />;
}

export default BookmarkRoutes;
