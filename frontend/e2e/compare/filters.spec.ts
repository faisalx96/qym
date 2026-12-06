/** Scenarios 3, 4 and 8: count-button filters, Overview tab, the rule builder, search, Display and panel chips. */
import { expect, test, type Page } from '@playwright/test';
import {
  averagesGrid,
  compareUrl,
  expectShown,
  seedScenario,
  urlParams,
  waitLoaded,
  goSection,
} from './support';
import type { CompareSeed } from './seed';

let seed: CompareSeed;
test.beforeAll(async () => {
  seed = await seedScenario('cmp-flt');
});

// round 8: a click on a number says what it filtered in the banner above the toolbar (the delta line and chips row are gone)
const banner = (page: Page) => page.getByTestId('baseline-delta-banner');
const open4 = async (page: Page, extra: Record<string, string> = {}) => {
  const { base, a, b, c } = seed.runs;
  await page.goto(compareUrl([base, a, b, c], extra));
  await waitLoaded(page);
  if (!extra.filters) await expectShown(page, 40);
};
const filtersJson = (page: Page) =>
  JSON.parse(urlParams(page).get('filters') ?? '{}') as Record<string, unknown>;

test('a count button in the averages filters the list; the banner and Clear restore it', async ({ page }) => {
  await open4(page);
  const up = averagesGrid(page).getByRole('button', {
    name: '30 items improved vs baseline on quality; filter items',
  });
  await expect(up).toHaveAttribute('aria-pressed', 'false');
  await up.click();
  await expectShown(page, 30);
  await expect(up).toHaveAttribute('aria-pressed', 'true');
  await expect(banner(page)).toContainText('improved');
  await expect(banner(page)).toContainText('quality');
  await expect
    .poll(() => (filtersJson(page).baseline as { kind: string } | undefined)?.kind)
    .toBe('improved');
  expect((filtersJson(page).baseline as { metric: string }).metric).toBe('quality');
  await expect(page.getByRole('button', { name: /^Filters/ })).toContainText('1');
  // removing the chip restores the list
  await page.locator('[data-part="items-clear-btn"]').click(); // K6: the one Clear is in the sticky nav
  await expectShown(page, 40);
  await expect(up).toHaveAttribute('aria-pressed', 'false');
  expect(urlParams(page).get('filters')).toBeNull();
  // pressing the same count again toggles it off; Clear also resets
  await up.click();
  await expectShown(page, 30);
  await up.click();
  await expectShown(page, 40);
  await averagesGrid(page)
    .getByRole('button', { name: '26 items regressed vs baseline on quality; filter items' })
    .click();
  await expectShown(page, 26);
  await page.getByRole('button', { name: /^Clear \d/ }).click();
  await expectShown(page, 40);
  await expect(banner(page)).toHaveCount(0);
});

test('count button in the Metrics table selects that metric and filters the list', async ({ page }) => {
  await open4(page);
  const table = averagesGrid(page);
  const btn = table.getByRole('button', { name: '9 items improved vs baseline on correct; filter items' });
  await btn.click();
  await expectShown(page, 9);
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
  expect(urlParams(page).get('metric')).toBe('correct');
  expect(filtersJson(page).baseline as { metric: string; kind: string }).toMatchObject({
    metric: 'correct',
    kind: 'improved',
  });
  await expect(banner(page)).toContainText('improved');
  await expect(banner(page)).toContainText('correct');
  await btn.click();
  await expectShown(page, 40);
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
});

test('Overview: threshold slider changes Pass@K and is written to ?thr=', async ({ page }) => {
  await open4(page);
  await goSection(page, 'Consistency');
  const slider = page.getByRole('slider', { name: /Pass if/ });
  await expect(slider).toBeVisible();
  const strip = async () => {
    const out: string[] = [];
    for (const l of ['Pass@4', 'Pass^4', 'Max@4', 'Consistency', 'Reliability', 'Avg score'])
      out.push(
        await page
          .locator('[data-part="stat-grid"] [role="listitem"]')
          .filter({ has: page.locator('[data-part="label"]', { hasText: l }) })
          .first()
          .innerText(),
      );
    return out.join(' | ').replace(/\s+/g, ' ');
  };
  const before = await strip();
  await slider.focus();
  await page.keyboard.press('ArrowLeft'); // 70 -> 65
  await page.keyboard.press('ArrowLeft'); // 65 -> 60
  await expect.poll(() => urlParams(page).getAll('thr')).toEqual(['quality:0.6']);
  await expect.poll(strip).not.toBe(before);
  await expect(page.locator('#compare-overview')).toContainText(/a run passes when its score is .*60/);
});

