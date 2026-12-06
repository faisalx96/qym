/** Registers the round 25 (MOCKB) pages at /__mock/round25b/<variant> (dev only; see Round25bMocks.tsx). */
import { lazy } from 'react';
import { registerMock } from '@/app/mocks';

const names = [
  'd5-a-rest',
  'd5-a-open',
  'd5-b-open',
  'd7-a',
  'd7-b',
  'd10-today',
  'd10-a',
  'd10-b',
  'd11-a',
  'd11-a-display',
  'd11-b',
  'd12-a',
  'd12-b',
] as const;

for (const variant of names) {
  registerMock({
    area: 'round25b',
    variant,
    title: `Round 25 (B): ${variant}`,
    component: lazy(() =>
      import('./Round25bMocks').then((m) => ({ default: m.ROUND25B_PAGES[variant]!.Page })),
    ),
  });
}
