/** J1 + scenarios 1 and 12: open a run, hero, metric cards, counts, error states, legacy URL, virtualization. */
import { test, expect } from '@playwright/test';
import {
  showItems,
  itemPane,
  itemRow,
  itemsCount,
  metricCard,
  openRun,
  paneBlock,
  runUrl,
  seedClassic,
  seedProject,
  seedRepeat,
  type Seeded,
} from './support';

let s: Seeded;
let classic: string;
let repeat: string;

test.beforeAll(async () => {
  s = await seedProject('rd-overview');
  classic = await seedClassic(s);
  repeat = await seedRepeat(s);
});

test.describe('open a run (J1, scenario 1)', () => {
  test('hero shows id, status, pager, metric cards, items count; title names the run', async ({ page }) => {
    await openRun(page, s.slug, classic);
    const hero = page.getByRole('region', { name: 'Run summary' });
    await expect(hero.getByRole('heading', { level: 1 })).toHaveText(classic);
    await expect(hero).toContainText(/completed/i);
    await expect(page).toHaveTitle(new RegExp(classic));
    await expect(hero.getByRole('navigation', { name: 'Previous and next run' })).toBeVisible();
    // items count + stat strip
    expect(await itemsCount(page)).toEqual([240, 240]);
    const strip = page.getByLabel('Run counts');
    await expect(strip).toContainText('240');
    // one card per metric in the analysis panel
    for (const m of ['exact_match', 'quality', 'hallucination', 'tokens_used']) {
      await expect(metricCard(page, m)).toBeVisible();
    }
    // default 20 per page
    await expect(page.getByText('1–20 of 240 items')).toBeVisible();
    await showItems(page);
    // the table is virtualized: only the rows in view (up to the page of 20) are in the DOM
    const rows = await page.locator('tr[data-item-id]').count();
    expect(rows).toBeGreaterThanOrEqual(5);
    expect(rows).toBeLessThanOrEqual(20);
  });

  test('the header shows the facts and the versioning, config and metadata chips without a click (round 3 P6)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openRun(page, s.slug, classic);
    const hero = page.getByRole('region', { name: 'Run summary' });
    // task, dataset and model tags with their links, start time and runtime
    await expect(hero.getByRole('link', { name: 'rag_answer' })).toHaveAttribute('href', /task=rag_answer/);
    await expect(hero.getByRole('link', { name: 'qa-arabic-v3' })).toBeVisible();
    await expect(hero.getByRole('link', { name: 'gpt-5-mini' })).toBeVisible();
    await expect(page.getByTestId('hero-runtime')).toBeVisible();
    // the header ceiling is 200px and the first data section starts on the first screen
    expect((await hero.boundingBox())!.height).toBeLessThanOrEqual(200);
    expect((await page.locator('#run-section-overview').boundingBox())!.y).toBeLessThan(450);
    // the versioning details, config and metadata are chips, not hidden behind a chevron
    await expect(page.getByRole('button', { name: /run details/i })).toHaveCount(0);
    const band = hero.getByRole('group', { name: 'Versioning, config and metadata' });
    await expect(band).toContainText('retriever_index');
    await expect(band).toContainText('temperature');
    await expect(hero).toContainText('Owner');
  });

  test('390px: the header fits its ceiling and the first data section is reachable', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openRun(page, s.slug, classic);
    const hero = page.getByRole('region', { name: 'Run summary' });
    await expect(hero.getByRole('link', { name: 'rag_answer' })).toBeVisible();
    const h = await hero.boundingBox();
    expect(h!.height).toBeLessThanOrEqual(570); // compact ceiling amended 520 -> 570 (run-detail.md P6-3)
    const overview = (await page.locator('#run-section-overview').boundingBox())!;
    expect(overview.y).toBeLessThan(1100);
  });

  test('J10, R4, C173: Export HTML sits in the Actions menu and builds the file from the React export page', async ({
    page,
  }) => {
    await openRun(page, s.slug, classic);
    await page.getByTestId('run-actions').click();
    // The file is built in the browser from the built export page; the frozen template is not asked for.
    const template = page.waitForRequest((r) => r.url().endsWith('/api/export/run-template'));
    const legacy: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/export-html')) legacy.push(r.url());
    });
    await page.getByRole('menuitem', { name: 'Export HTML' }).click();
    await template;
    expect(legacy).toEqual([]);
  });

  test('metric cards: boolean split, score histogram, numeric range, error notes', async ({ page }) => {
    await openRun(page, s.slug, classic);
    const em = metricCard(page, 'exact_match');
    await expect(em.locator('[data-segment=passed]')).toBeVisible();
    await expect(em.locator('[data-segment=failed]')).toBeVisible();
    await expect(em.locator('[data-segment=metric_errors]')).toBeVisible();
    await expect(em).toContainText('12 task errors');
    const q = metricCard(page, 'quality');
    await expect(q.locator('button[data-bucket]').first()).toBeVisible();
    await expect(q).toContainText('8 scorer errors');
    await expect(metricCard(page, 'hallucination')).toContainText('not counted in the mean');
    // the count caption is the item count only: "N items", no total (17 Nov RD3, round 2)
    await expect(metricCard(page, 'tokens_used').getByTestId('number-card-caption')).toHaveText(/^[\d,]+ items?$/);
  });

  test('legacy /run/<id> redirects to the project-scoped page', async ({ page }) => {
    await page.goto(`/run/${classic}`);
    await expect(page).toHaveURL(new RegExp(`/projects/[^/]+/runs/${classic}`));
    await expect(page.getByTestId('items-count')).toBeVisible();
  });

  test('legacy /run/<id> lands under the run\u2019s own project, not the last visited one', async ({
    page,
  }) => {
    const other = await seedProject('rd-other');
    await page.goto(`/projects/${other.slug}`);
    await page.goto(`/run/${classic}?item=item-0003`);
    await expect(page).toHaveURL(new RegExp(`/projects/${s.slug}/runs/${classic}\\?item=item-0003`));
  });

  test('a run link carrying the wrong project is corrected to the run\u2019s project', async ({ page }) => {
    const other = await seedProject('rd-wrong');
    await page.goto(`/projects/${other.slug}/runs/${classic}?show=failed`);
    await expect(page).toHaveURL(new RegExp(`/projects/${s.slug}/runs/${classic}\\?show=failed`));
    await expect(page.getByTestId('items-count')).toBeVisible();
  });

  test('document title follows the pass view', async ({ page }) => {
    await openRun(page, s.slug, repeat, 'pass=2');
    await expect(page).toHaveTitle(/Pass 2/);
  });
});

