/** Round 8: title block, cohort banner, run cards (C-title-1, C-cohort-1, C-run-1..6). */
import { expect, test } from '@playwright/test';
import { cohortUrl, compareUrl, urlParams, waitLoaded } from './support';
import { box, noSidewaysScroll, openCompare, part, seedR8, within, type R8Seed } from './r8';

let s: R8Seed;
test.beforeAll(async () => {
  test.setTimeout(240_000);
  s = await seedR8('r8-runs');
});

test('C-title-1 (r19): the header is the run hero; the title, the controls and Export share band 1', async ({
  page,
}) => {
  await openCompare(page, s.four, 1440);
  const block = part(page, 'title-block');
  expect(await block.evaluate((e) => e.tagName)).toBe('SECTION');
  const h1 = block.getByRole('heading', { level: 1 });
  const css = await h1.evaluate((e) => ({
    size: getComputedStyle(e).fontSize,
    weight: getComputedStyle(e).fontWeight,
  }));
  expect(css.size).toBe(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--font-title').trim(),
    ),
  );
  expect(Number(css.weight)).toBe(650);
  // band 2: the run hero's labelled facts (sentence case labels, no meta lines)
  const facts = block.getByTestId('compare-hero-facts');
  await expect(facts.locator('dt').first()).toHaveText('Runs');
  const exp = block.locator('[data-part="page-actions"]').getByRole('link', { name: 'Export HTML' });
  within(
    (await box(exp)).y + (await box(exp)).h / 2,
    (await box(h1)).y + (await box(h1)).h / 2,
    6,
    'Export on the title row',
  );
  expect((await box(block)).h).toBeLessThanOrEqual(140);
});

test('C-title-1: at 390 the hero has no sideways scroll and Export wraps under the title', async ({
  page,
}) => {
  await openCompare(page, s.four, 390);
  const block = part(page, 'title-block');
  const exp = block.getByRole('link', { name: 'Export HTML' });
  expect((await box(exp)).y).toBeGreaterThan((await box(block.getByRole('heading', { level: 1 }))).y);
  await noSidewaysScroll(page);
});

test('C-cohort-1 (r19): two side chips in the hero, one row from 1024, the sides band at most 56 high at 1440', async ({
  page,
}) => {
  const { base, a, b, c } = s.seed.runs;
  for (const [w, cols] of [
    [1440, 2],
    [1024, 2],
    [390, 1],
  ] as const) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.goto(cohortUrl([b, base], [a, c], { cohortALabel: 'Weak', cohortBLabel: 'Strong' }));
    await waitLoaded(page);
    const banner = part(page, 'cohort-banner');
    await expect(banner).toContainText('Compare sides');
    const sides = part(page, 'cohort-side');
    await expect(sides).toHaveCount(2);
    // r19: the label is the run hero's fact label, sentence case (no uppercase eyebrow)
    expect(await banner.locator('dt').evaluate((e) => getComputedStyle(e).textTransform)).toBe('none');
    await expect(sides.first().locator('[data-part="run-letter"]')).toHaveText('A');
    await expect(sides.first()).toContainText('Weak');
    await expect(sides.first()).toContainText('2 runs');
    await expect(sides.first().getByRole('button', { name: 'Rename cohort A' })).toBeVisible();
    const [b1, b2] = [await box(sides.nth(0)), await box(sides.nth(1))];
    const sameRow = Math.abs(b1.y - b2.y) < 2;
    expect(sameRow, `${w}: chips in ${cols} row(s)`).toBe(cols === 2);
    // r19: the sides band sits inside the hero card, under its hairline
    await expect(part(page, 'title-block').locator('[data-part="cohort-banner"]')).toHaveCount(1);
    if (w === 1440) expect((await box(banner)).h).toBeLessThanOrEqual(56);
    await noSidewaysScroll(page);
  }
});

// r23 NAV: a card is never narrower than the run page's three Overview counts need (about 35rem), so four runs are
// 2 + 2 at 1440 and one column at 1024 and 390 (measured on the AFTER server with four seed runs: 582 / 762 / 320).
test('C-run-1: 2-up at 1440, 1-up at 1024 and 390; the same card at any run count', async ({ page }) => {
  for (const [w, cardW, tol] of [
    [1440, 582, 3],
    [1024, 762, 3],
    [390, 320, 2],
  ] as const) {
    await openCompare(page, s.four, w);
    const cards = part(page, 'run-card');
    within((await box(cards.first())).w, cardW, tol, `card width at ${w}`);
  }
  await openCompare(page, s.four, 1440);
  within(
    (await box(part(page, 'run-card').first())).h,
    206,
    4,
    'card height (r23: Overview counts, hero facts)',
  );
  await openCompare(page, s.eight, 1440);
  const hs = await part(page, 'run-card').evaluateAll((els) =>
    els.map((e) => Math.round(e.getBoundingClientRect().height)),
  );
  expect(Math.max(...hs) - Math.min(...hs)).toBeLessThanOrEqual(4);
  within((await box(part(page, 'run-grid'))).h, 866, 8, 'four rows of 2 for 8 runs (r23, amended from 500)');
});

