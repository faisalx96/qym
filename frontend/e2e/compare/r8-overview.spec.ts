/** Round 8: Comparison overview (C-ov-1..6): controls in the head, stat grid, winner bar, distribution bar. */
import { expect, test, type Page } from '@playwright/test';
import { expectShown, urlParams } from './support';
import { box, openCompare, part, seedR8, within, type R8Seed } from './r8';

let s: R8Seed;
test.beforeAll(async () => {
  test.setTimeout(240_000);
  s = await seedR8('r8-ov');
});

const navControls = (page: Page) => part(page, 'page-controls');

test('K6 (C154): Metric and the pass slider sit in the sticky nav, not in the Overview head; both keep the URL', async ({
  page,
}) => {
  await openCompare(page, s.four, 1440);
  const slider = navControls(page).getByRole('slider', { name: /Pass if/ });
  const metric = navControls(page)
    .locator('[data-part="metric-control"]')
    .getByRole('button', { name: /Metric/ });
  await expect(slider).toBeVisible();
  await expect(metric).toBeVisible();
  await expect(part(page, 'section-overview').getByRole('slider')).toHaveCount(0);
  await expect(
    part(page, 'section-overview').getByRole('radiogroup', { name: 'Overview metric' }),
  ).toHaveCount(0);
  // metric -> URL and the stat values change
  const stat = () => part(page, 'stat-grid').innerText();
  const before = await stat();
  await metric.click();
  await page.getByRole('option', { name: 'correct' }).click();
  await expect.poll(() => urlParams(page).get('metric')).toBe('correct');
  await expect.poll(stat).not.toBe(before);
  // slider -> thr
  await metric.click();
  await page.getByRole('option', { name: 'quality' }).click();
  await slider.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => urlParams(page).getAll('thr')).toEqual(['quality:0.6']);
});

test('C-ov-2/3 (r23): the stat strip is the run page StatTiles: 8 / 4 / 2 framed tiles per row', async ({
  page,
}) => {
  // r23 (owner: "this section is different from the run details"): the shared StatTiles, not the old 1 px grid
  const tiles = () => part(page, 'stat-grid').getByRole('listitem');
  for (const [w, h, perRow, boxW] of [
    [1440, 76, 8, 140],
    [1024, 160, 4, null],
    [390, 327, 2, null],
  ] as const) {
    await openCompare(page, s.four, w);
    const grid = part(page, 'stat-grid');
    within((await box(grid)).h, h, 3, `grid height at ${w}`);
    const tops = await tiles().evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().y)));
    expect(tops.filter((t) => t === tops[0]).length).toBe(perRow);
    if (boxW) within((await box(tiles().first())).w, boxW, 3, 'tile width');
    within((await box(tiles().first())).h, 76, 2, 'tile height');
    const border = await tiles()
      .first()
      .evaluate((e) => getComputedStyle(e).borderTopWidth);
    expect(border).toBe('1px');
  }
  await openCompare(page, s.four, 1440);
  const label = await tiles()
    .first()
    .locator('[data-part="label"]')
    .evaluate((e) => ({ t: getComputedStyle(e).textTransform, w: getComputedStyle(e).fontWeight }));
  expect(label.t).toBe('uppercase');
  expect(Number(label.w)).toBe(650);
  const value = await tiles()
    .first()
    .locator('[data-part="value"]')
    .evaluate((e) => ({ f: getComputedStyle(e).fontFamily, w: getComputedStyle(e).fontWeight }));
  expect(value.f).toMatch(/mono/i);
  expect(Number(value.w)).toBe(700);
  // every tile carries a help marker; the Errors value is red above 0, Avg latency neutral
  for (const t of await tiles().all())
    await expect(t.getByRole('button', { name: /^Explain / })).toHaveCount(1);
  const values = await tiles().evaluateAll((els) =>
    els.map((e) => {
      const v = e.querySelector('[data-part="value"]')!;
      return { danger: v.hasAttribute('data-danger'), text: v.textContent ?? '' };
    }),
  );
  expect(values[7]!.danger).toBe(Number(values[7]!.text) > 0);
  expect(values[6]!.danger).toBe(false);
});