test('Overview: Winner bar and Runs-correct distribution bars set filter chips', async ({ page }) => {
  await open4(page);
  await goSection(page, 'Consistency');
  const win = page.getByRole('group', { name: 'Items won by each run' }).getByRole('button').first();
  const label = (await win.getAttribute('aria-label')) ?? '';
  const wins = Number(/won (\d+) items/.exec(label)?.[1]);
  await win.click();
  await expect(banner(page)).toContainText(/won/);
  await expectShown(page, wins);
  expect(urlParams(page).get('winner')).toMatch(/^win_\d$/);
  await win.click();
  await expectShown(page, 40);
  expect(urlParams(page).get('winner')).toBeNull();

  const bar = page.getByRole('button', { name: /^2 of 4 runs correct: \d+ items?; filter$/ });
  const n = Number(/: (\d+) items?;/.exec((await bar.getAttribute('aria-label')) ?? '')?.[1]);
  expect(n).toBeGreaterThan(0);
  await bar.click();
  await expect(banner(page)).toContainText('Passing runs = 2 of 4');
  await expectShown(page, n);
  await expect(bar).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => filtersJson(page).passRate).toEqual(['eq', 2]);
});

test('rule builder: "+ Condition" adds an editable condition row', async ({ page }) => {
  await open4(page);
  await page.getByRole('button', { name: /^Filters/ }).click();
  const builder = page.getByTestId('filter-builder');
  await expect(builder).toContainText(/no rules yet/i);
  await builder.getByRole('button', { name: 'Add condition' }).click();
  await expect(builder.getByTestId('filter-condition')).toHaveCount(1);
  const cond = builder.getByTestId('filter-condition').first();
  await cond
    .getByRole('combobox')
    .or(cond.getByRole('button', { name: /field/i }))
    .first()
    .click();
  await page.getByRole('option', { name: 'Comparison · Passing runs' }).click();
  await cond.getByRole('textbox', { name: /Passing runs value/ }).fill('2');
  await expect(page.getByRole('button', { name: /^Filters/ })).toContainText('1');
  await expect.poll(() => JSON.stringify(filtersJson(page).rules ?? {})).toContain('pass_count');
});

test('rule builder: a rules deep link edits, switches AND/OR and deletes; count and badge follow', async ({
  page,
}) => {
  const rules = (op: string) => ({
    op,
    children: [
      { field: 'pass_count', oper: 'gte', value: '2' },
      { field: 'error', oper: 'is', value: 'true' },
    ],
  });
  const total = async () =>
    Number(
      /(\d+) of/.exec(
        (await page
          .getByRole('status')
          .filter({ hasText: /of 40 items/ })
          .textContent()) ?? '',
      )![1],
    );
  // data cross-check: items with >= 2 passing runs (Overview distribution)
  await open4(page);
  await goSection(page, 'Consistency');
  const dist = await page
    .getByRole('button', { name: /^\d of 4 runs correct: \d+ items?; filter$/ })
    .evaluateAll((els) =>
      els
        .map((e) => /^(\d) of 4 runs correct: (\d+) items?/.exec(e.getAttribute('aria-label') ?? '')!)
        .map((m) => [Number(m[1]), Number(m[2])]),
    );
  const atLeast = (k: number) => dist.filter(([r]) => r >= k).reduce((s, [, n]) => s + n, 0);

  await open4(page, {
    filters: JSON.stringify({
      rules: { op: 'and', children: [{ field: 'pass_count', oper: 'gte', value: '2' }] },
    }),
  });
  const builder = page.getByTestId('filter-builder');
  await expect(builder).toBeVisible(); // a link with rules opens the builder
  await expect(builder.getByTestId('filter-condition')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^Filters/ })).toContainText('1');
  await expect(builder).toContainText('1 rule applied');
  await expect.poll(total).toBe(atLeast(2));
  expect(atLeast(2)).toBeLessThan(40);
  // edit the value
  await builder.getByRole('textbox', { name: /Passing runs value/ }).fill('4');
  await expect.poll(total).toBe(atLeast(4));
  await expect.poll(() => JSON.stringify(filtersJson(page).rules)).toContain('"value":"4"');

  // AND with a second rule can only narrow; OR can only widen
  await open4(page, { filters: JSON.stringify({ rules: rules('and') }) });
  await expect(builder.getByTestId('filter-condition')).toHaveCount(2);
  await expect(page.getByRole('button', { name: /^Filters/ })).toContainText('2');
  await expect.poll(total).toBeLessThanOrEqual(atLeast(2));
  const andCount = await total();
  await builder.getByRole('radiogroup', { name: 'Match mode' }).first().getByText('OR').click();
  await expect(builder).toContainText('any rule below may match');
  await expect.poll(total).toBeGreaterThan(andCount);
  await expect.poll(() => (filtersJson(page).rules as { op: string }).op).toBe('or');

  // delete both conditions
  await builder.getByRole('button', { name: 'Delete condition' }).nth(1).click();
  await builder.getByRole('button', { name: 'Delete condition' }).first().click();
  await expectShown(page, 40);
  await expect(page.getByRole('button', { name: /^Filters/ })).not.toContainText('1');
});

