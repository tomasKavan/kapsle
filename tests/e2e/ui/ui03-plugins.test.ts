/** The SPA with fixture plugins in a browser (34-02-03 §12, Tier 2). The plugins are in `plugins/`. */
import type { Page } from 'playwright';
import { expect, onTestFinished } from 'vitest';
import { z } from 'zod';

import type { BrowserProfile } from '../harness/browser-profile.js';
import { makeConfig } from '../harness/define.js';
import { DutApi } from '../harness/dut-api.js';
import { platform, uiE2e } from '../harness/platform-ui.js';
import type { UiNode } from '../harness/ui-node.js';

const config = makeConfig({
  id: 'ui-plugins',
  title: 'Inspector plugins in the SPA',
  description: 'Loading, routing and failures of fixture plugins, and the policy of the page',
});

const API_DEADLINE_MS = 10_000;
const ROOF = '/ui/apps/acme.solar-board/roof';
const YARD = '/ui/apps/acme.solar-board/yard';
/** Only the view of the board subscribes it. */
const RELAY = 'ext1:1.unipi.ro.02';

/** A node with two instances of the board: `roof` with 4 kW and `yard` with 8 kW. */
async function startSolar(...others: readonly string[]): Promise<UiNode> {
  const node = await platform.startNode(config, { plugins: ['solar', ...others] });
  const api = new DutApi(`ws://127.0.0.1:${String(node.port)}/ws`, API_DEADLINE_MS);
  onTestFinished(() => {
    api.close();
  });
  await api.set('$ext.inspector.shared.apps', {
    roof: { app: 'acme.solar-board', label: 'Roof', config: { peakKw: 4 } },
    yard: { app: 'acme.solar-board', label: 'Yard', config: { peakKw: 8 } },
  });
  return node;
}

async function openSolar(profile: BrowserProfile): Promise<Page> {
  return platform.openPage(await startSolar(), profile);
}

/** Waits until the view shows it; the header of the frame, outside `main`, may have it as well. */
const heading = (page: Page, name: string): Promise<void> =>
  page.getByRole('main').getByRole('heading', { name, exact: true }).waitFor();
const text = (page: Page, shown: string | RegExp): Promise<void> =>
  page.getByText(shown).first().waitFor();

/** The path of the page with its query. */
const pathOf = (page: Page): string => {
  const { pathname, search } = new URL(page.url());
  return pathname + search;
};

const sent = z.looseObject({ method: z.string().optional(), address: z.string().optional() });

/** What the page sends about {@link RELAY}: `SUBSCRIBE`, `UNSUBSCRIBE`. Call it before `goto`. */
function relayRequests(page: Page): readonly string[] {
  const methods: string[] = [];
  page.on('websocket', (socket) => {
    socket.on('framesent', ({ payload }) => {
      const { method, address } = sent.parse(JSON.parse(String(payload)));
      if (address === RELAY && method !== undefined) methods.push(method);
    });
  });
  return methods;
}

/** As the browser computes it for an element with this background. */
const backgroundOf = (value: string): string => `(() => {
  const probe = document.createElement('i');
  probe.style.background = '${value}';
  document.body.append(probe);
  const color = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return color;
})()`;

/** A computed style of the `tag` with this text. It is text: this project has no types of the DOM. */
const styleOf = (tag: string, shown: string, property: string): string => `getComputedStyle(
  [...document.querySelectorAll('${tag}')].find((it) => it.textContent.trim() === '${shown}'),
).${property}`;

