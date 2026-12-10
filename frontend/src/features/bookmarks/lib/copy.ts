/**
 * The static words of the bookmark pages, shared by the pages and their route skeletons (BookmarksSkeleton.tsx, in
 * the main chunk): keep this module free of imports other than types.
 */
import type { BookmarkScope } from '@/api/bookmarks';

export const BOOKMARKS_DESCRIPTION =
  'Runs you and the team saved, in groups. Open a group to see its runs as on the Runs page.';

export const BOOKMARK_SCOPES: { value: BookmarkScope; label: string; title: string }[] = [
  { value: 'all', label: 'All', title: 'Your groups and the shared groups of other members' },
  { value: 'mine', label: 'Mine', title: 'Only your groups' },
];

/** A group page shows its runs in the runs table, or its bookmarks with their notes (`?show=notes`). */
export type GroupShow = 'runs' | 'notes';
export const GROUP_SHOWS: { value: GroupShow; label: string; title: string }[] = [
  { value: 'runs', label: 'Runs', title: 'The runs of this group, as on the Runs page' },
  { value: 'notes', label: 'Notes', title: 'The bookmarks and their notes' },
];
