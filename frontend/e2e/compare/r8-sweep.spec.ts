/**
 * Round 8: the Sweep page (C-sw-1..8, C-exp-8). Round 25: the Compare tab's frame - a section nav, ReportSection
 * panels, StatTiles and the platform DataTable.
 */
import { expect, test, type Page } from '@playwright/test';
import { cohortUrl, itemDetail, paneOutputs, waitLoaded } from './support';
import { box, noSidewaysScroll, part, seedR8, within, type R8Seed } from './r8';

let s: R8Seed;
test.beforeAll(async () => {
  test.setTimeout(240_000);
  s = await seedR8('r8-sweep');
});

const open = async (page: Page, width: number) => {
  const { base, a, b, c } = s.seed.runs;
  await page.setViewportSize({ width, height: 900 });
  await page.goto(
    cohortUrl([b, base], [a, c], { cohortALabel: 'Weak', cohortBLabel: 'Strong', tab: 'sweep' }),
  );
  await expect(page.getByTestId('sweep-view')).toBeVisible();
};

test('C-sw-1: the header carries Compare | Sweep and Export; the Sweep sections have the section nav', async ({
  page,
}) => {
  await open(page, 1440);
  const block = part(page, 'title-block');
  await expect(block.getByRole('radiogroup', { name: 'View' })).toBeVisible();
  await expect(block.getByRole('link', { name: 'Export HTML' })).toBeVisible();
  await expect(part(page, 'cohort-banner')).toBeVisible();
  const sweep = page.getByTestId('sweep-view');
  // round 25: the Compare tab's section nav, with the Metric picker and Reverse sides at its end
  const nav = sweep.getByRole('navigation', { name: 'Sweep sections' });
  await expect(nav).toBeVisible();
  for (const label of ['Cohort metrics', 'Outcomes', 'Items']) await expect(nav).toContainText(label);
  await expect(nav.locator('[data-part="metric-control"]')).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Reverse sides' })).toBeVisible();
  await expect(part(page, 'sweep-section-metrics')).toContainText(
    'Weak vs Strong across 2 runs per cohort, on quality.',
  );
  await expect(page.getByTestId('scope-bar')).toHaveCount(0);
});

test('C-sw-2: the verdict is a badge, a title and an evidence line over a 3 px edge in the verdict colour', async ({
  page,
}) => {
  await open(page, 1440);
  const v = part(page, 'sweep-verdict');
  await expect(v.getByText(/Improved|Regressed|Within noise/)).toBeVisible();
  expect((await box(v)).h).toBeLessThanOrEqual(70);
  const title = await v
    .locator('[data-part="sweep-verdict-title"]')
    .evaluate((e) => ({ s: getComputedStyle(e).fontSize, w: getComputedStyle(e).fontWeight }));
  expect(title.s).toBe('13px');
  expect(Number(title.w)).toBe(650);
  const sub = await v
    .locator('p')
    .first()
    .evaluate((e) => getComputedStyle(e).fontSize);
  expect(sub).toBe('11px');
  const edge = await v.evaluate((e) => {
    const c = getComputedStyle(e, '::after');
    return { h: c.height, bg: c.backgroundColor };
  });
  expect(edge.h).toBe('3px');
  const verdict = await v.getAttribute('data-verdict');
  expect(['improved', 'regressed', 'within_noise']).toContain(verdict);
  const token = await page.evaluate(
    (n) => {
      const el = document.createElement('i');
      el.style.color = `var(${n})`;
      document.body.appendChild(el);
      const c = getComputedStyle(el).color;
      el.remove();
      return c;
    },
    verdict === 'improved' ? '--success' : verdict === 'regressed' ? '--error' : '--border-strong',
  );
  expect(edge.bg).toBe(token);
});

test('C-sw-3: the filter bar is one row of five fields, at most 90 high', async ({ page }) => {
  await open(page, 1440);
  const bar = part(page, 'sweep-filters');
  expect((await box(bar)).h).toBeLessThanOrEqual(90);
  for (const label of ['Move', 'Outcome', 'Search sweep items', 'Metadata', 'Values'])
    await expect(bar).toContainText(label.replace('Search sweep items', 'Search'));
  const tops = await bar
    .locator('button, input:not([type=checkbox])')
    .evaluateAll((els) =>
      els
        .filter((e) => (e as HTMLElement).offsetParent)
        .map((e) => `${e.tagName}:${Math.round(e.getBoundingClientRect().y)}`),
    );
  expect(new Set(tops.map((t) => t.split(':')[1])).size, tops.join(' ')).toBe(1);
});