uiE2e(config, (test, profile) => {
  test('[34-02-03 §12] a deep link into an app not yet imported lands on its route, with its query', async () => {
    const page = await openSolar(profile);

    await page.goto('/ui/apps/acme.status/details?tab=2');
    await heading(page, 'Status details');
    await text(page, 'Tab 2');
    expect(pathOf(page)).toBe('/ui/apps/acme.status/details?tab=2');

    await page.goto(`${ROOF}/history?range=30d`);
    await heading(page, 'History of roof');
    await text(page, 'Range 30d');
    expect(pathOf(page)).toBe(`${ROOF}/history?range=30d`);
  });

  test('[34-02-03 §9] `nav.to` changes the view and the URL; back returns', async () => {
    const page = await openSolar(profile);
    await page.goto(ROOF);

    await page.getByRole('button', { name: 'History' }).click();
    await heading(page, 'History of roof');
    await text(page, 'Range 7d');
    expect(pathOf(page)).toBe(`${ROOF}/history?range=7d`);

    await page.goBack();
    await heading(page, 'Board of roof');
    expect(pathOf(page).replace(/\/$/, '')).toBe(ROOF);
  });

  test('[34-02-03 §5] `useInspector()` gives each of two instances its own host', async () => {
    const page = await openSolar(profile);

    for (const [url, id, peak] of [
      [ROOF, 'roof', 4],
      [YARD, 'yard', 8],
    ] as const) {
      await page.goto(url);
      await heading(page, `Board of ${id}`);
      await text(page, `Peak ${String(peak)} kW`);
      await page.getByRole('button', { name: 'History' }).click();
      await heading(page, `History of ${id}`);
      expect(pathOf(page)).toBe(`${url}/history?range=7d`);
    }
  });

  test('[34 §3] a view that unmounts sends UNSUBSCRIBE', async () => {
    const page = await openSolar(profile);
    const requests = relayRequests(page);
    await page.goto(ROOF);
    await text(page, 'Relay known');
    expect(requests).toEqual(['SUBSCRIBE']);

    await page.getByRole('button', { name: 'History' }).click();
    await heading(page, 'History of roof');

    await expect.poll(() => requests).toEqual(['SUBSCRIBE', 'UNSUBSCRIBE']);
  });

  test('[34-02-03 §12] an app with a wrong export, or that fails to import, shows that and its package', async () => {
    const page = await platform.openPage(await startSolar('broken-apps'), profile);

    await page.goto('/ui/apps/broken.wrong-export');
    await text(page, /@broken\/kapsle-apps/);

    await page.goto('/ui/apps/broken.no-import');
    await text(page, /@broken\/kapsle-apps/);
    await text(page, /no board today/);

    await page.goto(ROOF);
    await heading(page, 'Board of roof');
  });

  test('[34-02-03 §11] an app whose `background` throws still opens', async () => {
    const page = await platform.openPage(await startSolar('broken-apps'), profile);

    await page.goto('/ui/apps/broken.noisy');

    await heading(page, 'Noisy');
  });

  test('[34-02-03 §11] with a broken extension the page still connects', async () => {
    const page = await platform.openPage(await startSolar('broken-extension'), profile);

    await page.goto(ROOF);

    await heading(page, 'Board of roof');
    // a value of the driver: the session is open
    await text(page, 'Relay known');
  });

  test('[34 §3] a page with an old plugins.json loads itself again, once', async () => {
    const page = await openSolar(profile);
    let lists = 0;
    await page.route('**/ui/plugins.json', async (route) => {
      lists += 1;
      if (lists > 1) {
        await route.continue();
        return;
      }
      const response = await route.fetch();
      const list = z.looseObject({ build: z.string() }).parse(await response.json());
      await route.fulfill({ response, json: { ...list, build: 'an-older-one' } });
    });

    await page.goto(ROOF);
    await expect.poll(() => lists).toBe(2);

    // by then the second page was told the `build` too: it comes before the server hello
    await text(page, 'Relay known');
    expect(lists).toBe(2);
  });

  test('[34-02-03 §12] a plugin imports the Vue of the host, by the import map', async () => {
    const page = await openSolar(profile);
    const files = new Set<string>();
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (/\/vue-(?!router)[^/]*\.js$/.test(pathname)) files.add(pathname);
    });
    await page.goto(ROOF);

    // a second Vue would not draw again what the first one drew
    await page.getByRole('button', { name: 'Clicked 0' }).click();
    await page.getByRole('button', { name: 'Clicked 1' }).waitFor();

    expect([...files]).toEqual([expect.stringMatching(/^\/ui\/assets\/vue-/)]);
  });

  test('[34-02-03 §12] the colours of Nuxt UI and the styles of the plugin are applied', async () => {
    const page = await openSolar(profile);
    await page.goto(ROOF);
    const button = page.getByRole('button', { name: 'Clicked 0' });
    await button.waitFor();

    const primary = await page.evaluate(backgroundOf('var(--ui-primary)'));
    expect(primary).not.toBe(await page.evaluate(backgroundOf('transparent')));
    await expect
      .poll(() => page.evaluate(styleOf('button', 'Clicked 0', 'backgroundColor')))
      .toBe(primary);
    expect(await page.evaluate(styleOf('h1', 'Board of roof', 'letterSpacing'))).toBe('3px');
  });

  test('[34-02-03 §12] the page reports no violation, and another inline script does not run', async () => {
    const page = await openSolar(profile);
    await page.addInitScript({
      content: `
        globalThis.violations = [];
        addEventListener('securitypolicyviolation', (event) => {
          const { violatedDirective, blockedURI, sourceFile, lineNumber, columnNumber } = event;
          const source = [sourceFile, lineNumber, columnNumber].join(':');
          violations.push([violatedDirective, blockedURI, source].join(' '));
        }, true);
      `,
    });
    await page.goto(ROOF);
    await page.getByRole('button', { name: 'Clicked 0' }).click();
    await page.getByRole('button', { name: 'History' }).click();
    await heading(page, 'History of roof');
    expect(await page.evaluate('violations')).toEqual([]);

    await page.evaluate(`(() => {
      const script = document.createElement('script');
      script.textContent = 'globalThis.ran = true';
      document.head.append(script);
    })()`);

    await expect.poll(() => page.evaluate('violations.length')).toBe(1);
    expect(await page.evaluate('globalThis.ran === true')).toBe(false);
  });
});
