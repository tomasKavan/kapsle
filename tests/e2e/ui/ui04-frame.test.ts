/**
 * The frame around the apps in a browser: menu, header, banners and the phone layout (34-02-01). The
 * apps are `plugins/desk`: Desk uses all of its page, Garden sets nothing.
 *
 * What the frame is found by: the navigation "Main menu" (sidebar, rail or bottom bar), the
 * navigation "Breadcrumb", `main` for the content of the app, the button "Page actions" for "⋯",
 * "Back" for the arrow, and the dialogs "Apps" and "More" for the sheets.
 */
import type { Locator, Page } from 'playwright';
import { expect, onTestFinished } from 'vitest';
import { z } from 'zod';

import type { BrowserProfile } from '../harness/browser-profile.js';
import { makeConfig } from '../harness/define.js';
import { DutApi } from '../harness/dut-api.js';
import { platform, uiE2e } from '../harness/platform-ui.js';
import type { UiNode, UiNodeOptions } from '../harness/ui-node.js';

const config = makeConfig({
  id: 'ui-frame',
  title: 'the frame of the Inspector',
  description: 'Menu, header, banners and the phone layout around two fixture apps',
});

const API_DEADLINE_MS = 10_000;
const DESK = '/ui/apps/demo.desk';
const GARDEN = '/ui/apps/demo.garden';
const DRAWER = `${DESK}/drawers/top`;

const NO_AUTH = 'Anyone on your network, and any website they open, can control this node';
const RECONNECTING = 'Connection lost · reconnecting';
const OLD_DESKS = 'The desks are from yesterday';

/** The client waits up to 30 s before it connects again (34 §3); the rest is our own margin. */
const RECONNECTED = { timeout: 45_000 };
/** A stop, a start and {@link RECONNECTED}. */
const RESTART_TIMEOUT = { timeout: 120_000 };

const startNode = (options: UiNodeOptions = {}): Promise<UiNode> =>
  platform.startNode(config, { plugins: ['desk'], ...options });

async function openDesk(profile: BrowserProfile, url = DESK): Promise<Page> {
  const page = await platform.openPage(await startNode(), profile);
  await page.goto(url);
  return page;
}

const menuOf = (page: Page): Locator =>
  page.getByRole('navigation', { name: 'Main menu', exact: true });
const crumbsOf = (page: Page): Locator => page.getByRole('navigation', { name: /^breadcrumb$/i });
const pageMenuOf = (page: Page): Locator =>
  page.getByRole('button', { name: 'Page actions', exact: true });
const backOf = (page: Page): Locator =>
  page
    .getByRole('link', { name: 'Back', exact: true })
    .or(page.getByRole('button', { name: 'Back', exact: true }));
const heading = (page: Page, name: string): Locator =>
  page.getByRole('heading', { name, exact: true });
const text = (page: Page, shown: string | RegExp): Locator => page.getByText(shown).first();

/** Opens what holds the items of the apps: on a phone the sheet Apps. @returns the item of an app */
async function openApps(page: Page, profile: BrowserProfile): Promise<(name: string) => Locator> {
  if (profile === 'iphone') {
    await menuOf(page).getByRole('button', { name: 'Apps', exact: true }).click();
  }
  const apps = profile === 'iphone' ? page.getByRole('dialog', { name: 'Apps' }) : menuOf(page);
  return (name) => apps.getByRole('link', { name, exact: true });
}

const lampOf = (page: Page): Locator =>
  page.getByRole('button', { name: 'Switch the lamp', exact: true });

/** @returns reads whether a control of the content and one of the header are enabled */
function controlsOf(page: Page, profile: BrowserProfile): () => Promise<readonly boolean[]> {
  // on a phone "⋯" is the control the actions are behind
  const action =
    profile === 'desktop'
      ? page.getByRole('button', { name: 'Add desk', exact: true })
      : pageMenuOf(page);
  return () => Promise.all([lampOf(page).isEnabled(), action.isEnabled()]);
}

const pathOf = (page: Page): string => new URL(page.url()).pathname.replace(/\/$/, '');

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

async function boxOf(locator: Locator): Promise<Box> {
  await locator.waitFor();
  const box = await locator.boundingBox();
  if (box === null) throw new Error('it is not drawn');
  const { x, y, width, height } = box;
  return { left: x, top: y, right: x + width, bottom: y + height };
}

