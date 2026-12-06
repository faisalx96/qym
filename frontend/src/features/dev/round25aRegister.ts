/** Registers the round 25 MOCKA parts at /__mock/round25a/<variant> (dev only; see Round25aMocks.tsx). */
import { lazy } from 'react';
import { registerMock } from '@/app/mocks';

const names = ['d1-verdict', 'd2-cells', 'd4-same', 'd4-table'] as const;

for (const variant of names) {
  registerMock({
    area: 'round25a',
    variant,
    title: `Round 25 MOCKA: ${variant}`,
    component: lazy(() =>
      import('./Round25aMocks').then((m) => ({ default: m.ROUND25A_PAGES[variant]!.Page })),
    ),
  });
}
