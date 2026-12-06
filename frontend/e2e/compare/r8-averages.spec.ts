/**
 * Round 8: Per-run averages (C-avg-1..9), including the count-button journey. r19: the table is the run page's By pass
 * recipe, one row per compared run or pass and one centred column per measure, the run column pinned at the start.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectShown, urlParams } from './support';
import { box, noSidewaysScroll, openCompare, part, seedR8, shell, within, type R8Seed } from './r8';

let s: R8Seed;
test.beforeAll(async () => {
  test.setTimeout(240_000);
  s = await seedR8('r8-avg');
});

test('K1 (C036): the Baseline select is by the page title (14 rem x 24); the sticky nav has no Baseline and no pass toggle', async ({
  page,
}) => {
  await openCompare(page, s.four, 1440);
  const control = part(page, 'title-block').locator('[data-part="baseline-control"]');
  await expect(control).toBeVisible();
  const trigger = control.getByRole('button', { name: /Baseline/ });
  within((await box(trigger)).w, 224, 3, 'select width');
  within((await box(trigger)).h, 24, 1, 'select height');
  // K6 (C154): the sticky nav holds Metric, the slider, Filters and Clear, but not the Baseline or the pass toggle
  await expect(
    part(page, 'section-nav').locator('[data-part="baseline-control"], [role=radiogroup]'),
  ).toHaveCount(0);
  // no repeat run selected: no pass toggle
  await expect(page.getByRole('radiogroup', { name: 'Repeat run columns' })).toHaveCount(0);
});

const rows = (page: Page) => page.locator('[data-testid="average-row"]');

test('C-avg-1: with a repeat run the head carries Run average | Each pass and it switches the rows', async ({
  page,
}) => {
  await openCompare(page, [s.seed.runs.repeat3, s.seed.runs.base], 1440);
  const toggle = part(page, 'section-averages').getByRole('radiogroup', { name: 'Repeat run columns' });
  await expect(toggle).toBeVisible();
  await expect(rows(page)).toHaveCount(2);
  await toggle.getByText('Each pass').click();
  await expect.poll(() => urlParams(page).get('columns')).toBe('passes');
  await expect(rows(page)).toHaveCount(4);
  await toggle.getByText('Run average').click();
  await expect(rows(page)).toHaveCount(2);
});

// r19 (owner: "ugly and not the right and best layout"): the run page By pass table, full section width; when the
// columns do not fit, the table scrolls inside its card with the run column pinned.
const scroller = (t: Locator) => t.locator('[data-dt-scroller]');
// the DataTable is a grid (role="grid"), not a plain table
const grid = (page: Page) => page.getByRole('grid', { name: 'Per-run averages' });

test('C-avg-2/3: 1440 with 4 runs: one row per run, the card fills the section, heads centred over values', async ({
  page,
}) => {
  await openCompare(page, s.four, 1440);
  await expect(rows(page)).toHaveCount(4);
  const heads = grid(page).getByRole('columnheader');
  await expect(heads.first()).toHaveText(/^Run/);
  for (const name of ['correct', 'Avg latency', 'Median latency', 'Errors', 'Items'])
    await expect(grid(page).getByRole('columnheader', { name: new RegExp(name) })).toHaveCount(1);
  const card = await box(part(page, 'averages-table'));
  within(card.w, (await box(part(page, 'section-averages'))).w - 2 * 16, 40, 'card fills the section');
  // every row has the same height
  const hs = await rows(page).evaluateAll((rs) =>
    rs.map((r) => Math.round(r.getBoundingClientRect().height)),
  );
  expect(new Set(hs).size).toBe(1);
  // the head of the first metric is centred over its values
  const head = await box(grid(page).getByRole('columnheader', { name: /correct/ }));
  const value = await box(part(page, 'averages-value').first());
  within(value.x + value.w / 2, head.x + head.w / 2, 12, 'value under its head');
  // the run name sits on one line with its letter and the Baseline tag
  const base = rows(page).first().locator('[data-part="averages-run"]');
  await expect(base.locator('[data-part="baseline-tag"]')).toHaveText('Baseline');
  expect((await box(base)).h).toBeLessThanOrEqual(28);
});

test('C-avg-2/4: 8 runs at 1024 scroll inside the card with the run column pinned; the page does not scroll', async ({
  page,
}) => {
  await openCompare(page, s.eight, 1024);
  await expect(rows(page)).toHaveCount(8);
  const sc = scroller(part(page, 'averages-table'));
  const [sw, cw] = await sc.evaluate((e) => [e.scrollWidth, e.clientWidth]);
  expect(sw).toBeGreaterThan(cw);
  const head = grid(page).getByRole('columnheader').first();
  const x0 = (await box(head)).x;
  await sc.evaluate((e) => e.scrollTo(300, 0));
  within((await box(head)).x, x0, 2, 'pinned run column');
  await noSidewaysScroll(page);
});

test('C-avg-5/6/8: the change sits on the value line, coloured only beyond noise; latency and errors', async ({
  page,
}) => {
  await openCompare(page, s.four, 1440);
  // the value: mono, the run page ScoreValue band colour
  const value = part(page, 'averages-value').first();
  expect(await value.evaluate((e) => getComputedStyle(e).fontFamily)).toMatch(/mono/i);
  // the baseline row has the values only
  const baseRow = rows(page).first();
  await expect(baseRow).toHaveAttribute('data-baseline', '');
  await expect(baseRow.locator('[data-part="averages-delta"]')).toHaveCount(0);
  await expect(baseRow.locator('[data-part="averages-counts"]')).toHaveCount(0);
  // the change: on the value's line, mono, signed points, the band in the title and the screen reader text
  const cell = rows(page).nth(1).locator('[data-part="averages-cell"][data-kind="metric"]').first();
  const delta = cell.locator('[data-part="averages-delta"]');
  within(
    (await box(delta)).y + (await box(delta)).h / 2,
    (await box(cell.locator('[data-part="averages-value"]'))).y + 10,
    6,
    'one line',
  );
  expect(await delta.evaluate((e) => getComputedStyle(e).fontFamily)).toMatch(/mono/i);
  await expect(delta).toContainText('pts');
  // r26 (D2-A): the noise mark leads, the band follows; the title says beyond or within noise with the band
  await expect(delta).toHaveAttribute('title', /(beyond|within) noise \(95% band ±/);
  await expect(delta.locator(':scope > span').first()).toHaveText(/^[▲▼≈]$/);
  const verdicts = await part(page, 'averages-delta').evaluateAll((ds) =>
    ds.map((d) => [d.getAttribute('data-verdict'), getComputedStyle(d).color]),
  );
  const muted = verdicts.filter(([v]) => v === 'within_noise').map(([, c]) => c);
  const loud = verdicts.filter(([v]) => v === 'improved' || v === 'regressed').map(([, c]) => c);
  for (const c of loud) expect(muted).not.toContain(c);
  // latency: value and percent; errors: the count, with the kinds in its title
  await expect(rows(page).nth(1).locator('[data-row="latency"]')).toContainText('%');
  const errors = page.locator('[data-row="errors"] [data-tone="danger"]').first();
  await expect(errors).toHaveAttribute('title', /task error|scorer error/);
});

test('C-avg-7: a count button filters, scrolls the list under the nav, shows the banner and moves nothing sideways', async ({
  page,
}) => {
  await openCompare(page, s.four, 1440);
  const widths = async () => ({
    runs: (await box(part(page, 'run-grid'))).w,
    avg: (await box(part(page, 'averages-table'))).w,
    cats: (await box(part(page, 'section-categories'))).w,
    errs: (await box(part(page, 'section-errors'))).w,
    items: (await box(part(page, 'section-items'))).w,
  });
  const before = await widths();
  const btn = part(page, 'averages-counts').first().locator('button').first();
  within((await box(btn)).h, 24, 1, 'count button height (C201: 24 px)');
  expect((await box(btn)).w).toBeGreaterThanOrEqual(24);
  await expect(btn).toHaveAttribute('aria-label', /^\d+ items improved vs baseline on correct/);
  await btn.click();
  await expect(part(page, 'baseline-delta-banner')).toBeVisible();
  await expect(part(page, 'baseline-delta-banner')).toContainText('improved');
  await expect(page.getByRole('button', { name: /^Filters/ })).toContainText('1');
  await expectShown(page, 9);
  // the list head is under the nav (+12 +-6) once the scroll settles
  await expect
    .poll(
      async () =>
        Math.abs(
          (await box(part(page, 'section-items'))).y - (await box(part(page, 'section-nav'))).bottom - 12,
        ),
      { timeout: 5000 },
    )
    .toBeLessThanOrEqual(6);
  expect(await widths()).toEqual(before);
  await expect(page.getByRole('complementary', { name: 'Quick filters' })).toHaveCount(0);
  void shell;
});

test('C-avg-7: count buttons activate with Enter and Space', async ({ page }) => {
  await openCompare(page, s.four, 1440);
  const btn = part(page, 'averages-counts').first().locator('button').first();
  await btn.focus();
  await page.keyboard.press('Enter');
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
  await btn.focus();
  await page.keyboard.press('Space');
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
});

test('C-avg-9: at 390 the table scrolls inside its card and the page does not scroll sideways', async ({
  page,
}) => {
  await openCompare(page, s.four, 390);
  await expect(rows(page)).toHaveCount(4);
  const [sw, cw] = await scroller(part(page, 'averages-table')).evaluate((e) => [
    e.scrollWidth,
    e.clientWidth,
  ]);
  expect(sw).toBeGreaterThan(cw);
  await noSidewaysScroll(page);
});
