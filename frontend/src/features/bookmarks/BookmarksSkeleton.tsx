/** The route skeletons of the Bookmarks pages (BookmarksPage, BookmarkGroupPage); this module is in the main chunk. */
import type { ReactNode } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { RunsPageSkeleton } from '@/features/runs-list/RunsPageSkeleton';
import { constrained } from '@/features/shell/layout';
import { INERT } from '@/features/shell/skeletons/parts';
import { Bone, Button, Card, Icon, PageHeader, SegmentedControl, SkeletonFrame, Text } from '@/ui';
import { BOOKMARKS_DESCRIPTION, BOOKMARK_SCOPES, GROUP_SHOWS, type GroupShow } from './lib/copy';
import styles from './BookmarksPage.module.css';

const noop = () => undefined;

/** Real controls under `inert`, still flex items of the PageHeader's actions row (no box of its own). */
function Inert({ children }: { children: ReactNode }) {
  return (
    <div {...INERT} style={{ display: 'contents' }}>
      {children}
    </div>
  );
}

/** A person (UserName): the 20px initials disc and the name. */
function UserBone({ w = '10ch' }: { w?: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-sm)', minWidth: 0 }}>
      <Bone block round w={20} h={20} />
      <Bone w={w} />
    </span>
  );
}

/** A row action tile (IconButton `tile`). */
const tile = (key: number) => <Bone key={key} block w="var(--tile-size)" h="var(--tile-size)" />;

/** The slug of the project in the URL (the skeleton renders outside ProjectContext). */
function slugOf(pathname: string): string {
  const raw = pathname.split('/')[2] ?? '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/* ── /projects/:slug/bookmarks ───────────────────────────────────────────────────────────────────────── */

/** The group cards while they load: GroupCard's head (identicon chip, name), description, counts and footer. */
export function BookmarkGroupCardsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <SkeletonFrame label="Loading bookmarks">
      <ul className={`${styles.grid} ${styles.groupGrid}`}>
        {Array.from({ length: count }, (_, i) => (
          <Card as="li" key={i} className={styles.group}>
            <div className={styles.cardHead}>
              <Bone block w={68} h={68} />
              <Text variant="xl" weight={650} as="span" className={styles.groupName}>
                <Bone w={`${10 + (i % 3) * 3}ch`} />
              </Text>
            </div>
            <p className={styles.description}>
              <Bone w={`${55 + ((i * 17) % 35)}%`} />
            </p>
            <div className={styles.stats}>
              <span className={styles.stat}>
                <strong className={styles.count}>
                  <Bone w="2ch" />
                </strong>
                bookmarks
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
                <UserBone />
              </span>
              <span className={styles.actions}>{[0, 1, 2].map(tile)}</span>
            </div>
          </Card>
        ))}
      </ul>
    </SkeletonFrame>
  );
}

/** /projects/:slug/bookmarks while the account, the project or the page's chunk loads. */
export function BookmarksListSkeleton() {
  const [params] = useSearchParams();
  const scope = params.get('scope') === 'mine' ? 'mine' : 'all';
  return (
    <div className={constrained}>
      <PageHeader
        title="Bookmarks"
        description={BOOKMARKS_DESCRIPTION}
        meta={[<Bone key="count" w="8ch" />]}
        actions={
          <Inert>
            <SegmentedControl label="Whose groups" value={scope} onChange={noop} options={BOOKMARK_SCOPES} />
            <Button variant="primary" icon={<Icon name="plus" size={12} />}>
              New group
            </Button>
          </Inert>
        }
      />
      <BookmarkGroupCardsSkeleton />
    </div>
  );
}

/* ── /projects/:slug/bookmarks/:groupId ──────────────────────────────────────────────────────────────── */

/** The bookmark cards of the Notes view while they load: BookmarkCard's run line, flag, tags, note and footer. */
export function BookmarkNotesSkeleton({ count = 3 }: { count?: number }) {
  return (
    <SkeletonFrame label="Loading bookmarks">
      <ul className={styles.grid}>
        {Array.from({ length: count }, (_, i) => (
          <Card as="li" key={i} className={styles.entry}>
            <div className={styles.head}>
              <div className={styles.title}>
                <span className={styles.runLink}>
                  <Bone w={`${14 + (i % 3) * 4}ch`} />
                </span>
                <Bone w="9ch" h="1.3em" round />
              </div>
              <div className={styles.flags}>
                <Bone w="7ch" h="1.3em" round />
              </div>
            </div>
            <div className={styles.tags}>
              <Bone w="9ch" h="1.3em" />
              <Bone w="11ch" h="1.3em" />
              <Bone w="10ch" h="1.3em" />
            </div>
            <p className={styles.noNote}>
              <Bone w={`${50 + ((i * 23) % 40)}%`} />
            </p>
            <div className={styles.foot}>
              <span className={styles.author}>
                <UserBone />
                <span className={styles.when}>
                  <Bone w="6ch" />
                </span>
              </span>
              <span className={styles.actions}>{[0, 1].map(tile)}</span>
            </div>
          </Card>
        ))}
      </ul>
    </SkeletonFrame>
  );
}

/**
 * /projects/:slug/bookmarks/:groupId while the account, the project or the page's chunk loads: the group's hero (its
 * name, description, owner and size are data) with the Runs | Notes control, then the URL's view: the runs table of
 * the Runs page (`?show=` absent), or the bookmark cards (`?show=notes`).
 */
export function BookmarkGroupSkeleton() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const show: GroupShow = params.get('show') === 'notes' ? 'notes' : 'runs';
  const header = (
    <PageHeader
      title={<Bone w="16ch" />}
      description={<Bone w="32ch" />}
      meta={[<UserBone key="owner" />, <Bone key="count" w="11ch" />]}
      actions={
        <Inert>
          <SegmentedControl label="Show" value={show} onChange={noop} options={GROUP_SHOWS} />
          {/* Pin / Unpin, Edit group, Remove group: the owner's actions */}
          <Bone control w="9ch" />
          {[0, 1].map(tile)}
        </Inert>
      }
    />
  );
  if (show === 'notes')
    return (
      <div className={constrained}>
        {header}
        <BookmarkNotesSkeleton />
      </div>
    );
  return (
    <div className={styles.groupPage}>
      {header}
      <SkeletonFrame label="Loading runs" style={{ display: 'contents' }}>
        <RunsPageSkeleton slug={slugOf(pathname)} scoped />
      </SkeletonFrame>
    </div>
  );
}

/** The bookmarks area's route skeleton: the list, or one group's page. */
export function BookmarksRouteSkeleton() {
  const { pathname } = useLocation();
  const group = /\/bookmarks\/[^/]+/.test(pathname);
  return group ? <BookmarkGroupSkeleton /> : <BookmarksListSkeleton />;
}
