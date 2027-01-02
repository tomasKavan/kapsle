/**
 * Views and callbacks that throw, in a browser (34-02-03 §5, §11). The app `Faulty` of
 * `plugins/faulty-views` has one view for each case; `Garden` beside it works.
 */
import type { Locator, Page } from 'playwright';
import { expect } from 'vitest';
import { z } from 'zod';

import type { BrowserProfile } from '../harness/browser-profile.js';
import { makeConfig } from '../harness/define.js';
import { openApps } from '../harness/main-menu.js';
import { platform, uiE2e } from '../harness/platform-ui.js';
import { sentMethods } from '../harness/sent-methods.js';

const config = makeConfig({
  id: 'ui-view-errors',
  title: 'views that throw',
  description: 'An error of a view is shown in its place, and one of a callback is only logged',
});

const VIEWS = '/ui/apps/faulty.views';
/** Only the view `render` subscribes it. */
const RELAY = 'ext1:1.unipi.ro.02';

/** Keeps what the page logs as an error. It is text: this project has no types of the DOM. */
const KEEP_LOG = `
  globalThis.logged = [];
  const write = console.error.bind(console);
  console.error = (...parts) => {
    logged.push(parts.map((it) => (it instanceof Error ? it.message : String(it))).join(' '));
    write(...parts);
  };
`;

async function newPage(profile: BrowserProfile): Promise<Page> {
  const node = await platform.startNode(config, { plugins: ['faulty-views'] });
  const page = await platform.openPage(node, profile);
  await page.addInitScript({ content: KEEP_LOG });
  return page;
}

async function openView(profile: BrowserProfile, view: string): Promise<Page> {
  const page = await newPage(profile);
  await page.goto(`${VIEWS}/${view}`);
  return page;
}

/** In the content of the app, not in the frame around it. */
const text = (page: Page, shown: string): Locator =>
  page.getByRole('main').getByText(shown, { exact: true });
const click = (page: Page, name: string): Promise<void> =>
  page.getByRole('button', { name, exact: true }).click();
/** What is shown in the place of a view that threw. */
const failed = (page: Page, error: string): Locator =>
  text(page, `This page of @faulty/kapsle-views failed: ${error}`);
const anyFailed = (page: Page): Locator => page.getByText(/failed/);

async function expectLogged(page: Page, error: string): Promise<void> {
  const logged = async (): Promise<readonly string[]> =>
    z.array(z.string()).parse(await page.evaluate('logged'));
  await expect.poll(logged).toContainEqual(expect.stringContaining(error));
}

const title = (page: Page): Locator =>
  page.getByRole('heading', { name: 'Shelf three', exact: true });
/** The title, the crumb or the arrow it gives a phone, the action or "⋯", and the banner. */
const partsOf = (page: Page, profile: BrowserProfile): readonly Locator[] => [
  title(page),
  profile === 'desktop'
    ? page.getByRole('link', { name: 'Shelves', exact: true })
    : page.getByRole('link', { name: 'Back', exact: true }),
  page.getByRole('button', {
    name: profile === 'desktop' ? 'Dust off' : 'Page actions',
    exact: true,
  }),
  page.getByText('The shelf is loose', { exact: true }),
];
const shownParts = (page: Page, profile: BrowserProfile): Promise<readonly boolean[]> =>
  Promise.all(partsOf(page, profile).map((part) => part.isVisible()));