test('rule builder: "+ Group" adds a nested group', async ({ page }) => {
  await open4(page, {
    filters: JSON.stringify({
      rules: { op: 'and', children: [{ field: 'pass_count', oper: 'gte', value: '2' }] },
    }),
  });
  const builder = page.getByTestId('filter-builder');
  await builder.getByRole('button', { name: 'Add group' }).click();
  await expect(builder.getByRole('group', { name: 'Rule group' })).toBeVisible();
  await builder.getByRole('button', { name: 'Delete group' }).click();
  await expect(builder.getByRole('group', { name: 'Rule group' })).toHaveCount(0);
});

test('search debounces into ?q= and calls POST /items/search', async ({ page }) => {
  await open4(page);
  const req = page.waitForRequest((r) => r.method() === 'POST' && /\/items\/search/.test(r.url()));
  const box = page.getByRole('searchbox', { name: 'Search items' });
  await box.pressSequentially('Question 1', { delay: 20 });
  // not yet written (debounce 250 ms)...
  expect(urlParams(page).get('q')).toBeNull();
  // ...then it lands
  await expect.poll(() => urlParams(page).get('q'), { timeout: 3000 }).toBe('Question 1');
  await req;
  await expectShown(page, 11);
  await page.getByRole('button', { name: /^Clear \d/ }).click();
  await expectShown(page, 40);
  await expect(box).toHaveValue('');
  expect(urlParams(page).get('q')).toBeNull();
});

test('Sort in the toolbar; Display popover: Raw / Rendered', async ({ page }) => {
  await open4(page);
  // D11 B: Sort is the run page's Sort control, in the toolbar
  await page.locator('[data-part="items-toolbar"]').getByRole('button', { name: /Sort/ }).click();
  await page.getByRole('option', { name: 'Latency ↑' }).click();
  await expect.poll(() => urlParams(page).get('sort')).toBe('latency_asc');
  await page.getByRole('button', { name: 'Display' }).click();
  const mode = page.getByRole('radiogroup', { name: 'Text', exact: true });
  await mode.getByText('Rendered').click();
  await expect(mode.getByRole('radio', { name: 'Rendered' })).toBeChecked();
  await mode.getByText('Raw').click();
  await expect(mode.getByRole('radio', { name: 'Raw' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('radiogroup', { name: 'Text', exact: true })).toHaveCount(0);
});

test('Categories and Errors tabs: pressing a row / card filters the items and adds a chip', async ({
  page,
}) => {
  await open4(page);
  await goSection(page, 'Categories');
  // r19 (note 5): one key at a time, as on the run page; complexity is picked when the picker shows
  const pick = page.locator('[data-part="category-picker"]').getByRole('radio', { name: /^complexity/ });
  if (await pick.count()) await pick.click();
  // a value of the key table is the row button; it carries the item count
  const easy = page
    .locator('[data-part="category-table"] [data-testid="category-row"][data-value="easy"]')
    .first();
  const n = Number(await easy.getAttribute('data-items'));
  await easy.click();
  await expectShown(page, n);
  await expect(banner(page)).toContainText('Complexity: easy');
  await expect(easy).toHaveAttribute('aria-pressed', 'true');
  await easy.click();
  await expectShown(page, 40);

  await goSection(page, 'Errors');
  const card = page
    .getByTestId('error-card')
    .filter({ hasText: /TimeoutError/ })
    .first();
  await expect(card).toBeVisible();
  await card.click();
  await expect(banner(page)).toContainText(/Task error/);
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  const shown = Number(
    /^(\d+) of/.exec(
      (await page
        .getByRole('status')
        .filter({ hasText: /of 40 items/ })
        .textContent()) ?? '',
    )![1],
  );
  expect(shown).toBeGreaterThan(0);
  expect(shown).toBeLessThan(40);
  expect(((filtersJson(page).errors ?? {}) as Record<string, unknown>).task).toBeTruthy();
  await page.locator('[data-part="items-clear-btn"]').click(); // K6: the one Clear is in the sticky nav
  await expectShown(page, 40);
});
