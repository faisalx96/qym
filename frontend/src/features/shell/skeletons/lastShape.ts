import { KEYS, readJson } from '@/lib/storage';

/** What the last /me looked like, written by RequireAuth: a cold-load skeleton draws that many cards and tabs. */
export interface LastShape {
  projects: number;
  admin?: boolean;
}

export function readLastShape(): LastShape | null {
  const v = readJson<LastShape | null>(KEYS.lastShape, null);
  return v && typeof v.projects === 'number' ? v : null;
}
