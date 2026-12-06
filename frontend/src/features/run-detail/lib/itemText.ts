/** Text shown for item bodies and the labels around them. */
export function bodyText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function formatStartedAt(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function formatCompact(n: number): string {
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}

/**
 * Link to one item: the page URL as it is now (every query value kept, repeated keys such as `runs=`, `thr=`
 * and the active `filters=` too) with `item=` set, and `pass=` when a pass is shown. The run page and the
 * compare view both use it, so a copied item link always reopens the same view.
 */
export function itemLink(
  pathname: string,
  itemId: string,
  pass: number | null,
  origin: string,
  search = '',
): string {
  const params = new URLSearchParams(search);
  params.set('item', itemId);
  if (pass) params.set('pass', String(pass));
  return `${origin}${pathname}?${params.toString()}`;
}
