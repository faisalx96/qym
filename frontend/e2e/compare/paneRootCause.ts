import type { Locator } from '@playwright/test';

/**
 * r18: Root cause in the compare item pane is the run page's section, closed at first. Open it (the choice is kept for
 * the session, so it may be open already).
 */
export async function openRootCause(pane: Locator): Promise<void> {
  const toggle = pane.locator('[data-part="root-cause"]').getByRole('button', { name: 'Root cause' });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
}
