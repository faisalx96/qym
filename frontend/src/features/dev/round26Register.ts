/** Registers the round 26 MOCK2 parts at /__mock/round26/<variant> (dev only; see Round26Mocks.tsx). */
import { lazy } from 'react';
import { registerMock } from '@/app/mocks';

const names = [
  'd5-menu',
  'd5-menu-disabled',
  'd5-ref-hero',
  'd5-passes',
  'd5-passes-picked',
  'd5-runs',
  'd5-runs-picked',
  'd5-runs-empty',
  'd4-D',
  'd4-E',
  'd7-current',
  'd7-A',
  'd7-B',
  'd7-C',
] as const;

for (const variant of names) {
  registerMock({
    area: 'round26',
    variant,
    title: `Round 26 MOCK2: ${variant}`,
    component: lazy(() =>
      import('./Round26Mocks').then((m) => ({ default: m.ROUND26_PAGES[variant]!.Page })),
    ),
  });
}