test.describe('not received items (scenario 12)', () => {
  test('are labelled and excluded from Completed', async ({ page }) => {
    await openRun(page, s.slug, classic);
    const strip = page.getByLabel('Run counts');
    await expect(strip).toContainText('Not received');
    const text = (await strip.innerText()).replace(/\s+/g, '');
    const val = (label: string) =>
      Number(new RegExp(`${label}(\\d[\\d,]*)`).exec(text)?.[1]?.replace(/,/g, ''));
    expect(val('Items')).toBe(240);
    expect(val('Notreceived')).toBe(3);
    // Completed leaves out the three items whose outcome never arrived and (r26 COUNT) the 12 task errors, which
    // count under Errors only: Completed + Errors + Not received = Items
    expect(val('Completed')).toBe(240 - 3 - 12);
    expect(val('Errors')).toBe(12);
    // last page shows the three not-received rows
    await page.getByRole('button', { name: 'Last page' }).click();
    await expect(page.getByText('221–240 of 240 items')).toBeVisible();
    await expect
      .poll(async () => {
        await page.evaluate(() => {
          const el = document.getElementById('shell-content');
          if (el) el.scrollTop = el.scrollHeight;
        });
        return itemRow(page, 240).count();
      })
      .toBe(1);
    await expect(itemRow(page, 240)).toContainText('Not received');
    await expect(itemRow(page, 239)).toContainText('Not received');
    await expect(itemRow(page, 238)).toContainText('Not received');
    // opening one explains it: the Output block of the item pane says so
    await itemRow(page, 240).click();
    await expect(paneBlock(itemPane(page, 'item-0240'), 'output')).toContainText('Output not received');
  });
});

