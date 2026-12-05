/// <reference lib="dom" />
/**
 * Round 27 (D5b): the run header's Compare menu. Three entries: with the reference run (one click), between the
 * passes of this run (the pass picker) and with other runs (the run picker). An entry that cannot apply stays,
 * disabled, its second line saying why. The menu and the pickers keep the keyboard and return focus.
 */
import { test, expect, type Page } from '@playwright/test';
import { openRun, seedClassic, seedProject, seedRepeat, type Seeded } from './support';

let s: Seeded;
let first: string;
let second: string;
let repeat: string;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  s = await seedProject('rd-r27-compare');
  first = await seedClassic(s, { runName: 'cmp-first' });
  second = await seedClassic(s, { runName: 'cmp-second' });
  repeat = await seedRepeat(s);
});

const hero = (page: Page) => page.getByTestId('run-hero');

async function openMenu(page: Page) {
  await hero(page).getByTestId('run-compare').click();
  const menu = page.getByRole('menu', { name: 'Compare' });
  await expect(menu).toBeVisible();
  return menu;
}

test('the Compare button sits between Bookmark and Actions and opens three entries', async ({ page }) => {
  await openRun(page, s.slug, second);
  const buttons = hero(page).getByRole('button');
  const names = await buttons.evaluateAll((els) => els.map((e) => e.textContent?.trim() ?? ''));
  const at = (re: RegExp) => names.findIndex((n) => re.test(n));
  expect(at(/^Compare/)).toBeGreaterThan(at(/Bookmark/));
  expect(at(/^Compare/)).toBeLessThan(at(/^Actions/));
  const menu = await openMenu(page);
  await expect(menu.getByRole('menuitem')).toHaveCount(3);
  await expect(menu.getByRole('menuitem', { name: /With the reference run/ })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /Passes of this run/ })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /Other runs/ })).toBeVisible();
});

test('an entry that cannot apply is disabled and its second line says why', async ({ page }) => {
  // the classic runs start at the same time: no approved, official or earlier run, and one pass
  await openRun(page, s.slug, second);
  const menu = await openMenu(page);
  const ref = menu.getByRole('menuitem', { name: /With the reference run/ });
  await expect(ref).toHaveAttribute('aria-disabled', 'true');
  await expect(ref).toContainText('No approved, official or earlier finished run of this task and dataset');
  const passes = menu.getByRole('menuitem', { name: /Passes of this run/ });
  await expect(passes).toHaveAttribute('aria-disabled', 'true');
  await expect(passes).toContainText('This run has one pass');
  // Escape closes the menu and the focus goes back to the button
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(hero(page).getByTestId('run-compare')).toBeFocused();
});

test('Other runs: the run picker opens the compare with this run as the baseline', async ({ page }) => {
  await openRun(page, s.slug, second);
  const menu = await openMenu(page);
  await menu.getByRole('menuitem', { name: /Other runs/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Compare with other runs' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('run-picker-compare')).toBeDisabled();
  await page.keyboard.press('/');
  await expect(dialog.getByRole('searchbox', { name: 'Search runs' })).toBeFocused();
  await dialog.getByRole('checkbox', { name: 'cmp-first' }).check();
  await dialog.getByTestId('run-picker-compare').click();
  await expect(page).toHaveURL(/\/compare\?/);
  const qs = new URL(page.url()).searchParams;
  expect(qs.getAll('runs')).toEqual([second, first]);
  expect(qs.get('baseline')).toBe(second);
});

test('Passes of this run: the pass picker needs 2 passes and opens a pass compare', async ({ page }) => {
  await openRun(page, s.slug, repeat);
  const menu = await openMenu(page);
  await menu.getByRole('menuitem', { name: /Passes of this run/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Compare passes of this run' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('checkbox', { name: 'Pass 1' }).check();
  await expect(dialog.getByTestId('pass-picker-compare')).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'Pass 3' }).check();
  await dialog.getByTestId('pass-picker-compare').click();
  await expect(page).toHaveURL(/\/compare\?/);
  const qs = new URL(page.url()).searchParams;
  expect(qs.getAll('runs')).toEqual([`${repeat}::pass1`, `${repeat}::pass3`]);
  expect(qs.get('baseline')).toBe(`${repeat}::pass1`);
});

test('Cancel closes a picker and the focus goes back to the Compare button', async ({ page }) => {
  await openRun(page, s.slug, repeat);
  const menu = await openMenu(page);
  await menu.getByRole('menuitem', { name: /Passes of this run/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Compare passes of this run' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(hero(page).getByTestId('run-compare')).toBeFocused();
});
