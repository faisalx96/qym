/** Labels and select items of a request's status, priority and complexity: shared by the proposal card, the
 *  triage panel and their loading frames (a leaf module, so the route skeleton stays light). */
import type { FeedbackComplexity, FeedbackPriority } from '@/api/feedback';
import { cap } from './badges';

export const PRIORITY_LABEL: Record<FeedbackPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical',
};

export const COMPLEXITY_HELP: Record<FeedbackComplexity, string> = {
  S: 'a day or two',
  M: 'about a week',
  L: 'several weeks',
  XL: 'a project of its own',
};

export const STATUS_ITEMS = (['new', 'accepted', 'planned', 'done', 'declined'] as const).map((k) => ({
  key: k,
  label: cap(k),
}));
export const PRIORITY_ITEMS = (Object.keys(PRIORITY_LABEL) as FeedbackPriority[]).map((k) => ({
  key: k,
  label: PRIORITY_LABEL[k],
}));
export const COMPLEXITY_ITEMS = (['S', 'M', 'L', 'XL'] as FeedbackComplexity[]).map((k) => ({
  key: k,
  label: `${k} · ${COMPLEXITY_HELP[k]}`,
}));

/** The "Not a duplicate" key of the triage panel's duplicate select. */
export const NOT_DUPLICATE = '__none__';
