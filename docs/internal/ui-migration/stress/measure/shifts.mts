/** Lists the layout shifts during a scroll fling on the huge run, with their source elements (CLS debugging). */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const req = createRequire(path.join(path.resolve(here, '../../../../..'), 'frontend', 'package.json'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = req('playwright-core') as any;
const BASE = process.env.STRESS_BASE ?? 'http://127.0.0.1:8997';
const seed = JSON.parse(readFileSync(process.env.STRESS_SEED ?? path.join(here, 'seed.json'), 'utf8'));
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })).newPage();
await page.goto(`${BASE}/projects/${seed.slug}/runs/${seed[process.argv[2] ?? 'huge']}`);
await page.locator('tbody tr[data-item-id]').first().waitFor({ timeout: 90000 });
await page.waitForTimeout(2000);
await page.evaluate(() => {
  const w = window as unknown as { __s: unknown[] };
  w.__s = [];
  const d = (n: Node | null) => {
    const e = n as HTMLElement | null;
    if (!e || !e.tagName) return '?';
    const id = e.closest('[id]')?.id ?? '';
    return `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 40)} in #${id}`;
  };
  new PerformanceObserver((l) => {
    for (const e of l.getEntries() as unknown as Array<{ value: number; hadRecentInput: boolean; sources: Array<{ node: Node; previousRect: DOMRect; currentRect: DOMRect }> }>)
      w.__s.push({ v: +e.value.toFixed(3), y: Math.round(scrollY), src: e.sources.map((s) => `${d(s.node)} ${Math.round(s.previousRect.y)}->${Math.round(s.currentRect.y)} h${Math.round(s.previousRect.height)}->${Math.round(s.currentRect.height)}`) });
  }).observe({ type: 'layout-shift' });
});
await page.mouse.move(720, 500);
for (let i = 0; i < 60; i++) await page.mouse.wheel(0, 900);
for (let i = 0; i < 30; i++) await page.mouse.wheel(0, -1400);
await page.waitForTimeout(1000);
const s = (await page.evaluate(() => (window as unknown as { __s: Array<{ v: number }> }).__s)) as Array<{ v: number }>;
console.log('total', s.reduce((n, e) => n + e.v, 0).toFixed(3), 'count', s.length);
for (const e of s.sort((a, b) => b.v - a.v).slice(0, 12)) console.log(JSON.stringify(e));
await browser.close();
