/** Round 8: Performance by category and Error distribution (C-cat-1..5, C-err-1..3). */
import { expect, test, type Locator } from '@playwright/test';
import { expectShown, urlParams } from './support';
import { box, noSidewaysScroll, openCompare, part, seedR8, shell, within, type R8Seed } from './r8';

let s: R8Seed;
test.beforeAll(async () => {
  test.setTimeout(240_000);
  s = await seedR8('r8-cat');
});

test('C-cat-1 (r19 note 5): the run page Category picker "key N" shows one key at a time; the key is URL-backed', async ({
  page,
}) => {
  await openCompare(page, s.four, 1440);
  const picker = part(page, 'category-picker');
  const keys = picker.getByRole('radiogroup', { name: 'Category' }).getByRole('radio');
  await expect(keys).toHaveCount(2);
  // r23: the key name only, no count badge (the nav metric control's recipe)
  await expect(keys.first()).toHaveAccessibleName('complexity');
  await expect(part(page, 'category-key')).toHaveCount(1);
  await picker.getByRole('radio', { name: /^domain/ }).click();
  await expect(part(page, 'category-key').getByRole('heading', { level: 4 })).toHaveText('domain');
  expect(urlParams(page).get('category')).toBe('domain');
  await page.reload();
  await expect(part(page, 'category-key').getByRole('heading', { level: 4 })).toHaveText('domain');
  // the key toggles of r18 are gone
  await expect(part(page, 'category-chip-bar')).toHaveCount(0);
  await openCompare(page, s.four, 390);
  await noSidewaysScroll(page);
});

test('C-cat-2/3/4 (r19 note 5): the run page Compare card with a column group per run; one line per value', async ({
  page,
}) => {
  await openCompare(page, s.four, 1440, { category: 'complexity' });
  const key = part(page, 'category-key');
  await expect(key).toHaveCount(1);
  await expect(key.getByRole('heading', { level: 4 })).toHaveText('complexity');
  await expect(key).toContainText('Overall average');
  const table = key.locator('[data-part="category-table"]');
  // one head per run, centred over its group; the baseline carries the tag
  const heads = table.locator('[data-part="category-colhead"]');
  await expect(heads).toHaveCount(4);
  await expect(heads.first()).toContainText('Baseline');
  const values = table.getByTestId('category-row');
  await expect(values).toHaveCount(3);
  const easy = table.locator('[data-testid="category-row"][data-value="easy"]');
  const cells = easy.locator('[data-part="category-cell"]');
  await expect(cells).toHaveCount(4);
  // the run page bar cell: a track and the overall-average tick per run
  await expect(easy.getByTestId('category-tick')).toHaveCount(4);
  // the change has its own column, for the three compared runs only
  await expect(easy.locator('[data-part="category-change"]')).toHaveCount(3);
  // r27 (S10): one Items column, pinned after Value, when every run counts the same items; else one per run
  const shared = (await table.locator('[data-items-column]').getAttribute('data-items-column')) === 'shared';
  await expect(easy.locator('[data-part="category-items"]')).toHaveCount(shared ? 1 : 4);
  // every row is one line of the run page's regular height (r26 "floaty": --row-regular, spacing not lines)
  for (const row of await values.all()) within((await box(row)).h, 44, 1, 'row height');
  // a run head sits over its group, centred
  const centre = async (l: Locator) => {
    const b = await box(l);
    return b.x + b.w / 2;
  };
  const group = heads.nth(1);
  within(await centre(group.locator('> *').first()), await centre(group), 2, 'centred run head');
  // the old cards are gone
  await expect(part(page, 'category-card')).toHaveCount(0);
  for (const w of [1024, 390]) {
    await openCompare(page, s.four, w, { category: 'complexity' });
    // the table scrolls on its own with the Value column pinned; the page does not scroll
    await noSidewaysScroll(page);
    const scroller = part(page, 'category-table');
    const name = scroller.locator('[data-testid="category-row"] [data-part="name"]').first();
    const x = (await box(name)).x;
    await scroller.evaluate((e) => (e.scrollLeft = e.scrollWidth));
    within((await box(name)).x, x, 1, 'pinned Value column');
  }
});

