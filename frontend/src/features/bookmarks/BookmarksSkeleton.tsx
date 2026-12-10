/**
 * The route skeleton of the Bookmarks pages (BookmarksPage, BookmarkGroupPage); this module is in the main chunk. The
 * card grid and the group page are the pages' own loading frames (BookmarkSkeletons.tsx); the list's header mirrors
 * BookmarksPage, whose module carries the page itself.
 */
import { useLocation, useSearchParams } from 'react-router-dom';
import { useOptionalProject } from '@/features/shell/ProjectContext';
import { constrained } from '@/features/shell/layout';
import { INERT } from '@/features/shell/skeletons/parts';
import { Bone, Button, Icon, PageHeader, SegmentedControl } from '@/ui';
import { BookmarkGroupSkeleton, GroupGridSkeleton } from './BookmarkSkeletons';
import { BOOKMARKS_DESCRIPTION, BOOKMARK_SCOPES } from './lib/copy';

const noop = () => undefined;

/** A URL segment, decoded when it can be. */
function decode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** /projects/:slug/bookmarks: BookmarksPage's header over its own card grid frame. */
function BookmarksListSkeleton({ slug }: { slug: string }) {
  const [params] = useSearchParams();
  const scope = params.get('scope') === 'mine' ? 'mine' : 'all';
  const readOnly = useOptionalProject()?.readOnly ?? false;
  return (
    <div className={constrained}>
      <PageHeader
        title="Bookmarks"
        description={BOOKMARKS_DESCRIPTION}
        meta={[<Bone key="count" w="8ch" />]}
        actions={
          <div {...INERT} style={{ display: 'contents' }}>
            <SegmentedControl label="Whose groups" value={scope} onChange={noop} options={BOOKMARK_SCOPES} />
            {readOnly ? null : (
              <Button variant="primary" icon={<Icon name="plus" size={12} />}>
                New group
              </Button>
            )}
          </div>
        }
      />
      <GroupGridSkeleton slug={slug} scope={scope} canEdit={!readOnly} />
    </div>
  );
}

/** The bookmarks area's route skeleton: the list, or one group's page. */
export function BookmarksRouteSkeleton() {
  const { pathname } = useLocation();
  const [, , rawSlug = '', , rawGroup] = pathname.split('/');
  const slug = decode(rawSlug);
  return rawGroup ? (
    <BookmarkGroupSkeleton groupId={decode(rawGroup)} slug={slug} />
  ) : (
    <BookmarksListSkeleton slug={slug} />
  );
}
