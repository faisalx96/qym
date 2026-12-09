/**
 * The bookmarks pages while they load, in their loaded layout (skeleton redesign): the group cards of the list, and the
 * group page's header over its runs table (or its notes). Kept out of the lazy group page chunk, so the route's
 * Suspense fallback draws the same frame as the page's own pending state.
 */
import { useContext } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { bookmarkKeys, type BookmarkGroup, type BookmarkGroupList } from '@/api/bookmarks';
import { hintedRows, readLastCount } from '@/lib/lastCount';
import { AuthContext, useOptionalProject } from '@/features/shell';
import { constrained } from '@/features/shell/layout';
import { RunsPageSkeleton } from '@/features/runs-list/RunsPageSkeleton';
import {
  Bone,
  Button,
  Card,
  Flag,
  Icon,
  IconButton,
  PageHeader,
  SegmentedControl,
  SkeletonFrame,
  Text,
  UserName,
} from '@/ui';
import styles from './BookmarksPage.module.css';

const noop = () => undefined;
/** The Identicon chip (5 cells of 10, 4 gaps of 3, 6 of padding). */
const MARK = 68;
const SHOWS = [
  { value: 'runs' as const, label: 'Runs' },
  { value: 'notes' as const, label: 'Notes' },
];

/** Last-count hint name (lib/lastCount.ts) of the group cards of a list scope. */
export const GROUPS_COUNT = (scope: string) => `bookmark-groups-${scope}`;

function Tile() {
  return <Bone block w="var(--tile-size)" h="var(--tile-size)" />;
}

/** One group card of the list: the loaded card's own boxes (mark, name, two description lines, counts, footer). */
export function GroupCardSkeleton({ canEdit }: { canEdit: boolean }) {
  return (
    <Card as="li" className={styles.group} aria-hidden="true">
      <div className={styles.cardHead}>
        <Bone block w={MARK} h={MARK} />
        <Text variant="xl" weight={650} as="div" className={styles.groupName}>
          <Bone w="14ch" />
        </Text>
      </div>
      <p className={styles.description}>
        <Bone w="90%" />
      </p>
      <div className={styles.stats}>
        <span className={styles.stat}>
          <strong className={styles.count}>
            <Bone w="2ch" />
          </strong>
          <Bone w="9ch" />
        </span>
        <span className={styles.statEnd}>
          <span className={styles.statValue}>
            <Bone w="7ch" />
          </span>
          updated
        </span>
      </div>
      <div className={styles.foot}>
        <span className={styles.author}>
          <Bone w="14ch" />
        </span>
        {canEdit ? (
          <span className={styles.actions}>
            <Tile />
            <Tile />
            <Tile />
          </span>
        ) : null}
      </div>
    </Card>
  );
}

/** The list's cards: as many as the scope last showed (two when it never loaded here). */
export function GroupGridSkeleton({
  slug,
  scope,
  canEdit,
}: {
  slug: string;
  scope: string;
  canEdit: boolean;
}) {
  const count = Math.max(1, hintedRows(readLastCount(GROUPS_COUNT(scope), slug), 24, 2));
  return (
    <SkeletonFrame label="Loading bookmarks">
      <ul className={`${styles.grid} ${styles.groupGrid}`} aria-hidden="true">
        {Array.from({ length: count }, (_, i) => (
          <GroupCardSkeleton key={i} canEdit={canEdit} />
        ))}
      </ul>
    </SkeletonFrame>
  );
}

/** One bookmark card of the Notes view: run name and status, visibility, tags, a note line, the author line. */
function NoteCardSkeleton({ canEdit }: { canEdit: boolean }) {
  return (
    <Card as="li" className={styles.entry} aria-hidden="true">
      <div className={styles.head}>
        <div className={styles.title}>
          <span className={styles.runLink}>
            <Bone w="16ch" />
          </span>
        </div>
        <Bone w="7ch" />
      </div>
      <div className={styles.tags}>
        <Bone block w="9ch" h="var(--badge-height)" />
        <Bone block w="11ch" h="var(--badge-height)" />
        <Bone block w="10ch" h="var(--badge-height)" />
      </div>
      <p className={styles.noNote}>
        <Bone w="70%" />
      </p>
      <div className={styles.foot}>
        <span className={styles.author}>
          <Bone w="18ch" />
        </span>
        {canEdit ? (
          <span className={styles.actions}>
            <Tile />
            <Tile />
          </span>
        ) : null}
      </div>
    </Card>
  );
}

