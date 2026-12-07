/**
 * CPU profile of one stress action, aggregated by function (self time and total time). Use with a build made with
 * `vite build --minify false` so the names are readable:
 *
 *   STRESS_SEED=seed.json node --experimental-strip-types profile.mts runs-hover|runs-sort|runs-scroll|huge-click
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../../..');
const req = createRequire(path.join(repo, 'frontend', 'package.json'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = req('playwright-core') as any;
const BASE = process.env.STRESS_BASE ?? 'http://127.0.0.1:8997';
const seed = JSON.parse(readFileSync(process.env.STRESS_SEED ?? path.join(here, 'seed.json'), 'utf8'));
const which = process.argv[2] ?? 'runs-hover';
const RUN_ROW = '[data-testid="runs-table"] tbody tr[data-run-id]';
const ITEM_ROW = 'tbody tr[data-item-id]';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
await ctx.addInitScript(`try { localStorage.setItem('qym:runs:page-size', '200'); } catch {}`);
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
const onRuns = which.startsWith('runs');
await page.goto(`${BASE}/projects/${seed.slug}${onRuns ? '' : `/runs/${seed.huge}`}`);
await page.locator(onRuns ? RUN_ROW : ITEM_ROW).first().waitFor({ timeout: 90000 });
await page.waitForLoadState('networkidle').catch(() => {});
await page.waitForTimeout(1500);
if (process.env.STRESS_CPU) await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.STRESS_CPU) });
await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
await cdp.send('Profiler.start');
if (which === 'runs-hover') {
  const box = await page.locator('[data-testid="runs-table"]').boundingBox();
  for (let k = 0; k < 60; k++) {
    await page.mouse.move(box.x + 120, box.y + 70 + (k % 15) * 44);
    await page.waitForTimeout(k % 3 ? 20 : 110);
  }
} else if (which === 'runs-sort') {
  const heads = page.locator('[data-testid="runs-table"] thead th button');
  for (let i = 0; i < 6; i++) await heads.nth(i).click().catch(() => {});
} else if (which === 'runs-scroll') {
  const box = await page.locator('[data-testid="runs-table"]').boundingBox();
  await page.mouse.move(box.x + box.width / 2, Math.min(box.y + 200, 700));
  for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 700);
  for (let i = 0; i < 20; i++) await page.mouse.wheel(500, 0);
} else if (which === 'runs-idle') {
  // nothing: the list sits open (live polling, timers)
  let n = 0;
  page.on('request', (r: { url(): string; method(): string }) => {
    if (r.url().includes('/api/')) console.log(`req ${++n}`, r.method(), r.url().replace(BASE, '').slice(0, 90));
  });
  await page.waitForTimeout(20000);
} else if (which === 'huge-scroll') {
  await page.mouse.move(720, 500);
  for (let i = 0; i < 60; i++) await page.mouse.wheel(0, 900);
  for (let i = 0; i < 30; i++) await page.mouse.wheel(0, -1400);
} else if (which === 'huge-click') {
  for (let i = 0; i < 6; i++) {
    await page.locator(ITEM_ROW).nth(i % 3).click({ position: { x: 200, y: 12 } }).catch(() => {});
    await page.waitForTimeout(200);
  }
}
await page.waitForTimeout(800);
const { profile } = await cdp.send('Profiler.stop');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const nodes = new Map<number, any>(profile.nodes.map((n: any) => [n.id, n]));
const self = new Map<number, number>();
const dt = profile.timeDeltas as number[];
(profile.samples as number[]).forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (dt[i] ?? 0) / 1000));
const parent = new Map<number, number>();
for (const n of nodes.values()) for (const c of n.children ?? []) parent.set(c, n.id);
const key = (n: { callFrame: { functionName: string; url: string; lineNumber: number } }) =>
  `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}`;
const selfBy = new Map<string, number>();
const totalBy = new Map<string, number>();
for (const [id, ms] of self) {
  const n = nodes.get(id);
  selfBy.set(key(n), (selfBy.get(key(n)) ?? 0) + ms);
  const seen = new Set<string>();
  for (let cur: number | undefined = id; cur != null; cur = parent.get(cur)) {
    const k = key(nodes.get(cur));
    if (seen.has(k)) continue;
    seen.add(k);
    totalBy.set(k, (totalBy.get(k) ?? 0) + ms);
  }
}
const top = (m: Map<string, number>, n: number) =>
  [...m].filter(([k]) => !/^\((program|idle|root|garbage collector)\)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, n);
console.log(`== ${which}: self`);
for (const [k, v] of top(selfBy, 25)) console.log(v.toFixed(0).padStart(7), k);
console.log(`== ${which}: app self`);
for (const [k, v] of top(new Map([...selfBy].filter(([k]) => !/ (react|aria|query)-|:0$/.test(k))), 20)) console.log(v.toFixed(0).padStart(7), k);
console.log(`== ${which}: total (components and hooks)`);
for (const [k, v] of top(new Map([...totalBy].filter(([k]) => !/ (react|aria|query)-/.test(k))), 45)) console.log(v.toFixed(0).padStart(7), k);
await browser.close();
