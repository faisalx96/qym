/* Strings of the project settings tabs. */

/** The dataset read tokens card (WP-B, spec-b B4-40). */
export const EXPERIMENT_DELETED = 'Experiment deleted';

/* Shared with the route skeleton (features/shell/skeletons/settings.tsx), so both draw the same lines. */
/** The note above the tabs while the project is read-only (archived, or the caller is a Viewer). */
export const readOnlySettingsNote = (canManage: boolean, isAdmin: boolean) =>
  `Settings are read-only while the project is archived.${
    canManage
      ? ' You can still revoke API keys and remove members'
      : ' You can still revoke your own API keys'
  }${isAdmin ? ', and unarchive or delete the project from the Danger zone.' : '.'}`;
export const API_KEYS_DESCRIPTION = 'Used by the SDK (QYM_API_KEY) to push runs into this project.';
export const API_KEYS_GUIDE = '/docs/get-started/api-keys';
export const READ_TOKENS_DESCRIPTION =
  'Admin-issued; lets a service read private test sets (QYM_DATASET_READ_TOKEN). Experiment tokens are issued at launch and revoked when the experiment settles.';
export const LLM_CONNECTIONS_DESCRIPTION = 'Model providers that auto-analysis and experiments call.';
export const PROMPTS_DESCRIPTION =
  'The instructions the analysis pipeline sends to the LLM. A change applies to new analysis, aggregation and rules-writer requests; saved results are not rerun.';
export const membersDescription = (canManage: boolean) =>
  canManage
    ? 'People who can open this project. Managers add and remove members and change their roles.'
    : 'People who can open this project. Only project managers can change members.';
export const ROLE_ITEMS = [
  { key: 'VIEWER', label: 'Viewer' },
  { key: 'MEMBER', label: 'Member' },
  { key: 'MANAGER', label: 'Manager' },
];
/** What each role can do (C033), under the role select. */
export const ROLE_HELP =
  'Viewer: opens, compares and exports. Member: also runs, reviews and edits. Manager: also manages members and settings.';
/** Bone rows of the members table while it loads: the project's member count, so the table does not grow. */
export const memberSkeletonRows = (count: number | undefined) => Math.min(10, Math.max(1, count || 3));
