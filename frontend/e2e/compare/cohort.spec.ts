/** Scenario 7: cohort links - banner, Compare | Sweep, verdict, stat cards, outcome filters, item pane, reverse. */
import { expect, test, type Page } from '@playwright/test';
import { cohortUrl, itemDetail, paneOutputs, seedScenario, urlParams, waitLoaded } from './support';
import type { CompareSeed } from './seed';
import { part } from './r8';

let seed: CompareSeed;
test.beforeAll(async () => {
  seed = await seedScenario('cmp-coh');
});

const url = (extra: Record<string, string> = {}) => {
  const { base, a, b, c } = seed.runs;
  return cohortUrl([b, base], [a, c], { cohortALabel: 'Weak', cohortBLabel: 'Strong', ...extra });
};
const banner = (page: Page) => page.getByRole('group', { name: 'Compare sides' });
const view = (page: Page) => page.getByRole('radiogroup', { name: 'View', exact: true });
const sweep = (page: Page) => page.getByTestId('sweep-view');
const verdictWord = async (page: Page) => {
  const t = (await part(page, 'sweep-verdict').innerText()).toUpperCase();
  return /IMPROVED|REGRESSED|WITHIN NOISE/.exec(t)?.[0] ?? '';
};

test('banner: labels from the URL, inline rename commits on Enter and rewrites the URL', async ({ page }) => {
  await page.goto(url());
  await waitLoaded(page);
  await expect(banner(page)).toContainText('Weak');
  await expect(banner(page)).toContainText('Strong');
  await expect(banner(page).getByText(/^2 runs$/)).toHaveCount(2);
  await banner(page).getByRole('button', { name: 'Rename cohort A' }).click();
  const field = banner(page).getByRole('textbox', { name: 'Label for cohort A' });
  await expect(field).toBeFocused();
  await field.fill('Baseline family');
  await field.press('Enter');
  await expect.poll(() => urlParams(page).get('cohortALabel')).toBe('Baseline family');
  expect(urlParams(page).get('cohortBLabel')).toBe('Strong');
  await expect(banner(page)).toContainText('Baseline family');
  await expect(banner(page).getByRole('textbox')).toHaveCount(0);
  // Escape cancels
  await banner(page).getByRole('button', { name: 'Rename cohort B' }).click();
  await banner(page).getByRole('textbox', { name: 'Label for cohort B' }).fill('zzz');
  await page.keyboard.press('Escape');
  await expect(banner(page).getByRole('textbox')).toHaveCount(0);
  expect(urlParams(page).get('cohortBLabel')).toBe('Strong');
});

test('the View switch goes between Compare and Sweep and keeps the cohort params', async ({ page }) => {
  await page.goto(url());
  await waitLoaded(page);
  await view(page).getByText('Sweep').click();
  await expect(sweep(page)).toBeVisible();
  expect(urlParams(page).get('tab')).toBe('sweep');
  expect(urlParams(page).getAll('cohortA')).toHaveLength(2);
  const word = (await verdictWord(page)).toLowerCase();
  expect(['improved', 'regressed', 'within noise']).toContain(word);
  await view(page).getByText('Compare').click();
  await expect(sweep(page)).toHaveCount(0);
  await expect(page.getByTestId('item-list')).toBeVisible();
  expect(urlParams(page).get('tab')).toBeNull();
  expect(urlParams(page).getAll('cohortA')).toHaveLength(2);
});

test('Sweep: verdict banner and five stat cards', async ({ page }) => {
  await page.goto(url({ tab: 'sweep' }));
  await expect(sweep(page)).toBeVisible();
  await expect(part(page, 'sweep-verdict')).toContainText(/improved|regressed|within noise/i);
  await expect(part(page, 'sweep-verdict')).toContainText('paired items');
  const stats = sweep(page).getByRole('region', { name: 'Cohort metrics', exact: true });
  // round 25: the five cohort tiles are StatTiles (a list); each value carries its verdict
  await expect(stats.locator('[data-testid="sweep-stat"][data-verdict]')).toHaveCount(5);
  const cards = stats.getByRole('list', { name: 'Cohort metrics' }).getByRole('listitem');
  await expect(cards).toHaveCount(5);
  await expect(cards.nth(0)).toContainText('Pass@2');
  await expect(cards.nth(1)).toContainText('Avg@2');
  await expect(cards.nth(2)).toContainText('Consistency');
  await expect(cards.nth(3)).toContainText('Reliability');
  await expect(cards.nth(4)).toContainText('Pass^2');
  for (const i of [0, 1, 2, 3, 4]) await expect(cards.nth(i)).toContainText('→');
  await expect(sweep(page)).toContainText('Weak vs Strong');
});

