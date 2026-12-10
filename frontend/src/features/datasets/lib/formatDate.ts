import { formatDay, formatHeaderDate, toDate } from '@/lib/dates';

/** A day ('Sep 14, 2026') or the header form ('Sep 14, 2026, 19:05'): lib/dates, C048. */
export function formatDate(iso: string | null | undefined, opts: 'date' | 'datetime' = 'datetime'): string {
  if (!iso) return '—';
  if (!toDate(iso)) return String(iso);
  return opts === 'date' ? formatDay(iso) : formatHeaderDate(iso);
}