test('C-cat-5: a value filters, shows the banner and the Filters badge, scrolls to the list; no sidebar, no width change', async ({
  page,
}) => {
  await openCompare(page, s.four, 1440, { category: 'complexity' });
  const before = (await box(part(page, 'section-categories'))).w;
  const easy = part(page, 'category-table').locator('[data-testid="category-row"][data-value="easy"]');
  const n = Number(await easy.getAttribute('data-items'));
  await easy.click();
  await expectShown(page, n);
  await expect(easy).toHaveAttribute('aria-pressed', 'true');
  await expect(part(page, 'baseline-delta-banner')).toContainText('Complexity: easy');
  await expect(page.getByRole('button', { name: /^Filters/ })).toContainText('1');
  await expect(page.getByRole('complementary', { name: 'Quick filters' })).toHaveCount(0);
  await expect
    .poll(
      async () =>
        Math.abs(
          (await box(part(page, 'section-items'))).y - (await box(part(page, 'section-nav'))).bottom - 12,
        ),
      { timeout: 5000 },
    )
    .toBeLessThanOrEqual(6);
  expect((await box(part(page, 'section-categories'))).w).toBe(before);
  void shell;
  // Enter and Space activate the value button
  await easy.focus();
  await page.keyboard.press('Enter');
  await expectShown(page, 40);
  await page.keyboard.press('Space');
  await expectShown(page, n);
});

test('C-err-1/2 (r18 note 7): the run page errors view: groups with a count, cards of at least 280, every run listed by its tag with its count', async ({
  page,
}) => {
  await openCompare(page, s.four, 1440);
  const groups = part(page, 'error-group');
  await expect(groups).toHaveCount(2);
  await expect(groups.first()).toContainText(/task errors/i);
  await expect(groups.nth(1)).toContainText(/metric errors/i);
  await expect(groups.first().locator('svg').first()).toBeVisible();
  const cards = part(page, 'error-card');
  const timeout = cards.filter({ hasText: /TimeoutError/ });
  // r18: the run page grid, tracks of at least 280 that share the row
  expect((await box(timeout)).w).toBeGreaterThanOrEqual(280 - 1);
  // the metric error is in the metric group, as on the run page
  await expect(
    groups
      .nth(1)
      .locator('[data-part="error-card"]')
      .filter({ hasText: /JudgeError/ }),
  ).toHaveCount(1);
  // every run is listed in every card, by its tag: the run with no errors (cand-c-same) shows 0, muted
  for (const card of await cards.all()) await expect(card.locator('[data-part="error-run"]')).toHaveCount(4);
  const rows = timeout.locator('[data-part="error-run"]');
  await expect(rows.nth(3)).toContainText('0');
  await expect(rows.nth(3)).toHaveAttribute('data-zero', '');
  const count = await rows
    .nth(0)
    .locator('span')
    .last()
    .evaluate((e) => getComputedStyle(e).fontFamily);
  expect(count).toMatch(/mono/i);
});

test('C-err-1: 8 runs list every run too and the card stays at most 280 high', async ({ page }) => {
  await openCompare(page, s.eight, 1440);
  const timeout = part(page, 'error-card').filter({ hasText: /TimeoutError/ });
  await expect(timeout.locator('[data-part="error-run"]')).toHaveCount(8);
  expect((await box(timeout)).h).toBeLessThanOrEqual(280); // amended from 240: the narrower card (panel padding, owner decision H6) wraps the message
});

test('C-err-3: the head of the card is a button; a click on the card, Enter and Space filter the items with no layout change', async ({
  page,
}) => {
  await openCompare(page, s.four, 1440);
  const card = part(page, 'error-card').filter({ hasText: /TimeoutError/ });
  // r18: the run page card: the filter is its toggle button; Show more is a sibling of it
  const head = card.getByTestId('error-card');
  await expect(head).toHaveRole('button');
  const before = (await box(part(page, 'section-errors'))).w;
  await card.click();
  await expect(head).toHaveAttribute('aria-pressed', 'true');
  await expect(part(page, 'baseline-delta-banner')).toContainText('Task error');
  const shown = await page
    .getByRole('status')
    .filter({ hasText: /of 40 items/ })
    .textContent();
  expect(Number(/^(\d+) of/.exec(shown ?? '')![1])).toBeLessThan(40);
  expect((await box(part(page, 'section-errors'))).w).toBe(before);
  await head.focus();
  await page.keyboard.press('Enter');
  await expect(head).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Space');
  await expect(head).toHaveAttribute('aria-pressed', 'true');
  // Show more of the message does not filter
  const more = card.getByRole('button', { name: 'Show more' });
  if (await more.count()) {
    await more.click();
    await expect(head).toHaveAttribute('aria-pressed', 'true');
  }
});
