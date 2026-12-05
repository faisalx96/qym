/**
 * The note that ends a section's description while a filter narrows what the section reads (D13-A, round 26). One
 * wording on the run page, the compare view and the sweep: "Only the 4 filtered items." Step timings says "Only the
 * traces of the 4 filtered items." because it reads traces, not items.
 */
const items = (n: number) => `${Math.round(n).toLocaleString('en-US')} filtered item${n === 1 ? '' : 's'}`;

/** "Only the 4 filtered items."; empty when no filter is on or the section still reads every item (`total`). */
export function filteredItemsNote(kept: number | null | undefined, total?: number | null): string {
  if (kept == null) return '';
  if (total != null && kept >= total) return '';
  return `Only the ${items(kept)}.`;
}

/** "Only the traces of the 4 filtered items." (Step timings); empty when no filter is on. */
export function filteredTracesNote(kept: number | null | undefined): string {
  if (kept == null) return '';
  return `Only the traces of the ${items(kept)}.`;
}

/** The description with the note after it (one space between); the description alone when the note is empty. */
export function withFilterNote(description: string, note: string | null | undefined): string {
  return note ? `${description} ${note}` : description;
}
