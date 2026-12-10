import { useState } from 'react';

/**
 * The query's data, or while `keep` holds and the query has none (its key changed and the new data is not in yet),
 * the last data it had: the view keeps its height instead of swapping to a skeleton, so the page does not jump.
 * `placeholder` says the data shown is that kept copy. Once `keep` is false the copy is dropped.
 */
export function useKeptData<T>(
  data: T | undefined,
  keep: boolean,
): { data: T | undefined; placeholder: boolean } {
  const [last, setLast] = useState<T | undefined>(data);
  const next = keep ? (data ?? last) : data;
  // Adjust state while rendering (react.dev, "Storing information from previous renders").
  if (next !== last) setLast(next);
  const shown = data ?? (keep ? last : undefined);
  return { data: shown, placeholder: data === undefined && shown !== undefined };
}