test('Sweep: outcome cards set sweepMove / sweepOutcome and filter the table', async ({ page }) => {
  await page.goto(url({ tab: 'sweep' }));
  await expect(sweep(page)).toBeVisible();
  const rows = sweep(page).getByRole('region', { name: 'Items' }).locator('[data-part="sweep-item-row"]');
  const total = await rows.count();
  expect(total).toBeGreaterThan(5);
  // round 25: an outcome tile's count is a button named "<n> <label>"
  const card = (label: string) =>
    sweep(page)
      .getByRole('list', { name: 'Outcome summary' })
      .getByRole('button', { name: new RegExp(`^\\d+ ${label}$`) });
  const num = async (label: string) => Number((await card(label).innerText()).split('\n')[0]);

  const improved = await num('Improved');
  expect(improved).toBeGreaterThan(0);
  await card('Improved').click();
  await expect.poll(() => urlParams(page).get('sweepMove')).toBe('improved');
  await expect(card('Improved')).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(improved);
  await card('Improved').click();
  await expect.poll(() => urlParams(page).get('sweepMove')).toBeNull();
  await expect(rows).toHaveCount(total);

  const fixed = await num('Decisively fixed');
  await card('Decisively fixed').click();
  await expect.poll(() => urlParams(page).get('sweepOutcome')).toBe('right_sweeps_left');
  await expect(card('Decisively fixed')).toHaveAttribute('aria-pressed', 'true');
  if (fixed > 0) await expect(rows).toHaveCount(fixed);
  else await expect(sweep(page).getByText('No items match these filters')).toBeVisible();
  // deep link restores it
  await page.reload();
  await expect(sweep(page)).toBeVisible();
  await expect(card('Decisively fixed')).toHaveAttribute('aria-pressed', 'true');
});

test('Sweep: a row opens the item in the pane at the side (no dialog); Escape closes and focus returns', async ({
  page,
}) => {
  await page.goto(url({ tab: 'sweep' }));
  await expect(sweep(page)).toBeVisible();
  // round 25: the row of the platform DataTable is the opener (as the Compare tab's items)
  const opener = sweep(page).locator('[data-part="sweep-item-row"]').first();
  const id = (await opener.getAttribute('data-item-id')) ?? '';
  expect(id).toMatch(/^cmp-/);
  await opener.click();
  // the same pane as the compare list: not a dialog, so the Sweep table stays in reach and no focus trap exists
  const pane = itemDetail(page, id);
  await expect(pane).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(opener).toHaveAttribute('aria-current', /.+/);
  await expect(paneOutputs(pane)).toHaveCount(4);
  // the pane header shows the two cohort sides with their pass dots
  await expect(pane.locator('[data-part="sweep-pane-sides"]')).toBeVisible();
  await expect.poll(() => urlParams(page).get('item')).toBe(id);
  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('Sweep: Reverse sides flips the sides and the delta sign', async ({ page }) => {
  await page.goto(url({ tab: 'sweep' }));
  await expect(sweep(page)).toBeVisible();
  const headers = () =>
    sweep(page).getByRole('region', { name: 'Items' }).getByRole('columnheader').allInnerTexts();
  const norm = async () => (await headers()).map((h) => h.replace(/[↕↑↓]/g, '').trim().toLowerCase());
  // round 25: the Compare tab's # and Input cells; Metadata shows because the seed items carry domain / complexity
  expect(await norm()).toEqual(['#', 'input', 'metadata', 'weak', 'strong', 'move']);
  const word = await verdictWord(page);
  const btn = sweep(page).getByRole('button', { name: 'Reverse sides' });
  await btn.click();
  await expect.poll(() => urlParams(page).get('sweepReverse')).toBe('1');
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(norm).toEqual(['#', 'input', 'metadata', 'strong', 'weak', 'move']);
  const flipped = await verdictWord(page);
  const mirror: Record<string, string> = {
    IMPROVED: 'REGRESSED',
    REGRESSED: 'IMPROVED',
    'WITHIN NOISE': 'WITHIN NOISE',
  };
  expect(flipped).toBe(mirror[word]);
  await btn.click();
  await expect.poll(() => urlParams(page).get('sweepReverse')).toBeNull();
});
