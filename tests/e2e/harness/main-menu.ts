/** The main menu of the Inspector: a sidebar or a rail, and on a phone the bottom bar (34-02-01 §4). */
import type { Locator, Page } from 'playwright';

import type { BrowserProfile } from './browser-profile.js';

export const menuOf = (page: Page): Locator =>
  page.getByRole('navigation', { name: 'Main menu', exact: true });

/** Opens what holds the items of the apps: on a phone the sheet Apps. @returns the item of an app */
export async function openApps(
  page: Page,
  profile: BrowserProfile,
): Promise<(name: string) => Locator> {
  if (profile === 'iphone') {
    await menuOf(page).getByRole('button', { name: 'Apps', exact: true }).click();
  }
  const apps = profile === 'iphone' ? page.getByRole('dialog', { name: 'Apps' }) : menuOf(page);
  return (name) => apps.getByRole('link', { name, exact: true });
}
