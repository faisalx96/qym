/**
 * Compare behaviours of test_performance_views_browser.py (step timings: one run read and one
 * line per traced compared column; a slow superseded search never replaces the newest results).
 */
import { expect, test, type Route } from '@playwright/test';
import { compareUrl, client, expectShown, seedScenario, urlParams, waitLoaded, goSection } from './support';
import { createApiKey, seedTracedRun, type CompareSeed } from './seed';

let seed: CompareSeed;
let traced: string;
test.beforeAll(async () => {
  seed = await seedScenario('cmp-cutover');
  const token = await createApiKey(client, seed.projectId);
  traced = await seedTracedRun(client, token, 'traced');
});

const group = (ms: number) => ({
  phase: 'task',
  kind: 'TOOL',
  step_type: 'lookup',
  n: 1,
  error_count: 0,
  mean_ms: ms,
  median_ms: ms,
  p5_ms: ms,
  p25_ms: ms,
  p75_ms: ms,
  p95_ms: ms,
});

test('the Steps section is the run page Step timings: each traced column reads its own run, one line per column', async ({
  page,
}) => {
  const { base, a } = seed.runs;
  // Round 18: the section's presence is still the pooled group_by=ref read; the lines are one run read per traced column.
  const pooled: string[] = [];
  const perRun: string[] = [];
  await page.route(/\/api\/runs\/step-latency\?/, (route: Route) => {
    const url = new URL(route.request().url());
    const refs = url.searchParams.get('run_ids')!.split(',');
    if (url.searchParams.get('group_by') === 'ref') pooled.push(route.request().url());
    else perRun.push(route.request().url());
    route.fulfill({
      json: {
        run_ids: refs,
        rollup: url.searchParams.get('rollup'),
        passes: [],
        trace_count: refs.length,
        groups: [group(100)],
        groups_by_ref: Object.fromEntries(refs.map((ref, i) => [ref, [group(100 + i * 50)]])),
      },
    });
  });
  await page.goto(compareUrl([traced, base, a]));
  await waitLoaded(page);
  await goSection(page, 'Steps');
  await expect.poll(() => pooled.length).toBe(1);
  // Only the traced run has spans: one read, of that run alone (its own pass and items).
  await expect.poll(() => perRun.length).toBe(1);
  const q = new URL(perRun[0]!).searchParams;
  expect(q.get('run_ids')).toBe(traced);
  expect(q.get('group_by')).toBeNull();
  const card = page.locator('[data-part="step-timings"]');
  await expect(card.getByRole('toolbar', { name: 'Step timings view' })).toBeVisible();
  const table = card.getByRole('table');
  await expect(table.getByRole('rowheader', { name: /lookup/ })).toBeVisible();
  await expect(table.getByRole('rowgroup').first()).toContainText('100ms');
  // The columns with no traces are named under the table.
  await expect(card).toContainText('No traces:');
  // Removing a column does not read the remaining columns again.
  await page
    .getByRole('button', { name: /^Remove / })
    .last()
    .click();
  await expect.poll(() => urlParams(page).getAll('runs')).toEqual([traced, base]);
  await goSection(page, 'Steps');
  await expect.poll(() => pooled.length).toBe(2);
  expect(perRun).toHaveLength(1);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a slow superseded search never replaces the newest results', async ({ page }) => {
  const { base, a } = seed.runs;
  const held: Array<() => void> = [];
  await page.route(/\/items\/search/, async (route: Route) => {
    const body = route.request().postDataJSON() as { conditions?: Array<{ value: string }> };
    if (body.conditions?.some((c) => c.value === 'Question 1')) {
      const response = await route.fetch();
      await new Promise<void>((resolve) => held.push(resolve));
      await route.fulfill({ response });
    } else await route.continue();
  });
  await page.goto(compareUrl([base, a]));
  await waitLoaded(page);
  const box = page.getByRole('searchbox', { name: 'Search items' });
  await box.fill('Question 1');
  await expect.poll(() => held.length).toBeGreaterThan(0);
  await box.fill('Question 17');
  await expect.poll(() => urlParams(page).get('q')).toBe('Question 17');
  await expectShown(page, 1);
  held.forEach((release) => release());
  await page.waitForTimeout(500);
  await expectShown(page, 1);
  await expect(page.getByTestId('item-row')).toHaveCount(1);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
