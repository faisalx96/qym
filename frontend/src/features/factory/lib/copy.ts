/**
 * The static words of the factory pages, shared by the pages and their route skeletons (FactorySkeleton.tsx, in the
 * main chunk): keep this module free of imports other than types.
 */
import type { FactoryGrantLevel, RuleKindFilter, RuleStatusFilter } from '@/api/factory';

export const FACTORY_DESCRIPTION =
  'Business rules an agent reads from a dataset, and new items generated from them.';

export const RULE_KINDS: { key: RuleKindFilter; label: string }[] = [
  { key: 'all', label: 'Rules and bridges' },
  { key: 'rule', label: 'Rules only' },
  { key: 'bridge', label: 'Bridges only' },
];

export const RULE_STATUSES: { value: RuleStatusFilter; label: string; title: string }[] = [
  { value: 'all', label: 'All', title: 'Official and proposed rules' },
  { value: 'official', label: 'Official', title: 'Rules a person approved' },
  { value: 'proposed', label: 'Proposed', title: 'Rules not approved yet' },
];

export const ACCESS_SENTENCE =
  'Choose who in this project can open this factory, change it and approve its rules.';

export const ACCESS_LEVELS: { value: FactoryGrantLevel; label: string; help: string }[] = [
  { value: 'view', label: 'View', help: 'Reads the rules and the jobs' },
  { value: 'modify', label: 'Modify', help: 'Configures, writes rules, starts jobs' },
  { value: 'approve', label: 'Approve', help: 'Modify, and makes rules official' },
];