test('C-ov-4: the winner bar fills its card (36 to 96 high), proportional, named and clickable; the legend lists every run and Ties', async ({
  page,
}) => {
  await openCompare(page, s.four, 1440);
  const bar = part(page, 'winner-bar');
  // r26 (D3 follow-up): the bar grows with the card that the chart card stretches, between 36 and 96 px
  const barH = (await box(bar)).h;
  expect(barH).toBeGreaterThanOrEqual(36);
  expect(barH).toBeLessThanOrEqual(96);
  const segs = bar.getByRole('button');
  const n = await segs.count();
  expect(n).toBeGreaterThanOrEqual(2);
  const wins: number[] = [];
  const widths: number[] = [];
  for (let i = 0; i < n; i++) {
    const label = (await segs.nth(i).getAttribute('aria-label')) ?? '';
    wins.push(Number(/won (\d+) items|^(\d+) ties/.exec(label)?.[1] ?? /^(\d+) ties/.exec(label)?.[1]));
    widths.push((await box(segs.nth(i))).w);
  }
  // widths are proportional to wins (flex-grow = wins)
  const ratio = widths.map((w, i) => w / wins[i]!);
  for (const r of ratio) within(r, ratio[0]!, ratio[0]! * 0.06, 'width per win');
  const seg = await segs.first().evaluate((e) => ({
    bg: getComputedStyle(e).backgroundColor,
    f: getComputedStyle(e.firstElementChild!).fontFamily,
    s: getComputedStyle(e).fontSize,
    w: getComputedStyle(e).fontWeight,
  }));
  expect(seg.f).toMatch(/mono/i);
  expect(seg.s).toBe('11px');
  expect(Number(seg.w)).toBe(650);
  const legend = part(page, 'winner-legend');
  await expect(legend.locator('li')).toHaveCount(5); // 4 runs + Ties
  await expect(legend).toContainText('Ties');
  // r26 (D3 note): a horizontal legend, one entry per run (tag, wins, share), then Ties last
  await expect(legend.locator('li').last()).toContainText('Ties');
  await expect(legend.locator('li').first()).toContainText('%');
  const cut = await legend.evaluate((e) => e.scrollWidth > e.clientWidth + 1);
  expect(cut).toBe(false);
  // click: filters by winner
  const label = (await segs.first().getAttribute('aria-label')) ?? '';
  const count = Number(/won (\d+) items/.exec(label)![1]);
  await segs.first().click();
  await expectShown(page, count);
  expect(urlParams(page).get('winner')).toMatch(/^win_\d$/);
  await expect(part(page, 'baseline-delta-banner')).toContainText('won');
});

test('C-ov-4: with 8 runs the legend lists every run and Ties, and nothing is clipped', async ({ page }) => {
  await openCompare(page, s.eight, 1440);
  const legend = part(page, 'winner-legend');
  expect(await legend.evaluate((e) => e.scrollWidth > e.clientWidth + 1)).toBe(false);
  await expect(legend.locator('li')).toHaveCount(9);
});

test('C-ov-5: correct per item is the run page Pass distribution: a column per count, one number each, clicking filters by pass count', async ({
  page,
}) => {
  await openCompare(page, s.four, 1440);
  // r18 (owner note 4): the run page's BarColumns in a ChartCard, one column per k = 0..4, the count above the bar
  const plot = part(page, 'distribution-bar');
  await expect(plot.locator('[data-correct]')).toHaveCount(5);
  await expect(part(page, 'distribution-legend')).toHaveCount(0);
  const first = plot
    .getByRole('button', { name: /^Correct in \d of 4 runs: [1-9]\d* items?, filter the items$/ })
    .first();
  const label = (await first.getAttribute('aria-label')) ?? '';
  const m = /^Correct in (\d) of 4 runs: (\d+) items?/.exec(label)!;
  await expect(first.locator('[data-part="count"]')).toHaveAttribute('data-text', m[2]!);
  await first.click();
  await expectShown(page, Number(m[2]));
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(part(page, 'baseline-delta-banner')).toContainText(`Passing runs = ${m[1]} of 4`);
  // the old stacked bar and histogram are gone
  await expect(
    part(page, 'section-overview').getByRole('button', { name: /^\d of 4 runs correct: \d+ items?/ }),
  ).toHaveCount(0);
});

test('C-ov-6: the overview section is at most 450 high at 1440 with 4 runs', async ({ page }) => {
  await openCompare(page, s.four, 1440);
  // amended from 410 (round 25): the winner legend is a list, a 32px row per run and Ties (5 rows), measured 443.3
  // on a seeded 4-run compare
  expect((await box(part(page, 'section-overview'))).h).toBeLessThanOrEqual(450);
});

test('C-kbd-2: winner and distribution segments activate on Enter and Space', async ({ page }) => {
  await openCompare(page, s.four, 1440);
  const seg = part(page, 'winner-bar').getByRole('button').first();
  await seg.focus();
  await page.keyboard.press('Enter');
  await expect(seg).toHaveAttribute('aria-pressed', 'true');
  await seg.focus();
  await page.keyboard.press('Space');
  await expect(seg).toHaveAttribute('aria-pressed', 'false');
});