uiE2e(config, (test, profile) => {
  const openGarden = async (page: Page): Promise<void> => {
    await (await openApps(page, profile))('Garden').click();
    await text(page, 'The garden is green').waitFor();
  };

  test.for(['setup', 'inner-setup'])(
    '[34-02-03 §11] `%s`: an error in a setup is shown with the package, its page is empty, the menu works',
    async (view) => {
      const page = await openView(profile, view);

      await failed(page, 'no shelf today').waitFor();

      await expect.poll(() => shownParts(page, profile)).toEqual([false, false, false, false]);
      await expectLogged(page, 'no shelf today');
      await openGarden(page);
    },
  );

  test.for(['render', 'inner-render'])(
    '[34-02-03 §11] `%s`: an error in a later render is shown with the package, and the view ends',
    async (view) => {
      const page = await newPage(profile);
      const methods = sentMethods(page, RELAY);
      await page.goto(`${VIEWS}/${view}`);
      await text(page, 'Relay known').waitFor();
      await expect.poll(() => shownParts(page, profile)).toEqual([true, true, true, true]);
      expect(methods).toEqual(['SUBSCRIBE']);

      await click(page, 'Break');

      await failed(page, 'the shelf fell').waitFor();
      await expect.poll(() => shownParts(page, profile)).toEqual([false, false, false, false]);
      await expect.poll(() => methods).toEqual(['SUBSCRIBE', 'UNSUBSCRIBE']);
      await expectLogged(page, 'the shelf fell');
      await openGarden(page);
    },
  );

  test('[34-02-03 §11] a wrong `page.title` in a setup: the error names the call', async () => {
    const page = await openView(profile, 'wrong-title');

    await page
      .getByRole('main')
      .getByText(/^This page of @faulty\/kapsle-views failed: page\.title: /)
      .waitFor();
  });

  test('[34-02-03 §11] a nested view that throws leaves the view around it', async () => {
    const page = await openView(profile, 'outer/inner');

    await failed(page, 'no shelf today').waitFor();

    expect(await text(page, 'Around the inner view').isVisible()).toBe(true);
    // the title of the inner view went with it
    await page.getByRole('heading', { name: 'The outer view', exact: true }).waitFor();
  });

  test('[34-02-03 §11] the way back from another app mounts the view again', async () => {
    const page = await openView(profile, 'once');
    await failed(page, 'not at the first try').waitFor();

    await openGarden(page);
    await page.goBack();

    await text(page, 'Opened at the second try').waitFor();
    expect(await anyFailed(page).count()).toBe(0);
  });

  test('[34-02-03 §11] another query of the same path mounts the view again', async () => {
    const page = await openView(profile, 'query?shelf=3');
    await text(page, 'Shelf number 3').waitFor();
    await click(page, 'No shelf');
    await failed(page, 'which shelf?').waitFor();

    await page.goBack();

    await text(page, 'Shelf number 3').waitFor();
    expect(await anyFailed(page).count()).toBe(0);
  });

  test('[34-02-03 §5] an event handler or a watcher that throws is logged; the view stays and works', async () => {
    const page = await openView(profile, 'handler');

    await click(page, 'Open drawer');
    await expectLogged(page, 'no such drawer');
    await click(page, 'Count');
    await text(page, 'Counted 1').waitFor();

    await click(page, 'Watch');
    await expectLogged(page, 'nothing to watch');
    await click(page, 'Count');
    await text(page, 'Counted 2').waitFor();
    expect(await anyFailed(page).count()).toBe(0);
  });

  test('[34-02-03 §5] `onMounted` that throws is logged, and the view stays', async () => {
    const page = await openView(profile, 'mounted');

    await expectLogged(page, 'no place to mount');

    await text(page, 'Mounted all the same').waitFor();
    expect(await anyFailed(page).count()).toBe(0);
  });

  test('[34-02-03 §5] `onUnmounted` that throws is logged, and the next view opens', async () => {
    const page = await openView(profile, 'unmounted');

    await click(page, 'Leave');

    await text(page, 'All is fine').waitFor();
    await expectLogged(page, 'no way out');
    expect(await anyFailed(page).count()).toBe(0);
  });

  test('[34-02-03 §5] `run` of a page action that throws is logged; the view and its header stay', async () => {
    const page = await openView(profile, 'action');
    await text(page, 'A dusty shelf').waitFor();

    if (profile === 'iphone') await click(page, 'Page actions');
    await click(page, 'Dust off');

    await expectLogged(page, 'no duster');
    await text(page, 'A dusty shelf').waitFor();
    await title(page).waitFor();
    expect(await anyFailed(page).count()).toBe(0);
  });
});