/** The group as the cached groups list knows it (name, owner, count), before its own request answers. */
function useCachedGroup(slug: string, groupId: string): BookmarkGroup | null {
  // the context, not useQueryClient: a skeleton can draw where no client is set (a bare test render)
  const qc = useContext(QueryClientContext);
  if (!qc) return null;
  for (const scope of ['all', 'mine'] as const) {
    const list = qc.getQueryData<BookmarkGroupList>(bookmarkKeys.groups(slug, scope));
    const hit = list?.groups.find((g) => g.id === groupId);
    if (hit) return hit;
  }
  return null;
}

/**
 * The group page before its detail loads: the real header (the name, description and owner when the groups list is
 * cached, bones otherwise), its Show switch and owner actions, then the runs table with the group's run count in rows
 * (or the Notes cards).
 */
export function BookmarkGroupSkeleton({ groupId, slug: urlSlug }: { groupId: string; slug?: string }) {
  // `slug`: the URL's, for the route fallback drawn before ProjectLayout has the project (no ProjectContext yet)
  const project = useOptionalProject();
  const slug = project?.slug ?? urlSlug ?? '';
  const readOnly = project?.readOnly ?? false;
  const me = useContext(AuthContext)?.me; // the context: the route fallback can draw outside RequireAuth
  const [params] = useSearchParams();
  const show = params.get('show') === 'notes' ? 'notes' : 'runs';
  const group = useCachedGroup(slug, groupId);
  const canEdit = !readOnly && (group?.is_mine ?? true);
  const count = group?.bookmark_count;
  const notes = Math.max(1, hintedRows(count ?? null, 24, 2));
  return (
    <div
      className={show === 'runs' ? styles.groupPage : constrained}
      data-testid="bookmark-group-skeleton"
      aria-busy="true"
      {...({ inert: '' } as Record<string, string>)}
    >
      <PageHeader
        title={group ? <span dir="auto">{group.name}</span> : <Bone w="16ch" />}
        description={group ? group.description || 'A bookmark group.' : <Bone w="32ch" />}
        meta={[
          <span key="owner">
            {group ? (
              <UserName id={group.owner.id} name={group.owner.display_name} email={group.owner.email} />
            ) : (
              <Bone w="12ch" />
            )}
          </span>,
          <span key="count">
            {count === undefined ? <Bone w="10ch" /> : `${count} bookmark${count === 1 ? '' : 's'}`}
          </span>,
          ...(group?.pinned
            ? [
                <Flag key="pinned" tone="info" icon="pin">
                  Pinned
                </Flag>,
              ]
            : []),
          ...(group && !group.is_mine
            ? [
                <Flag key="shared" icon="eye">
                  Shared with you
                </Flag>,
              ]
            : []),
        ]}
        actions={
          <>
            <SegmentedControl label="Show" value={show} onChange={noop} options={SHOWS} />
            {canEdit ? (
              <>
                <Button variant="neutral" icon={<Icon name={group?.pinned ? 'pin-off' : 'pin'} size={12} />}>
                  {group?.pinned ? 'Unpin' : 'Pin'}
                </Button>
                <IconButton label="Edit group" icon="edit" tile onPress={noop} />
                <IconButton label="Remove group" icon="trash" tile tone="danger" onPress={noop} />
              </>
            ) : null}
          </>
        }
      />
      {show === 'runs' ? (
        <RunsPageSkeleton slug={slug} userId={me?.id} scoped={count ?? 3} />
      ) : (
        <SkeletonFrame label="Loading bookmarks">
          <ul className={styles.grid} aria-hidden="true">
            {Array.from({ length: notes }, (_, i) => (
              <NoteCardSkeleton key={i} canEdit={canEdit} />
            ))}
          </ul>
        </SkeletonFrame>
      )}
    </div>
  );
}