test('C-sw-4: five equal StatTiles; from -> to, the change and the noise band under it', async ({ page }) => {
  await open(page, 1440);
  const tiles = part(page, 'sweep-stat-cards').getByRole('listitem');
  await expect(tiles).toHaveCount(5);
  const ws = await tiles.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
  expect(Math.max(...ws) - Math.min(...ws)).toBeLessThanOrEqual(2);
  const cells = part(page, 'sweep-stat-cards').getByTestId('sweep-stat');
  for (const c of await cells.all()) {
    await expect(c).toContainText('→');
    await expect(c).toContainText(/noise|no band/);
    expect(['improved', 'regressed', 'within_noise', 'none']).toContain(await c.getAttribute('data-verdict'));
  }
  // the StatTiles value: mono
  const f = await cells.first().evaluate((e) => getComputedStyle(e).fontFamily);
  expect(f).toMatch(/mono/i);
});

test('C-sw-5/6: the breakdown is a DataTable with text deltas; seven outcome StatTiles with coloured values', async ({
  page,
}) => {
  await open(page, 1440);
  const table = part(page, 'sweep-by-table');
  await expect(table).toBeVisible();
  const rows = table.locator('tbody tr');
  expect(await rows.count()).toBeGreaterThan(1);
  await expect(table.locator('thead th').first()).toBeVisible();
  // round 25: a change is text (value -> value, then the change), never a pill
  const delta = table.locator('[data-part="sweep-domain-delta"]').first();
  await expect(delta).toContainText(/\d\.\d pts/);
  expect(await delta.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  const tiles = part(page, 'sweep-outcome-cards').getByRole('listitem');
  await expect(tiles).toHaveCount(7);
  const card = (label: string) =>
    part(page, 'sweep-outcome-cards').getByRole('button', { name: new RegExp(`^\\d+ ${label}$`) });
  const value = await card('Improved').evaluate((e) => ({
    f: getComputedStyle(e).fontFamily,
    c: getComputedStyle(e).color,
  }));
  expect(value.f).toMatch(/mono/i);
  const regressed = await card('Regressed').evaluate((e) => getComputedStyle(e).color);
  expect(regressed).not.toBe(value.c);
});

test('C-sw-7/C-exp-8: item rows have the # and Input cells, dots and k/n, a move; a row opens the item pane', async ({
  page,
}) => {
  await open(page, 1440);
  const rows = part(page, 'sweep-item-row');
  expect(await rows.count()).toBeGreaterThan(5);
  const first = rows.first();
  // round 25: the Compare tab's # and Input cells; the id is the Input cell's second line
  await expect(first.locator('[data-part="item-index"]')).toHaveText(/^#\d+$/);
  await expect(first.locator('[data-part="item-title"]')).toBeVisible();
  await expect(first.locator('[data-part="sweep-pass-cell"]')).toHaveCount(2);
  const dot = first.locator('[data-part="sweep-pass-cell"]').first().getByRole('img').locator('span').first();
  within((await box(dot)).w, 13, 1, 'pass dot');
  await expect(first.locator('[data-part="sweep-pass-cell"]').first()).toContainText(/\d\/2/);
  await expect(first).toContainText(/[+−0]\d?/);
  const opener = first; // the row of the platform DataTable is the opener
  const id = (await first.getAttribute('data-item-id')) ?? '';
  await first.click({ position: { x: 24, y: 10 } });
  // the item opens in the pane at the side (the pane of the compare list), not in a dialog
  const pane = itemDetail(page, id);
  await expect(pane).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(first).toHaveAttribute('data-open', '');
  await expect(paneOutputs(pane)).toHaveCount(4);
  await expect(pane.locator('[data-part="sweep-pane-sides"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
  await expect(opener).toBeFocused();
  // Enter on the row opens it too
  await page.keyboard.press('Enter');
  await expect(pane).toBeVisible();
});

test('C-sw-8: at 390 the stat cards are two per row and only the tables scroll sideways, inside their own wrapper', async ({
  page,
}) => {
  await open(page, 390);
  const cells = part(page, 'sweep-stat-cards').getByRole('listitem');
  const tops = await cells.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().y)));
  expect(tops.filter((t) => t === tops[0]).length).toBe(2);
  await noSidewaysScroll(page);
  void waitLoaded;
});
