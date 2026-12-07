/**
 * Stress eval: the runs list and the run page under abusive input on heavy data (600 runs x 24 metrics, a 5,000-item
 * run, a 10-pass wide repeat run). Run against the production build served by the platform:
 *
 *   STRESS_BASE=http://127.0.0.1:8997 STRESS_SEED=seed.json STRESS_OUT=results/before.json \
 *     node --experimental-strip-types stress.mts [scenario ...]
 *
 * Every scenario runs in a fresh browser context with the CPU throttled (STRESS_CPU, default 4x) so a fast laptop shows
 * the stalls a normal one has. Per scenario it records, from instrumentation installed before any app code:
 *   - frames: rAF intervals while the abuse runs (p50 / p95 / p99 / worst, % over 33 ms = visibly janky frames)
 *   - longTasks / TBT (sum of task time over 50 ms) and the worst long animation frame (LoAF) with its top scripts
 *   - INP: the worst Event Timing interaction (input delay + processing + next paint) and the p75
 *   - CLS, React commits, requests fired, JS heap at the end, console errors
 *   - milestone times (skeleton shown, header, first rows, ...) and "blank" time: frames where the main region
 *     shows neither content nor a skeleton
 * Results are written as JSON; compare.mts turns two result files into a report.
 */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../../..');
const req = createRequire(path.join(repo, 'frontend', 'package.json'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = req('playwright-core') as any;

const BASE = process.env.STRESS_BASE ?? 'http://127.0.0.1:8997';
const CPU = Number(process.env.STRESS_CPU ?? 4);
const OUT = process.env.STRESS_OUT ?? '';
const REPS = Number(process.env.STRESS_REPS ?? 3);
const PAGE = Number(process.env.STRESS_PAGE ?? 200);
const seed = JSON.parse(readFileSync(process.env.STRESS_SEED ?? path.join(here, 'seed.json'), 'utf8')) as {
  slug: string;
  huge: string;
  big: string;
  wide: string;
  runs: string[];
};

const median = (xs: number[]): number => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const pct = (xs: number[], p: number): number => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
};
const r1 = (x: number) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);

/** Installed before any app code. */
const INIT = `
(() => {
  const P = (window.__perf = { commits: 0, long: [], loaf: [], shifts: [], events: [], frames: [], rec: false, errors: [], blankMs: 0, blankFrames: 0, marks: {} });
  // A cold load records from the document's start (a window opened by begin() would not survive the navigation).
  if (window.__perfCold) { P.rec = true; P.watch = window.__perfCold; P.watchBlank = true; P.t0 = 0; }
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, renderers: new Map(), inject() { return 1; },
    onCommitFiberRoot() { P.commits++; }, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, checkDCE() {},
  };
  const obs = (type, fn, extra) => { try { new PerformanceObserver((l) => l.getEntries().forEach(fn)).observe({ type, buffered: true, ...(extra || {}) }); } catch {} };
  obs('longtask', (e) => P.long.push({ s: e.startTime, d: e.duration }));
  obs('long-animation-frame', (e) => P.loaf.push({ s: e.startTime, d: e.duration, b: e.blockingDuration,
    style: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0,
    scripts: e.scripts.map((x) => ({ d: Math.round(x.duration), f: x.sourceFunctionName || '', i: x.invoker || '', u: (x.sourceURL || '').split('/').pop() })) }));
  obs('layout-shift', (e) => { if (!e.hadRecentInput) P.shifts.push({ s: e.startTime, v: e.value }); });
  obs('event', (e) => P.events.push({ s: e.startTime, d: e.duration, id: e.interactionId || 0, n: e.name,
    delay: e.processingStart - e.startTime, proc: e.processingEnd - e.processingStart }), { durationThreshold: 16 });
  addEventListener('error', (e) => P.errors.push(String(e.message)));
  addEventListener('unhandledrejection', (e) => P.errors.push('rejection: ' + String(e.reason && e.reason.message || e.reason)));
  // rAF sampler: frame intervals while recording, and "blank" frames (main region with neither content nor skeleton)
  let last = 0;
  const tick = (t) => {
    if (P.rec && last) P.frames.push(t - last);
    if (P.watchBlank) {
      const main = document.getElementById('shell-content') || document.querySelector('main');
      const busy = main && main.querySelector('[aria-busy="true"], [role="status"]');
      const txt = main ? (main.innerText || '').trim().length : 0;
      if (!busy && txt < 40) { P.blankFrames++; if (last) P.blankMs += t - last; }
      for (const [k, sel] of Object.entries(P.watch || {})) if (P.marks[k] == null && document.querySelector(sel)) P.marks[k] = performance.now() - P.t0;
    }
    last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();
`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Page = any;

