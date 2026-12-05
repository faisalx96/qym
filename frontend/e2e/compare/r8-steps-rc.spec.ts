/** Round 8: Step latency (C-step-1) and Root cause (C-rc-1) appear only with data, in the averages and error-card recipes. */
import { expect, test } from '@playwright/test';
import { client, closeItem, openItem } from './support';
import { createApiKey, seedTracedRun } from './seed';
import { box, openCompare, part, seedR8, within, type R8Seed } from './r8';
import { openRootCause } from './paneRootCause';

let s: R8Seed;
let traced = '';
test.beforeAll(async () => {
  test.setTimeout(240_000);
  s = await seedR8('r8-step');
  traced = await seedTracedRun(client, await createApiKey(client, s.seed.projectId), 'r8-step-traced');
});

test('C-step-1: no Steps section without spans; with a traced run the run page Step timings, one line per run', async ({
  page,
}) => {
  await openCompare(page, s.four, 1440);
  await expect(part(page, 'section-steps')).toHaveCount(0);
  await expect(part(page, 'section-nav').getByRole('link', { name: 'Steps' })).toHaveCount(0);
  await openCompare(page, [traced, s.seed.runs.base], 1440);
  await expect(part(page, 'section-steps')).toBeVisible();
  await expect(part(page, 'section-nav').getByRole('link', { name: 'Steps' })).toBeVisible();
  // Round 18: the run page's Step timings card; each step row holds one line per compared run.
  const card = part(page, 'step-timings');
  await expect(card.getByRole('toolbar', { name: 'Step timings view' })).toBeVisible();
  const table = card.getByRole('table');
  await expect(table).toBeVisible();
  await expect(table.getByRole('columnheader', { name: /^Step/ })).toBeVisible();
  const step = table.getByRole('rowgroup').first();
  await expect(step.locator('[data-part="run-name"]')).toHaveCount(2);
  const line = step.getByRole('row').first();
  within((await box(line.getByRole('cell').first())).h, 30, 2, 'step line');
  // order (r19, the run page's order): Averages, Overview, Trace statistics, Steps, Categories, Errors
  const order = await page
    .locator('[data-report-section]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-part')));
  expect(order.indexOf('section-steps')).toBeGreaterThan(order.indexOf('section-overview'));
  expect(order.indexOf('section-steps')).toBeLessThan(order.indexOf('section-categories'));
  expect(order.indexOf('section-categories')).toBeLessThan(order.indexOf('section-errors'));
});

test('C-rc-1: no Root cause section without analyses; an issue adds one card per category that filters on click', async ({
  page,
}) => {
  const { base, a } = s.seed.runs;
  await openCompare(page, [base, a], 1440);
  await expect(part(page, 'section-root-cause')).toHaveCount(0);
  const pane = await openItem(page, 'cmp-004', 2);
  await openRootCause(pane);
  // the Root cause section of the pane has one issues block for each run, in the order of the runs: the first is the base run
  await pane
    .getByRole('region', { name: /^Root-cause issues for / })
    .first()
    .getByRole('button', { name: 'Add issue' })
    .click();
  const dialog = page.getByTestId('issue-dialog');
  await dialog.getByRole('button', { name: /Category/ }).click();
  await page.getByRole('option', { name: 'New category' }).click();
  await dialog.getByRole('textbox', { name: 'New category' }).fill('Hallucination');
  await dialog.getByRole('textbox', { name: 'Finding' }).fill('Invented a clause number');
  await page.getByTestId('issue-save').click();
  await expect(dialog).toHaveCount(0);
  // the pane lies over the report sections: close it before the click on a section card
  await closeItem(page);
  const cards = part(page, 'root-cause-card');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Hallucination');
  await expect(cards.first()).toContainText('1 issue');
  await expect(cards.first().locator('[data-part="root-cause-run"]')).toHaveCount(2);
  await expect(cards.first()).toHaveAttribute('role', 'button');
  await cards.first().click();
  await expect(part(page, 'baseline-delta-banner')).toContainText('Root cause: Hallucination');
  await expect(page.getByRole('status').filter({ hasText: /of 40 items/ })).toContainText('1 of 40');
});
