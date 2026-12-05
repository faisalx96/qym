/** Registers the round 25 MOCKC pages at /__mock/round25c/<variant> (dev only; see Round25cMocks.tsx). */
import { lazy } from 'react';
import { registerMock } from '@/app/mocks';

const names = ['d3-a', 'd3-a-alt', 'd3-b', 'd6-a', 'd8-a', 'd8-a-sweep', 'd8-b', 'd13-a', 'd13-b'] as const;

for (const variant of names) {
  registerMock({
    area: 'round25c',
    variant,
    title: `Round 25c: ${variant}`,
    component: lazy(() =>
      import('./Round25cMocks').then((m) => ({ default: m.ROUND25C_PAGES[variant]!.Page })),
    ),
  });
}