interface Win {
  t0: number;
  t1: number;
}

async function begin(page: Page, watch: Record<string, string> = {}): Promise<Win> {
  const t0 = await page.evaluate((w: Record<string, string>) => {
    const P = (window as any).__perf; // eslint-disable-line @typescript-eslint/no-explicit-any
    P.frames = [];
    P.rec = true;
    P.blankFrames = 0;
    P.blankMs = 0;
    P.marks = {};
    P.watch = w;
    P.watchBlank = Object.keys(w).length > 0;
    P.t0 = performance.now();
    return P.t0;
  }, watch);
  return { t0, t1: NaN };
}

async function end(page: Page, w: Win) {
  const data = await page.evaluate((t0: number) => {
    const P = (window as any).__perf; // eslint-disable-line @typescript-eslint/no-explicit-any
    P.rec = false;
    P.watchBlank = false;
    const t1 = performance.now();
    const inWin = (e: { s: number }) => e.s >= t0 - 1 && e.s <= t1;
    const mem = (performance as any).memory; // eslint-disable-line @typescript-eslint/no-explicit-any
    return {
      dur: t1 - t0,
      frames: P.frames as number[],
      long: (P.long as Array<{ s: number; d: number }>).filter(inWin),
      loaf: (P.loaf as Array<{ s: number; d: number; b: number; style: number; scripts: unknown[] }>).filter(inWin),
      shifts: (P.shifts as Array<{ s: number; v: number }>).filter(inWin),
      events: (P.events as Array<{ s: number; d: number; id: number; n: string; delay: number; proc: number }>).filter(inWin),
      commits: P.commits as number,
      errors: P.errors as string[],
      blankFrames: P.blankFrames as number,
      blankMs: P.blankMs as number,
      marks: P.marks as Record<string, number>,
      heapMB: mem ? mem.usedJSHeapSize / 1048576 : NaN,
      domNodes: document.getElementsByTagName('*').length,
    };
  }, w.t0);
  const f = data.frames.filter((x) => x < 2000);
  const byInteraction = new Map<number, number>();
  for (const e of data.events) if (e.id) byInteraction.set(e.id, Math.max(byInteraction.get(e.id) ?? 0, e.d));
  const inter = [...byInteraction.values()];
  const worstLoaf = [...data.loaf].sort((a, b) => b.d - a.d)[0];
  return {
    durMs: r1(data.dur),
    frames: f.length,
    frameP50: r1(median(f)),
    frameP95: r1(pct(f, 95)),
    frameP99: r1(pct(f, 99)),
    frameWorst: r1(Math.max(0, ...f)),
    jankPct: r1(f.length ? (100 * f.filter((x) => x > 33.4).length) / f.length : 0),
    fps: r1(f.length ? 1000 / (f.reduce((a, b) => a + b, 0) / f.length) : NaN),
    longTasks: data.long.length,
    tbtMs: r1(data.long.reduce((n, l) => n + Math.max(0, l.d - 50), 0)),
    worstTaskMs: r1(Math.max(0, ...data.long.map((l) => l.d))),
    worstLoafMs: r1(worstLoaf?.d ?? 0),
    worstLoafStyleMs: r1(worstLoaf?.style ?? 0),
    worstLoafScripts: worstLoaf?.scripts?.slice(0, 4) ?? [],
    inpMs: r1(Math.max(0, ...inter)),
    inpP75: r1(pct(inter, 75)),
    interactions: inter.length,
    cls: Number(data.shifts.reduce((n, s) => n + s.v, 0).toFixed(4)),
    commits: data.commits,
    blankFrames: data.blankFrames,
    blankMs: r1(data.blankMs),
    marks: Object.fromEntries(Object.entries(data.marks).map(([k, v]) => [k, r1(v)])),
    heapMB: r1(data.heapMB),
    domNodes: data.domNodes,
    errors: data.errors.length,
    errorSample: data.errors.slice(0, 3),
  };
}

