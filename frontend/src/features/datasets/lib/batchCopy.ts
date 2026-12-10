/** Copy and rules of the batch confirm dialog (A3-29 to A3-36, A3-41). */
import type { BatchAction } from '@/api/datasets';
import { metaChipLabel, type MetaFilter } from './metaFilter';

/** Typed confirmation is required for deleting more than this many items (A3-34). */
export const DELETE_CONFIRM_THRESHOLD = 50;

export interface BatchCriteria {
  search?: string;
  label?: string;
  meta: MetaFilter[];
  /** set when the batch acts on picked rows instead of a filter */
  selectedCount?: number;
}

/** "domain: finance, source.region.code: sa" (search as `search “x”`, label as `label: x`). */
export function filterSentence(criteria: BatchCriteria): string {
  const parts: string[] = [];
  if (criteria.search) parts.push(`search “${criteria.search}”`);
  if (criteria.label) parts.push(`label: ${criteria.label}`);
  for (const f of criteria.meta) parts.push(metaChipLabel(f));
  return parts.join(', ');
}

const SUFFIX: Record<BatchAction, string> = {
  disable: ' and are active',
  enable: ' and are disabled',
  enable_only: '',
  delete: '',
};

const VERB: Record<BatchAction, string> = {
  disable: 'Disable',
  enable: 'Enable',
  enable_only: 'Enable only',
  delete: 'Delete',
};

const items = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

/** "40 of 130 items match domain: finance and are active." or the selected-rows form (A3-41). */
export function batchSentence(
  action: BatchAction,
  criteria: BatchCriteria,
  affected: number,
  total: number,
): string {
  if (criteria.selectedCount !== undefined) {
    return `${affected} of ${criteria.selectedCount} selected items ${action === 'delete' || action === 'enable_only' ? 'are in this draft' : action === 'disable' ? 'are active' : 'are disabled'}.`;
  }
  return `${affected} of ${total} items match ${filterSentence(criteria)}${SUFFIX[action]}.`;
}

/** Up to five ids and "and n more" (never negative, A3-30). */
export function sampleIds(sample: readonly string[], affected: number): { ids: string[]; more: number } {
  const ids = sample.slice(0, 5);
  return { ids, more: Math.max(0, affected - ids.length) };
}

export function needsTypedConfirm(action: BatchAction, affected: number): boolean {
  return action === 'delete' && affected > DELETE_CONFIRM_THRESHOLD;
}

/** The delete button is armed when the trimmed text equals the number (A3-34). */
export function typedConfirmMatches(text: string, affected: number): boolean {
  return text.trim() === String(affected);
}

export function batchTitle(action: BatchAction, n: number): string {
  return `${VERB[action]} ${items(n)}?`;
}

export function batchButtonLabel(action: BatchAction, n: number): string {
  return `${VERB[action]} ${n}`;
}

export function batchToast(action: BatchAction, n: number): string {
  const verb = action === 'disable' ? 'Disabled' : action === 'delete' ? 'Deleted' : 'Enabled';
  return `${verb} ${items(n)}`;
}

/** "selected items will be enabled. The other 488 items in this draft will be disabled, …" (the whole draft) */
export function enableOnlySentence(selected: number, others: number): string {
  return (
    `selected ${selected === 1 ? 'item' : 'items'} will be enabled. ` +
    `The other ${items(others)} in this draft will be disabled, also those outside this page and filter.`
  );
}

/** "Now: 1 selected item to enable, 9 other items to disable." (what changes; the rest is in that state already) */
export function enableOnlyChanges(enable: number, disable: number): string {
  return `Now: ${enable} selected ${enable === 1 ? 'item' : 'items'} to enable, ${disable} other ${disable === 1 ? 'item' : 'items'} to disable.`;
}

/** "Enabled only 12 items; disabled 488 others" after an applied enable_only. */
export function enableOnlyToast(selected: number, disabled: number): string {
  return `Enabled only ${items(selected)}; disabled ${disabled} ${disabled === 1 ? 'other' : 'others'}`;
}

/** Menu entries for "All matching" use the counts of the current criteria (A3-16). */
export function menuLabel(action: BatchAction, n: number): string {
  return `${VERB[action]} all ${n} matching…`;
}