uiE2e(config, (test, profile) => {
  test('[34-02-01 §3] bottom bar below 768 px, icon rail below 1024 px, then the sidebar', async () => {
    const page = await openDesk(profile);
    const contentLeft = async (): Promise<number> =>
      Math.round((await boxOf(page.getByRole('main'))).left);

    for (const [width, left] of [
      [767, 0],
      [768, 64],
      [1023, 64],
      [1024, 220],
    ] as const) {
      await page.setViewportSize({ width, height: 844 });
      await expect.poll(contentLeft, { message: `the content at ${String(width)} px` }).toBe(left);

      const menu = await boxOf(menuOf(page));
      if (left === 0) {
        expect(Math.round(menu.bottom)).toBe(844);
        expect(menu.top).toBeGreaterThan(844 / 2);
      } else {
        expect(menu.right).toBeLessThanOrEqual(left);
      }
    }
  });

  // a phone has nothing to hover with
  if (profile === 'desktop') {
    test('[34-02-01 §3] the rail has the labels as tooltips', async () => {
      const page = await openDesk(profile);
      await page.setViewportSize({ width: 800, height: 800 });
      const item = menuOf(page).getByRole('link', { name: 'Garden', exact: true });
      const tooltip = page.getByRole('tooltip').filter({ hasText: 'Garden' }).first();
      await item.waitFor();
      expect(await tooltip.isVisible()).toBe(false);

      await item.hover();

      await tooltip.waitFor();
    });
  }

  test('[34-02-01 §4.1] an item opens its app and is marked as the current one', async () => {
    // a view below the first one of the app
    const page = await openDesk(profile, DRAWER);
    await text(page, 'Two pencils').waitFor();
    const item = await openApps(page, profile);
    const marks = (): Promise<readonly (string | null)[]> =>
      Promise.all(['Desk', 'Garden'].map((name) => item(name).getAttribute('aria-current')));
    await expect.poll(marks).toEqual(['page', null]);

    await item('Garden').click();
    await text(page, 'The garden is green').waitFor();
    expect(pathOf(page)).toBe(GARDEN);

    await expect.poll(() => page.getByRole('dialog').isVisible()).toBe(false);
    await openApps(page, profile);
    await expect.poll(marks).toEqual([null, 'page']);
  });

  // the sheets belong to the bottom bar
  if (profile === 'iphone') {
    test.for(['Apps', 'More'])(
      '[34-02-01 §4.2] %s opens its sheet, and an item in it opens the app',
      async (name) => {
        const page = await openDesk(profile);
        await text(page, /^Added 0/).waitFor();
        expect(await page.getByRole('dialog').isVisible()).toBe(false);

        await menuOf(page).getByRole('button', { name, exact: true }).click();
        const sheet = page.getByRole('dialog', { name, exact: true });
        await sheet.getByRole('link', { name: 'Garden', exact: true }).click();

        await text(page, 'The garden is green').waitFor();
        expect(pathOf(page)).toBe(GARDEN);
        await expect.poll(() => page.getByRole('dialog').isVisible()).toBe(false);
      },
    );
  }

  if (profile === 'desktop') {
    test('[34-02-01 §4.4] on a desktop there are crumbs, the title, and page actions as buttons', async () => {
      const page = await openDesk(profile);
      await heading(page, 'All desks').waitFor();
      await page.getByRole('button', { name: 'Add desk', exact: true }).click();
      await text(page, 'Added 1, exported 0').waitFor();
      await page.getByRole('button', { name: 'Export', exact: true }).click();
      await text(page, 'Added 1, exported 1').waitFor();
      expect(await pageMenuOf(page).isVisible()).toBe(false);

      await page.goto(DRAWER);
      await heading(page, 'Top drawer').waitFor();
      expect(await backOf(page).isVisible()).toBe(false);
      expect(await crumbsOf(page).getByRole('link').allInnerTexts()).toEqual(['Desk', 'Drawers']);
      await crumbsOf(page).getByRole('link', { name: 'Drawers', exact: true }).click();

      await text(page, 'Every drawer').waitFor();
      expect(pathOf(page)).toBe(`${DESK}/drawers`);
      // it sets no title
      await heading(page, 'Desk').waitFor();
    });

    // the node is in the sidebar, which a phone does not have
    test('[34-02-01 §4.4] the sidebar has the host name of a node with a `system` driver', async () => {
      const node = await startNode({ system: 'plc' });
      const api = new DutApi(`ws://127.0.0.1:${String(node.port)}/ws`, API_DEADLINE_MS);
      onTestFinished(() => {
        api.close();
      });
      const { hostname } = z
        .looseObject({ hostname: z.string().min(1) })
        .parse(await api.get('plc:info'));
      const page = await platform.openPage(node, profile);
      await page.goto(DESK);

      const name = await boxOf(text(page, hostname));

      expect(name.right).toBeLessThanOrEqual(220);
    });
  } else {
    test('[34-02-01 §4.4] on a phone there is a back arrow, and the page actions are in "⋯"', async () => {
      const page = await openDesk(profile);
      await heading(page, 'All desks').waitFor();
      const action = page
        .getByRole('menuitem', { name: 'Add desk', exact: true })
        .or(page.getByRole('button', { name: 'Add desk', exact: true }));
      expect(await action.isVisible()).toBe(false);
      await pageMenuOf(page).click();
      await action.click();
      await text(page, 'Added 1, exported 0').waitFor();

      await page.goto(DRAWER);
      await heading(page, 'Top drawer').waitFor();
      expect(await crumbsOf(page).isVisible()).toBe(false);
      await backOf(page).click();

      await text(page, 'Every drawer').waitFor();
      expect(pathOf(page)).toBe(`${DESK}/drawers`);
    });
  }

  test('[34-02-01 §10] a page banner is gone after its view unmounts', async () => {
    const page = await openDesk(profile);
    await text(page, OLD_DESKS).waitFor();

    await page.getByRole('button', { name: 'Open drawer', exact: true }).click();
    await heading(page, 'Top drawer').waitFor();

    await expect.poll(() => text(page, OLD_DESKS).isVisible()).toBe(false);
  });

  test('[34-02-01 §10] a host banner stays across views, and its action leads to Access', async () => {
    const page = await openDesk(profile);
    await text(page, NO_AUTH).waitFor();

    await page.getByRole('button', { name: 'Open drawer', exact: true }).click();
    await heading(page, 'Top drawer').waitFor();
    expect(await text(page, NO_AUTH).isVisible()).toBe(true);

    await (await openApps(page, profile))('Garden').click();
    await text(page, 'The garden is green').waitFor();
    expect(await text(page, NO_AUTH).isVisible()).toBe(true);

    await page
      .getByRole('link', { name: 'Set up access', exact: true })
      .or(page.getByRole('button', { name: 'Set up access', exact: true }))
      .click();
    await expect.poll(() => pathOf(page)).toBe('/ui/apps/access');
    expect(await text(page, NO_AUTH).isVisible()).toBe(true);
  });

  test('[34-02-01 §2] the host banner is above the header, the page banner below it', async () => {
    const page = await openDesk(profile);

    const host = await boxOf(text(page, NO_AUTH));
    const ofPage = await boxOf(text(page, OLD_DESKS));
    const title = await boxOf(heading(page, 'All desks'));
    const content = await boxOf(text(page, /^Added 0/));

    expect(host.bottom).toBeLessThanOrEqual(title.top);
    expect(title.bottom).toBeLessThanOrEqual(ofPage.top);
    expect(ofPage.bottom).toBeLessThanOrEqual(content.top);
  });

  test(
    '[34 §3] with the node stopped the page is disconnected and its controls are disabled; after the restart it goes on',
    RESTART_TIMEOUT,
    async () => {
      const node = await startNode();
      const page = await platform.openPage(node, profile);
      await page.goto(DESK);
      const disconnected = page.getByText(RECONNECTING, { exact: true });
      const enabled = controlsOf(page, profile);
      await text(page, 'The lamp is off').waitFor();
      await expect.poll(enabled).toEqual([true, true]);
      expect(await disconnected.isVisible()).toBe(false);

      await node.stop();

      await disconnected.waitFor();
      expect(await text(page, NO_AUTH).isVisible()).toBe(false);
      await expect.poll(enabled).toEqual([false, false]);

      await node.start();

      await expect.poll(() => disconnected.isVisible(), RECONNECTED).toBe(false);
      await expect.poll(enabled).toEqual([true, true]);
      await text(page, NO_AUTH).waitFor();
      await lampOf(page).click();
      await text(page, 'The lamp is on').waitFor();
      expect(node.sim.relay(1)).toBe(true);
    },
  );

  test(
    '[34-02-01 §7] Retry can be clicked while the page is disabled, and connects to the node that is back',
    RESTART_TIMEOUT,
    async () => {
      const node = await startNode();
      const page = await platform.openPage(node, profile);
      await page.clock.install({ time: '2027-01-01T10:00:00Z' });
      await page.goto(DESK);
      const banner = page.getByText(RECONNECTING, { exact: true });
      const retry = page.getByRole('button', { name: 'Retry', exact: true });
      const enabled = controlsOf(page, profile);
      await text(page, 'The lamp is off').waitFor();
      await expect.poll(enabled).toEqual([true, true]);
      expect(await retry.isVisible()).toBe(false);

      await node.stop();
      await banner.waitFor();
      // from here on no wait of the client ends, so only Retry can connect
      await page.clock.pauseAt('2027-01-01T11:00:00Z');
      await retry.waitFor();
      await expect.poll(enabled).toEqual([false, false]);
      expect(await retry.isEnabled()).toBe(true);

      await node.start();
      expect(await banner.isVisible()).toBe(true);
      await retry.click();

      await expect.poll(() => banner.isVisible()).toBe(false);
      expect(await retry.isVisible()).toBe(false);
      await expect.poll(enabled).toEqual([true, true]);
    },
  );
});