type Metrics = Awaited<ReturnType<typeof end>> & Record<string, unknown>;

const browser = await chromium.launch({ args: ['--disable-dev-shm-usage', '--enable-precise-memory-info'] });

async function fresh(width = 1440, height = 900, cold?: Record<string, string>) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: 'dark', deviceScaleFactor: 1 });
  if (cold) await ctx.addInitScript(`window.__perfCold = ${JSON.stringify(cold)};`);
  await ctx.addInitScript(INIT);
  // the runs list at its largest page size (200 rows x 24 metric columns)
  await ctx.addInitScript(`try { localStorage.setItem('qym:runs:page-size', '${PAGE}'); } catch {}`);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const errors: string[] = [];
  page.on('console', (m: { type(): string; text(): string }) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200));
  });
  let requests = 0;
  page.on('request', (r: { url(): string }) => {
    if (r.url().includes('/api/') || r.url().includes('/v1/')) requests++;
  });
  return {
    ctx,
    page,
    cdp,
    errors,
    requests: () => requests,
    throttle: (rate = CPU) => cdp.send('Emulation.setCPUThrottlingRate', { rate }),
  };
}

const RUNS_URL = `/projects/${seed.slug}`;
const runUrl = (id: string) => `/projects/${seed.slug}/runs/${id}`;
const RUN_ROW = '[data-testid="runs-table"] tbody tr[data-run-id]';
const ITEM_ROW = 'tbody tr[data-item-id]';
const RUN_WATCH = {
  skeleton: '[aria-busy="true"]',
  hero: '[data-testid="run-hero"] h1',
  overview: '#run-section-overview [data-testid="metric-card"]',
  rows: ITEM_ROW,
};

async function settle(page: Page, ms = 600) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(ms);
}

async function fling(page: Page, n: number, dy: number, gap = 8, dx = 0) {
  for (let i = 0; i < n; i++) {
    await page.mouse.wheel(dx, dy);
    if (gap) await page.waitForTimeout(gap);
  }
}