// r23 NAV (owner: "should dynamically fill spaces, and never have empty like this!"): every row of cards is filled
// edge to edge. Measured on the AFTER server: 3 runs at 1440 are 582 + 582 and one 1178 card; 5 runs at 2576 are
// 3 x 762 and 2 x 1150; 7 runs at 2576 are 4 x 568 and 3 x 762.
test('C-run-7: no row of run cards ends on an empty slot', async ({ page }) => {
  for (const [refs, w] of [
    [s.four.slice(0, 3), 1440],
    [s.eight.slice(0, 5), 2576],
    [s.eight.slice(0, 7), 2576],
    [s.eight.slice(0, 5), 1440],
  ] as const) {
    await openCompare(page, [...refs], w);
    const grid = await box(part(page, 'run-grid'));
    const rows = await part(page, 'run-card').evaluateAll((els) => {
      const by = new Map<number, number>();
      for (const e of els) {
        const b = e.getBoundingClientRect();
        const top = Math.round(b.top);
        by.set(top, Math.max(by.get(top) ?? 0, b.right));
      }
      return [...by.values()];
    });
    for (const right of rows)
      within(right, grid.right, 2, `${refs.length} runs at ${w}: the row ends at the grid edge`);
  }
});

test('C-run-2/3/4: card head, stat strip and the six meta rows', async ({ page }) => {
  await openCompare(page, s.four, 1440);
  const card = part(page, 'run-card').first();
  await expect(card.locator('[data-part="run-name"]')).toBeVisible();
  expect(
    Number(
      await card
        .locator('[data-part="run-name"]')
        .evaluate((e) => getComputedStyle(e.lastElementChild!).fontWeight),
    ),
  ).toBe(650);
  await expect(card.locator('[data-part="baseline-tag"]')).toHaveCount(1);
  await expect(part(page, 'run-card').nth(1).locator('[data-part="baseline-tag"]')).toHaveCount(0);
  within((await box(card.locator('[data-part="run-status"] > *'))).h, 20, 2, 'status badge');
  const x = card.locator('[data-part="run-remove"]');
  within((await box(x)).w, 24, 1, 'remove width');
  within((await box(x)).h, 24, 1, 'remove height');
  // strip (r23): the run page's Overview counts, 3 compact-header cells; the number stays white, only the tile is red
  // when errors > 0
  const cells = card.locator('[data-part="run-stat-strip"] [role="group"] > div');
  await expect(cells).toHaveCount(3);
  const val = await cells
    .nth(0)
    .locator('[class*="value"]')
    .evaluate((e) => ({ f: getComputedStyle(e).fontFamily, w: getComputedStyle(e).fontWeight }));
  expect(val.f).toMatch(/mono/i);
  expect(Number(val.w)).toBe(700);
  const errTile = (i: number) =>
    part(page, 'run-card')
      .nth(i)
      .locator('[data-part="run-stat-strip"] [role="group"] > div')
      .nth(2)
      .locator('[class*="icon"]')
      .evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(await errTile(0)).not.toBe(await errTile(3));
  // meta (r23): the run hero's Fact cells in the hero's order, three to a row = 2 rows of label over value
  const meta = card.locator('[data-part="run-meta"]');
  await expect(meta.locator('dt')).toHaveText(['Task', 'Dataset', 'Model', 'Owner', 'Started', 'Runtime']);
  within((await box(meta)).h, 88, 2, 'meta list');
});

test('K2 (C062): a repeat run counts executions, with items × passes under the strip', async ({ page }) => {
  await openCompare(page, [s.seed.runs.repeat3, s.seed.runs.base], 1440);
  const card = part(page, 'run-card').first();
  await expect(
    card.locator('[data-part="run-stat-strip"] [role="group"] > div > [class*="label"]'),
  ).toHaveText(['Executions', 'Completed', 'Errors']);
  await expect(card.locator('[data-part="run-passes"]')).toContainText('× 3 passes');
});

test('C-run-2: the remove button is absent at two runs', async ({ page }) => {
  const { base, c } = s.seed.runs;
  await openCompare(page, [base, c], 1440);
  await expect(part(page, 'run-remove')).toHaveCount(0);
});

test('C-run-5: the left border is 3 px in the run colour', async ({ page }) => {
  await openCompare(page, s.four, 1440);
  const rails = await part(page, 'run-card').evaluateAll((els) =>
    els.map((e) => {
      const article = e.firstElementChild as HTMLElement;
      const cs = getComputedStyle(article);
      const sw = getComputedStyle(
        e.querySelector('[data-part="run-name"]')!.firstElementChild as HTMLElement,
      ).backgroundColor;
      return { w: cs.borderInlineStartWidth, c: cs.borderInlineStartColor, sw };
    }),
  );
  for (const r of rails) {
    expect(r.w).toBe('3px');
    expect(r.c).toBe(r.sw);
  }
});

test('C-run-6: X removes the run, updates the URL, moves focus to the next X; Enter works; the name says what it removes', async ({
  page,
}) => {
  await openCompare(page, s.four, 1440);
  const { base, a, b, c } = s.seed.runs;
  const x = part(page, 'run-remove');
  await expect(x.nth(1)).toHaveAttribute('aria-label', 'Remove cand-a-sonnet from the comparison');
  await x.nth(1).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => urlParams(page).getAll('runs')).toEqual([base, b, c]);
  await expect(part(page, 'run-card')).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Remove cand-b-small from the comparison' })).toBeFocused();
  void a;
});

test('C-run-1: 8 runs at 390 stack one card per row without sideways scroll', async ({ page }) => {
  await openCompare(page, s.eight, 390);
  await noSidewaysScroll(page);
  const tops = await part(page, 'run-card').evaluateAll(
    (els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().y))).size,
  );
  expect(tops).toBe(8);
  await page.goto(compareUrl(s.four));
});