test.describe('error states', () => {
  test('unknown run id shows a not-found ErrorState without Retry', async ({ page }) => {
    await page.goto(runUrl(s.slug, 'does-not-exist-123'));
    await expect(page.getByText(/not found/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  });

  test('a 500 offers Retry and Retry recovers', async ({ page }) => {
    let fail = true;
    await page.route(new RegExp(`/api/runs/${classic}\\?`), async (route) => {
      if (fail) await route.fulfill({ status: 500, json: { detail: 'boom' } });
      else await route.continue();
    });
    await page.goto(runUrl(s.slug, classic));
    const retry = page.getByRole('button', { name: 'Retry' });
    await expect(retry).toBeVisible();
    fail = false;
    await retry.click();
    await expect(page.getByTestId('items-count')).toBeVisible();
    await expect(retry).toHaveCount(0);
  });
});

test.describe('virtualization', () => {
  test('page size 500 renders far fewer than 240 rows in the DOM', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('qym:run-page-size', '500'));
    await openRun(page, s.slug, classic);
    await expect(page.getByText('1–240 of 240 items')).toBeVisible();
    const rendered = await page.locator('tr[data-item-id]').count();
    expect(rendered).toBeGreaterThan(5);
    expect(rendered).toBeLessThan(100);
    // scrolling reaches the end of the list
    await page.getByTestId('items-count').scrollIntoViewIfNeeded();
    await page.evaluate(() => {
      const el = document.getElementById('shell-content');
      if (el) el.scrollTop = el.scrollHeight;
    });
    await expect(itemRow(page, 240)).toBeVisible();
    expect(await page.locator('tr[data-item-id]').count()).toBeLessThan(100);
  });

  test('the Pagination size control switches the page size', async ({ page }) => {
    await openRun(page, s.slug, classic);
    await page.getByRole('button', { name: /items per page/ }).click();
    await page.getByRole('option', { name: '50 / page' }).click();
    await expect(page.getByText('1–50 of 240 items')).toBeVisible();
  });
});

test.describe('keyboard reachability', () => {
  test('filter bar controls and item rows are reachable by Tab and rows open with Enter', async ({
    page,
  }) => {
    await openRun(page, s.slug, classic);
    const search = page.getByRole('searchbox', { name: 'Search inputs and outputs' });
    await search.focus();
    const seen = new Set<string>();
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Tab');
      const name = await page.evaluate(() => {
        const a = document.activeElement as HTMLElement | null;
        return (a?.getAttribute('aria-label') || a?.textContent || a?.tagName || '').trim().slice(0, 40);
      });
      seen.add(name);
    }
    const joined = [...seen].join('|');
    expect(joined).toMatch(/Analysis metric|quality/);
    expect(joined).toMatch(/Filters/);
    expect(joined).toMatch(/Display/);
    // a row is one tab stop; Enter on it opens its item in the pane, Escape closes the pane and the row has the focus
    const row = itemRow(page, 2);
    await row.focus();
    await page.keyboard.press('Enter');
    await expect(itemPane(page, 'item-0002')).toBeVisible();
    await expect(row).toHaveAttribute('aria-current', 'true');
    // An Escape in the first moments after the open does not close the pane (seen on the preview app: the page state of
    // ?item= arrives after the URL, and the item opens again). Let the open step settle before the key.
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    await expect(itemPane(page)).toHaveCount(0);
    await expect(row).toBeFocused();
  });
});