const scenarios: Record<string, () => Promise<Metrics>> = {
  /** Cold load of the runs list (600 runs x 24 metric columns). */
  async 'runs-cold-load'() {
    const s = await fresh(1440, 900, { skeleton: '[aria-busy="true"]', rows: RUN_ROW });
    await s.throttle();
    const w = { t0: 0, t1: NaN };
    await s.page.goto(`${BASE}${RUNS_URL}`);
    await s.page.locator(RUN_ROW).first().waitFor({ timeout: 60000 });
    await settle(s.page, 1000);
    const m = await end(s.page, w);
    await s.ctx.close();
    return { ...m, requests: s.requests(), consoleErrors: s.errors.length };
  },

  /** Wheel fling through the runs table: down hard, up hard, then sideways through the 24 metric columns. */
  async 'runs-scroll-fling'() {
    const s = await fresh();
    await s.page.goto(`${BASE}${RUNS_URL}`);
    await s.page.locator(RUN_ROW).first().waitFor({ timeout: 60000 });
    await settle(s.page, 800);
    await s.throttle();
    const box = await s.page.locator('[data-testid="runs-table"]').boundingBox();
    await s.page.mouse.move(box.x + box.width / 2, Math.min(box.y + 200, 700));
    const w = await begin(s.page);
    await fling(s.page, 50, 700, 8);
    await fling(s.page, 50, -700, 8);
    await fling(s.page, 30, 0, 8, 500);
    await fling(s.page, 30, 0, 8, -500);
    await fling(s.page, 60, 1200, 0);
    await s.page.waitForTimeout(500);
    const m = await end(s.page, w);
    await s.ctx.close();
    return { ...m, requests: s.requests() };
  },

  /** The mouse sweeps up and down across every visible run row (hover styles, intent prefetch) as fast as it can. */
  async 'runs-hover-storm'() {
    const s = await fresh();
    await s.page.goto(`${BASE}${RUNS_URL}`);
    await s.page.locator(RUN_ROW).first().waitFor({ timeout: 60000 });
    await settle(s.page, 800);
    await s.throttle();
    const box = await s.page.locator('[data-testid="runs-table"]').boundingBox();
    const before = s.requests();
    const w = await begin(s.page);
    for (let sweep = 0; sweep < 8; sweep++) {
      const x0 = box.x + 40 + ((sweep * 97) % Math.max(1, box.width - 80));
      for (let k = 0; k <= 40; k++) {
        const y = box.y + 60 + ((sweep % 2 ? 40 - k : k) / 40) * Math.min(box.height - 80, 780);
        await s.page.mouse.move(x0 + (k % 7) * 30, y);
      }
    }
    // linger: each hover long enough for the intent delay
    for (let k = 0; k < 12; k++) {
      await s.page.mouse.move(box.x + 120, box.y + 70 + k * 44);
      await s.page.waitForTimeout(110);
    }
    await s.page.waitForTimeout(400);
    const m = await end(s.page, w);
    const fired = s.requests() - before;
    await s.ctx.close();
    return { ...m, requestsFired: fired };
  },

  /** Sort clicks on the runs table headers, fast, plus the row checkbox / keyboard moves. */
  async 'runs-click-storm'() {
    const s = await fresh();
    await s.page.goto(`${BASE}${RUNS_URL}`);
    await s.page.locator(RUN_ROW).first().waitFor({ timeout: 60000 });
    await settle(s.page, 800);
    await s.throttle();
    const heads = s.page.locator('[data-testid="runs-table"] thead th button, [data-testid="runs-table"] thead [role="columnheader"] button');
    const n = Math.min(6, await heads.count());
    const w = await begin(s.page);
    for (let round = 0; round < 3; round++)
      for (let i = 0; i < n; i++) {
        await heads.nth(i).click({ timeout: 5000 }).catch(() => {});
        await s.page.waitForTimeout(60);
      }
    await s.page.locator(RUN_ROW).first().click({ position: { x: 300, y: 10 }, trial: true }).catch(() => {});
    await s.page.keyboard.press('Home').catch(() => {});
    await settle(s.page, 400);
    const m = await end(s.page, w);
    await s.ctx.close();
    return { ...m, headersClicked: n };
  },

  /** Runs list -> run page -> back, five different runs: time to header, overview, rows; time back to the list. */
  async 'nav-roundtrip'() {
    const s = await fresh();
    await s.page.goto(`${BASE}${RUNS_URL}`);
    await s.page.locator(RUN_ROW).first().waitFor({ timeout: 60000 });
    await settle(s.page, 1500);
    await s.throttle();
    const per: Array<Record<string, number | null>> = [];
    const all: Metrics[] = [];
    for (let i = 0; i < 5; i++) {
      const row = s.page.locator(RUN_ROW).nth(i * 3 + 1);
      const link = row.locator('a[href*="/runs/"]').first();
      await link.hover();
      await s.page.waitForTimeout(150);
      const w = await begin(s.page, RUN_WATCH);
      await link.click();
      await s.page.locator(ITEM_ROW).first().waitFor({ timeout: 60000 });
      await s.page.waitForTimeout(300);
      const m = await end(s.page, w);
      const wb = await begin(s.page, { rows: RUN_ROW });
      await s.page.goBack();
      await s.page.locator(RUN_ROW).first().waitFor({ timeout: 60000 });
      await s.page.waitForTimeout(400);
      const mb = await end(s.page, wb);
      per.push({ hero: m.marks.hero ?? null, overview: m.marks.overview ?? null, rows: m.marks.rows ?? null, tbt: m.tbtMs, back: mb.marks.rows ?? null, backTbt: mb.tbtMs, blank: m.blankFrames + mb.blankFrames });
      all.push(m, mb);
    }
    await s.ctx.close();
    const med = (k: string) => r1(median(per.map((p) => (p[k] ?? NaN) as number)));
    const agg = all[0]!;
    return {
      ...agg,
      marks: { hero: med('hero'), overview: med('overview'), rows: med('rows'), backToList: med('back') },
      tbtMs: med('tbt'),
      backTbtMs: med('backTbt'),
      blankFrames: per.reduce((n, p) => n + (p.blank ?? 0), 0),
      worstLoafMs: r1(Math.max(...all.map((m) => m.worstLoafMs ?? 0))),
      inpMs: r1(Math.max(...all.map((m) => m.inpMs ?? 0))),
      jankPct: r1(median(all.map((m) => m.jankPct ?? 0))),
      frameP95: r1(median(all.map((m) => m.frameP95 ?? 0))),
      cls: Number(Math.max(...all.map((m) => m.cls)).toFixed(4)),
      per,
    };
  },

  /** Crazy navigation: click a run, go back after 120 ms, next run, 15 times; then the page must settle without errors. */
  async 'nav-storm'() {
    const s = await fresh();
    await s.page.goto(`${BASE}${RUNS_URL}`);
    await s.page.locator(RUN_ROW).first().waitFor({ timeout: 60000 });
    await settle(s.page, 1000);
    await s.throttle();
    const w = await begin(s.page);
    const t = Date.now();
    for (let i = 0; i < 15; i++) {
      const link = s.page.locator(RUN_ROW).nth(i % 10).locator('a[href*="/runs/"]').first();
      await link.click({ timeout: 10000 }).catch(() => {});
      await s.page.waitForTimeout(120);
      // back only when the click left the list (a back from the list would leave the app)
      if (s.page.url().includes('/runs/')) await s.page.goBack().catch(() => {});
      await s.page.waitForTimeout(120);
    }
    await s.page.locator(RUN_ROW).nth(4).locator('a[href*="/runs/"]').first().click();
    await s.page.locator(ITEM_ROW).first().waitFor({ timeout: 60000 });
    const settledMs = Date.now() - t;
    await settle(s.page, 500);
    const m = await end(s.page, w);
    await s.ctx.close();
    return { ...m, settledMs, consoleErrors: s.errors.length, consoleSample: s.errors.slice(0, 3) };
  },

  /** Deep link to the 5,000-item run. */
  async 'huge-cold-load'() {
    const s = await fresh(1440, 900, RUN_WATCH);
    await s.throttle();
    const w = { t0: 0, t1: NaN };
    await s.page.goto(`${BASE}${runUrl(seed.huge)}`);
    await s.page.locator(ITEM_ROW).first().waitFor({ timeout: 90000 });
    await settle(s.page, 1500);
    const m = await end(s.page, w);
    await s.ctx.close();
    return { ...m, requests: s.requests(), consoleErrors: s.errors.length };
  },

  /** Fling the whole 5,000-item run page down and back, End / Home jumps, while the mouse sits on the table. */
  async 'huge-scroll-fling'() {
    const s = await fresh();
    await s.page.goto(`${BASE}${runUrl(seed.huge)}`);
    await s.page.locator(ITEM_ROW).first().waitFor({ timeout: 90000 });
    await settle(s.page, 2000);
    await s.throttle();
    await s.page.mouse.move(720, 500);
    const w = await begin(s.page);
    await fling(s.page, 80, 900, 8);
    await fling(s.page, 40, -1400, 8);
    await fling(s.page, 100, 1600, 0);
    await s.page.keyboard.press('End');
    await s.page.waitForTimeout(300);
    await s.page.keyboard.press('Home');
    await s.page.waitForTimeout(300);
    await fling(s.page, 60, 600, 16);
    await s.page.waitForTimeout(500);
    const m = await end(s.page, w);
    await s.ctx.close();
    return m;
  },

  /** Open and close items in the 5,000-item table: click to open, click the next, Escape; every click is timed. */
  async 'huge-item-clicks'() {
    const s = await fresh();
    await s.page.goto(`${BASE}${runUrl(seed.huge)}#run-section-items`);
    await s.page.locator(ITEM_ROW).first().waitFor({ timeout: 90000 });
    await settle(s.page, 2000);
    await s.page.locator(ITEM_ROW).first().scrollIntoViewIfNeeded();
    await s.throttle();
    const w = await begin(s.page);
    for (let i = 0; i < 10; i++) {
      const row = s.page.locator(`${ITEM_ROW}:not([data-open="true"])`).nth(i % 4);
      await row.click({ position: { x: 200, y: 12 }, timeout: 8000 }).catch(() => {});
      await s.page.waitForTimeout(250);
      if (i % 2) {
        const open = s.page.locator(`${ITEM_ROW}[data-open="true"]`).first();
        await open.click({ position: { x: 200, y: 12 }, timeout: 8000 }).catch(() => {});
        await s.page.waitForTimeout(200);
      }
    }
    await settle(s.page, 400);
    const m = await end(s.page, w);
    await s.ctx.close();
    return m;
  },

  /** Section nav jumps on the huge run, in order and back, as fast as the clicks land. */
  async 'huge-section-jumps'() {
    const s = await fresh();
    await s.page.goto(`${BASE}${runUrl(seed.huge)}`);
    await s.page.locator(ITEM_ROW).first().waitFor({ timeout: 90000 });
    await settle(s.page, 2000);
    await s.throttle();
    const links = s.page.locator('a[href^="#run-section-"]');
    const n = Math.min(10, await links.count());
    const w = await begin(s.page);
    for (const i of [...Array(n).keys(), ...[...Array(n).keys()].reverse()]) {
      await links.nth(i).click({ timeout: 5000 }).catch(() => {});
      await s.page.waitForTimeout(80);
    }
    await s.page.waitForTimeout(600);
    const m = await end(s.page, w);
    await s.ctx.close();
    return { ...m, sectionLinks: n };
  },

  /** The mouse scribbles over the huge run (hero, charts, table) with no pauses. */
  async 'huge-mouse-scribble'() {
    const s = await fresh();
    await s.page.goto(`${BASE}${runUrl(seed.huge)}`);
    await s.page.locator(ITEM_ROW).first().waitFor({ timeout: 90000 });
    await settle(s.page, 2000);
    await s.throttle();
    const w = await begin(s.page);
    for (let pass = 0; pass < 3; pass++) {
      for (let k = 0; k < 120; k++) {
        const x = 260 + ((k * 53 + pass * 211) % 1100);
        const y = 80 + ((k * 37 + pass * 97) % 780);
        await s.page.mouse.move(x, y, { steps: 2 });
      }
      await s.page.mouse.wheel(0, 900);
      await s.page.waitForTimeout(50);
    }
    await s.page.waitForTimeout(400);
    const m = await end(s.page, w);
    await s.ctx.close();
    return m;
  },

  /** Deep link to the 10-pass x 24-metric repeat run. */
  async 'wide-cold-load'() {
    const s = await fresh(1440, 900, RUN_WATCH);
    await s.throttle();
    const w = { t0: 0, t1: NaN };
    await s.page.goto(`${BASE}${runUrl(seed.wide)}`);
    await s.page.locator('#run-section-overview [data-testid="metric-card"]').first().waitFor({ timeout: 90000 });
    await settle(s.page, 1500);
    const m = await end(s.page, w);
    await s.ctx.close();
    return { ...m, requests: s.requests(), consoleErrors: s.errors.length };
  },

  /** Run page -> project tabs (Overview, Charts, Runs) -> run page, through the shell nav, twice. */
  async 'shell-tab-hops'() {
    const s = await fresh();
    await s.page.goto(`${BASE}${RUNS_URL}`);
    await s.page.locator(RUN_ROW).first().waitFor({ timeout: 60000 });
    await settle(s.page, 1000);
    await s.throttle();
    const w = await begin(s.page);
    const hops = [`${RUNS_URL}/overview`, `${RUNS_URL}/charts`, RUNS_URL, runUrl(seed.big), `${RUNS_URL}/overview`, RUNS_URL, runUrl(seed.wide), RUNS_URL];
    const times: number[] = [];
    for (const u of hops) {
      const t = Date.now();
      const a = s.page.locator(`a[href$="${u}"]`).first();
      if (await a.count()) await a.click({ timeout: 5000 }).catch(() => {});
      else await s.page.evaluate((x: string) => { history.pushState(null, '', x); dispatchEvent(new PopStateEvent('popstate')); }, u);
      await s.page.waitForFunction(() => {
        const m = document.getElementById('shell-content');
        return !!m && !m.querySelector('[aria-busy="true"]') && (m.innerText || '').trim().length > 80;
      }, null, { timeout: 30000, polling: 16 }).catch(() => {});
      times.push(Date.now() - t);
    }
    await s.page.waitForTimeout(400);
    const m = await end(s.page, w);
    await s.ctx.close();
    return { ...m, hopMsMedian: median(times), hopMsWorst: Math.max(...times), hops: times };
  },
};

const pick = process.argv.slice(2);
const names = pick.length ? pick : Object.keys(scenarios);
const results: Record<string, unknown> = {};
for (const name of names) {
  const fn = scenarios[name];
  if (!fn) throw new Error(`unknown scenario ${name}`);
  const reps: Metrics[] = [];
  for (let r = 0; r < REPS; r++) {
    try {
      reps.push(await fn());
    } catch (e) {
      console.error(name, 'rep', r, 'failed:', String(e).slice(0, 300));
    }
  }
  // median of every numeric field across reps; non-numeric fields from the median-TBT rep
  const numeric = (k: string) => r1(median(reps.map((m) => m[k] as number).filter((x) => typeof x === 'number')));
  const keys = new Set(reps.flatMap((m) => Object.keys(m)));
  const agg: Record<string, unknown> = { reps: reps.length };
  const mid = [...reps].sort((a, b) => (a.tbtMs ?? 0) - (b.tbtMs ?? 0))[reps.length >> 1];
  for (const k of keys) {
    const v = reps[0]?.[k];
    if (typeof v === 'number') agg[k] = numeric(k);
    else if (k === 'marks') {
      const mk = new Set(reps.flatMap((m) => Object.keys(m.marks ?? {})));
      agg.marks = Object.fromEntries([...mk].map((x) => [x, r1(median(reps.map((m) => (m.marks as Record<string, number>)[x]).filter((y) => typeof y === 'number')))]));
    } else agg[k] = mid?.[k];
  }
  results[name] = agg;
  console.log(name, JSON.stringify({ marks: agg.marks, tbtMs: agg.tbtMs, worstLoafMs: agg.worstLoafMs, inpMs: agg.inpMs, jankPct: agg.jankPct, frameP95: agg.frameP95, cls: agg.cls, blankFrames: agg.blankFrames }));
}
await browser.close();
const doc = { base: BASE, cpu: CPU, reps: REPS, at: new Date().toISOString(), results };
if (OUT) {
  mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
  // merge into an existing file so single scenarios can be re-run
  let prev: { results?: Record<string, unknown> } = {};
  try {
    prev = JSON.parse(readFileSync(OUT, 'utf8'));
  } catch {
    /* new file */
  }
  writeFileSync(OUT, JSON.stringify({ ...doc, results: { ...(prev.results ?? {}), ...results } }, null, 2));
}
