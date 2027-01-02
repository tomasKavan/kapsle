/** The components of `@kapsle/ui-sdk` in a browser (34-02-02 §9, 34-02-01 §6), shown by `plugins/kit/`. */
import { runInThisContext } from 'node:vm';

import type { Locator, Page } from 'playwright';
import { expect } from 'vitest';
import { z } from 'zod';

import type { BrowserProfile } from '../harness/browser-profile.js';
import { makeConfig } from '../harness/define.js';
import { platform, uiE2e } from '../harness/platform-ui.js';

const config = makeConfig({
  id: 'ui-kit',
  title: 'The kit components',
  description: 'A fixture plugin without styles shows each component of `@kapsle/ui-sdk`',
});

/** The text of the code block in the fixture. */
const MESSAGE = `{
  "id": "7",
  "method": "CALL"
}`;

const THEMES = ['light', 'dark'] as const;
type Theme = (typeof THEMES)[number];

/** The views of the fixture, each with what it shows first. */
const VIEWS = {
  components: {
    path: '',
    first: (page: Page) => page.getByRole('heading', { name: 'Components' }),
  },
  listDetail: { path: 'list-detail', first: (page: Page) => page.getByText('Boiler room') },
  slideover: {
    path: 'slideover',
    first: (page: Page) => page.getByRole('heading', { name: 'Outputs' }),
  },
} as const;
type View = keyof typeof VIEWS;

/** What the page reports from now on: exceptions and errors in the console. */
function errorsOf(page: Page): readonly string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

/** Goes to a view. A view that fails to render ends the case at once, with its error. */
async function goto(page: Page, view: View): Promise<void> {
  const { path, first } = VIEWS[view];
  const failed = new Promise<never>((_resolve, reject) => {
    page.on('console', (message) => {
      if (message.type() === 'error') reject(new Error(`the page reports: ${message.text()}`));
    });
  });
  await page.goto(`/ui/apps/acme.kit/${path}`);
  await Promise.race([first(page).waitFor(), failed]);
}

async function openKit(profile: BrowserProfile, view: View = 'components'): Promise<Page> {
  const node = await platform.startNode(config, { plugins: ['kit'] });
  const page = await platform.openPage(node, profile);
  await page.emulateMedia({ colorScheme: 'light' });
  await goto(page, view);
  return page;
}

/** A part of the view `components`. */
const part = (page: Page, name: string): Locator => page.getByRole('region', { name, exact: true });

/** A row of an `ItemList`; the design does not say whether it is a link or a button. */
const row = (within: Page | Locator, title: string): Locator =>
  within.getByRole('button', { name: title }).or(within.getByRole('link', { name: title }));

// The scripts are text: this project has no types of the DOM.

const pageFunction = z.custom<(target: unknown) => unknown>((it) => typeof it === 'function');
/** Playwright hands the element to a function, but not to a text. */
const inPage = (script: string): ((target: unknown) => unknown) =>
  pageFunction.parse(runInThisContext(script));

/** Whether one of the elements has a place on the page; a text for a screen reader is 1 × 1 px. */
const SEEN = `(all) => all.some((el) => {
  const { width, height } = el.getBoundingClientRect();
  const { visibility, opacity } = getComputedStyle(el);
  return width > 10 && height > 8 && visibility === 'visible' && opacity !== '0';
})`;
/** Whether the middle of one of the elements is on top, so that a user can click it. */
const ON_TOP = `(all) => all.some((el) => {
  const { x, y, width, height } = el.getBoundingClientRect();
  return width > 0 && el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
})`;
/** Whether a line goes through the element: its own, or one of an element around it. */
const STRUCK = `(el) => {
  for (let at = el; at !== null; at = at.parentElement) {
    if (getComputedStyle(at).textDecorationLine.includes('line-through')) return true;
  }
  return false;
}`;
/** The element with the background behind a text. */
const BACKED = `(el) => {
  const isClear = (color) => color === 'transparent' || /^rgba\\(.*, 0\\)$/.test(color);
  let at = el;
  while (at.parentElement && isClear(getComputedStyle(at).backgroundColor)) at = at.parentElement;
  const { backgroundColor, borderTopLeftRadius } = getComputedStyle(at);
  return { background: backgroundColor, radius: borderTopLeftRadius };
}`;
const TEXT_WIDTH = `(el) => {
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect().width;
}`;
/** A colour as the screen shows it on \`bg\`: red, green and blue, 0–255. */
const PAINTED = `(color) => {
  const probe = document.createElement('i');
  document.body.append(probe);
  const context = document.createElement('canvas').getContext('2d');
  for (const layer of ['var(--ui-bg)', color]) {
    probe.style.color = layer;
    context.fillStyle = getComputedStyle(probe).color;
    context.fillRect(0, 0, 1, 1);
  }
  probe.remove();
  return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
}`;

const isSeen = async (texts: Locator): Promise<boolean> =>
  z.boolean().parse(await texts.evaluateAll(inPage(SEEN)));
const isOnTop = async (elements: Locator): Promise<boolean> =>
  z.boolean().parse(await elements.evaluateAll(inPage(ON_TOP)));
const isStruck = async (text: Locator): Promise<boolean> =>
  z.boolean().parse(await text.evaluate(inPage(STRUCK)));
const styleOf = async (element: Locator, property: string): Promise<string> =>
  z.string().parse(await element.evaluate(inPage(`(el) => getComputedStyle(el).${property}`)));
const painted = async (page: Page, color: string): Promise<readonly number[]> =>
  z.array(z.number()).parse(await page.evaluate(inPage(PAINTED), color));

/** The same colour but for the rounding of a browser. */
const isNear = (a: readonly number[], b: readonly number[]): boolean =>
  a.every((channel, i) => Math.abs(channel - (b[i] ?? Number.NaN)) <= 2);

/** Whether the text of an element has this colour now. */
const hasColor = async (page: Page, element: Locator, color: string): Promise<boolean> =>
  isNear(await painted(page, await styleOf(element, 'color')), await painted(page, color));

/** The text of a soft badge: the tone, 20 % toward `text` (34-02-02 §3.2). */
const softText = (tone: string): string =>
  `color-mix(in oklab, var(--ui-${tone}) 80%, var(--ui-text))`;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function boxOf(element: Locator): Promise<Box> {
  const box = await element.boundingBox();
  if (box === null) throw new Error(`not visible: ${String(element)}`);
  const { x, y, width, height } = box;
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}

/** A level of the slideover. The browser hides the lower one from a screen reader. */
const level = (page: Page, title: string): Locator =>
  page.getByRole('dialog', { name: title, includeHidden: true });
const DEVICE = 'Output 1';
const SETTINGS = 'Unit settings';

async function openDevice(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Open the output' }).click();
  await page.getByText('Mode: voltage').waitFor();
}

async function openSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Open the settings' }).click();
  await page.getByText('Pulse: 50 ms').waitFor();
}

/** The titles of the open levels. */
async function openLevels(page: Page): Promise<readonly string[]> {
  const titles: string[] = [];
  for (const title of [DEVICE, SETTINGS]) {
    if ((await level(page, title).count()) > 0) titles.push(title);
  }
  return titles;
}

/** @returns reads which of the controls are enabled */
const enabledOf =
  (...controls: readonly Locator[]): (() => Promise<readonly boolean[]>) =>
  () =>
    Promise.all(controls.map((control) => control.isEnabled()));

/** The client waits up to 30 s before it connects again (34 §3); the rest is our own margin. */
const RECONNECTED = { timeout: 45_000 };
/** A stop, a start and {@link RECONNECTED}. */
const RESTART_TIMEOUT = { timeout: 120_000 };

uiE2e(config, (test, profile) => {
  const isPhone = profile === 'iphone';
  /** The button that closes the first level: an arrow on a phone. */
  const leaveOf = (within: Page | Locator): Locator =>
    within.getByRole('button', { name: isPhone ? /^back/i : /^close/i });

  test('[34-02-02 §3.2] a badge shows its word in the soft colours of its tone', async () => {
    const page = await openKit(profile);

    for (const [word, tone] of [
      ['running', 'success'],
      ['degraded', 'warning'],
      ['down', 'error'],
      ['staged', 'info'],
      ['warming up', 'neutral'],
    ] as const) {
      const text = part(page, 'badges').getByText(word, { exact: true });
      const { background } = z
        .object({ background: z.string() })
        .parse(await text.evaluate(inPage(BACKED)));
      const back = await painted(page, background);
      const tints = await Promise.all(
        [9, 10, 11, 12, 13, 14].map((share) =>
          painted(page, `color-mix(in oklab, var(--ui-${tone}) ${String(share)}%, transparent)`),
        ),
      );

      expect({
        word,
        text: await hasColor(page, text, softText(tone)),
        back: tints.some((tint) => isNear(back, tint)),
      }).toEqual({ word, text: true, back: true });
    }
  });

  test('[34-02-03 §6.3] a component has its styles in a plugin without CSS of its own', async () => {
    const page = await openKit(profile);

    const badge = await part(page, 'badges').getByText('running').evaluate(inPage(BACKED));

    // 34-02-02 §4: the radius of a badge
    expect(badge).toMatchObject({ radius: '5px' });
  });

  test('[34-02-02 §3.2] the state of a live dot is there as text for a screen reader', async () => {
    const page = await openKit(profile);

    for (const [name, state] of [
      ['dot 1', 'live'],
      ['dot 2', 'stale'],
      ['dot 3', 'unreachable'],
      ['dot 4', 'never read'],
    ] as const) {
      expect(await part(page, name).ariaSnapshot()).toContain(state);
    }
  });

  test('[34-02-02 §9.1] the reason of a disabled button is its accessible description', async () => {
    const buttons = part(await openKit(profile), 'buttons');

    await buttons
      .getByRole('button', { name: 'Calibrate', description: 'needs administer' })
      .waitFor();
    await buttons
      .getByRole('button', { name: 'Discard', description: 'Nothing has changed' })
      .waitFor();
  });

  test('[34-02-02 §9.1] the reason is visible: as a gating marker or as a tooltip', async () => {
    const page = await openKit(profile);
    const discard = part(page, 'buttons').getByRole('button', { name: 'Discard' });

    expect(await isSeen(part(page, 'buttons').getByText('needs administer'))).toBe(true);

    // a phone has no pointer to hover with
    if (isPhone) await discard.focus();
    else await discard.hover({ force: true });
    await expect.poll(() => isSeen(page.getByText('Nothing has changed'))).toBe(true);
  });

  test('[34-02-02 §9.1] a click on a disabled button does nothing', async () => {
    const buttons = part(await openKit(profile), 'buttons');

    for (const name of ['Calibrate', 'Discard']) {
      const button = buttons.getByRole('button', { name });
      // `force`: Playwright waits until a button is enabled
      await button.click({ force: true });
      await button.dispatchEvent('click');
    }
    await buttons.getByRole('button', { name: 'Count' }).click();

    await buttons.getByText('Clicks: 1', { exact: true }).waitFor();
  });

  test('[34-02-02 §9.1] a button that waits has a spinner and its verb, and takes no click', async () => {
    const buttons = part(await openKit(profile), 'buttons');
    await buttons.getByRole('button', { name: 'Apply', exact: true }).click();

    const waiting = buttons.getByRole('button', { name: 'Applying…' });
    await waiting.waitFor();
    expect(await buttons.getByRole('button', { name: 'Apply', exact: true }).count()).toBe(0);
    await expect
      .poll(() =>
        waiting.evaluate(
          inPage(`(el) => el.getAnimations({ subtree: true })
          .some((it) => it.effect.getTiming().iterations === Infinity)`),
        ),
      )
      .toBe(true);

    await waiting.click({ force: true });
    await waiting.dispatchEvent('click');
    await buttons.getByRole('button', { name: 'Count' }).click();
    await buttons.getByText('Clicks: 2', { exact: true }).waitFor();
  });

  test('[34-02-02 §9.2] a gating marker shows its words', async () => {
    const gates = part(await openKit(profile), 'gates');

    for (const words of ['needs manage', /needs (a )?PIN/, 'mutates', 'read-only']) {
      expect(await isSeen(gates.getByText(words))).toBe(true);
    }
  });

  test('[34-02-02 §10] a stale value is struck through and muted, a fresh one is not', async () => {
    const page = await openKit(profile);
    const fresh = part(page, 'fresh value').getByText('6.2');
    const stale = part(page, 'stale value').getByText('21.4');

    expect(await isStruck(stale)).toBe(true);
    expect(await hasColor(page, stale, 'var(--ui-text-muted)')).toBe(true);
    expect(await isStruck(fresh)).toBe(false);
    expect(await hasColor(page, fresh, 'var(--ui-text-muted)')).toBe(false);
  });

  test('[34-02-02 §10] an unknown value is "—", never `0`, without a unit and not struck', async () => {
    const page = await openKit(profile);

    for (const name of ['unknown value', 'unknown stale value']) {
      expect((await part(page, name).innerText()).trim()).toBe('—');
      expect(await isStruck(part(page, name).getByText('—'))).toBe(false);
    }
  });

  test('[34-02-02 §9.4] a value is mono and followed by its unit', async () => {
    const value = part(await openKit(profile), 'fresh value');

    expect(await value.innerText()).toMatch(/^\s*6\.2\s*V\s*$/);
    expect(await styleOf(value.getByText('6.2'), 'fontFamily')).toContain('ui-monospace');
  });

  test('[34-02-02 §2] the figures of a value are tabular: each is as wide as the others', async () => {
    const page = await openKit(profile);

    const narrow = await part(page, 'narrow digits').getByText('1111').evaluate(inPage(TEXT_WIDTH));
    const wide = await part(page, 'wide digits').getByText('8888').evaluate(inPage(TEXT_WIDTH));

    expect(narrow).toBeGreaterThan(0);
    expect(narrow).toBeCloseTo(Number(wide), 1);
  });

  test('[34-02-02 §9.4] a value that changes flashes once, and the flash ends', async () => {
    const page = await openKit(profile);
    const value = part(page, 'changing value');
    // counts how often the value leaves the look it has at rest
    await value.evaluate(
      inPage(`(root) => {
      const look = () => [root, ...root.querySelectorAll('*')].flatMap((el) =>
        [null, '::before', '::after'].map((pseudo) => {
          const style = getComputedStyle(el, pseudo);
          return [style.backgroundColor, style.color, style.opacity, style.boxShadow].join();
        }),
      ).join();
      const rest = look();
      const flash = { count: 0, isOn: false };
      globalThis.flash = flash;
      const frame = () => {
        const isOn = look() !== rest;
        if (isOn && !flash.isOn) flash.count += 1;
        flash.isOn = isOn;
        requestAnimationFrame(frame);
      };
      frame();
    }`),
    );

    await page.getByRole('button', { name: 'Change the value' }).click();
    await value.getByText('41').waitFor();

    await expect
      .poll(() =>
        value.evaluate(
          inPage(`(root) => ({
          ...globalThis.flash,
          isRunning: root.getAnimations({ subtree: true }).length > 0,
        })`),
        ),
      )
      .toEqual({ count: 1, isOn: false, isRunning: false });
  });

  test('[34-02-02 §9.4] key-value is a `dl`: each label is the `dt` of its `dd`', async () => {
    const facts = part(await openKit(profile), 'facts');

    const pairs = await facts.evaluate(
      inPage(`(el) => [...el.querySelectorAll('dl dt')].map((dt) => {
      const next = dt.nextElementSibling;
      return [dt.textContent.trim(), next?.tagName, next?.textContent.trim()];
    })`),
    );

    expect(pairs).toEqual([
      ['Type', 'DD', 'dali'],
      ['Address', 'DD', 'ext1:1.ao.1'],
      ['State', 'DD', 'running'],
    ]);
  });

  test('[34-02-02 §2] in a key-value an address is mono, a label is not', async () => {
    const facts = part(await openKit(profile), 'facts');

    expect(await styleOf(facts.getByText('ext1:1.ao.1'), 'fontFamily')).toContain('ui-monospace');
    expect(await styleOf(facts.getByText('Address'), 'fontFamily')).not.toContain('ui-monospace');
  });

  test('[34-02-02 §9.4] an item of a list shows its dot, title, meta and chevron', async () => {
    const list = part(await openKit(profile), 'list');

    for (const [title, meta, state] of [
      ['Boiler room', 'extension · driver-kit', 'live'],
      ['Hall lights', 'dali · plugin', 'unreachable'],
    ] as const) {
      const item = row(list, title);
      expect(await isSeen(item.getByText(meta))).toBe(true);
      expect(await item.ariaSnapshot()).toContain(state);

      const name = await boxOf(item.getByText(title, { exact: true }));
      const chevron = await boxOf(item.locator('svg').last());
      expect(chevron.x).toBeGreaterThan(name.x);
    }
  });

  test('[34-02-02 §9.4] a click opens an item of a list; Enter does too', async () => {
    const page = await openKit(profile);
    const list = part(page, 'list');

    await row(list, 'Boiler room').click();
    await list.getByText('Opened: ext1').waitFor();

    // a phone has no keyboard
    if (isPhone) return;
    await row(list, 'Hall lights').focus();
    await page.keyboard.press('Enter');
    await list.getByText('Opened: dali1').waitFor();
  });

  test('[34-02-02 §9.4] code is shown as it is, in mono, and cannot be edited', async () => {
    const code = part(await openKit(profile), 'code');

    expect(await code.innerText()).toContain(MESSAGE);
    expect(await styleOf(code.getByText('"method"'), 'fontFamily')).toContain('ui-monospace');
    const editable = 'input, textarea:not([readonly]), [contenteditable]';
    expect(await code.locator(editable).count()).toBe(0);
  });

  test('[34-02-02 §5] the copy button has a name and a tooltip', async () => {
    const page = await openKit(profile);
    const copy = part(page, 'code').getByRole('button', { name: /copy/i });

    // a phone has no pointer to hover with
    if (isPhone) await copy.focus();
    else await copy.hover();

    await expect.poll(() => isSeen(page.getByText(/copy/i))).toBe(true);
  });

  test.for([
    ['with the clipboard of the browser', true],
    ['without it, as on a page over http', false],
  ] as const)('[34-02-02 §9.4] the copy button copies the text: %s', async ([, hasClipboard]) => {
    const node = await platform.startNode(config, { plugins: ['kit'] });
    const page = await platform.openPage(node, profile);
    if (hasClipboard) {
      // WebKit asks for no permission after a click, and does not know this one
      if (!isPhone) await page.context().grantPermissions(['clipboard-write']);
    } else {
      await page.addInitScript({
        content: `Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => undefined })`,
      });
    }
    await goto(page, 'components');
    expect(await page.evaluate('navigator.clipboard !== undefined')).toBe(hasClipboard);
    const paper = page.getByLabel('Paste here');
    // the tests of a file share the clipboard
    await paper.fill('something else');
    await paper.press('ControlOrMeta+A');
    await paper.press('ControlOrMeta+C');
    await paper.fill('');

    await part(page, 'code').getByRole('button', { name: /copy/i }).click();

    await expect
      .poll(async () => {
        await paper.fill('');
        await paper.press('ControlOrMeta+V');
        return paper.inputValue();
      })
      .toBe(MESSAGE);
  });

  test('[34-02-02 §4] the padding of a page is 20 on a desktop, 12 on a phone', async () => {
    const page = await openKit(profile);

    const gaps = await page.getByRole('heading', { name: 'Components' }).evaluate(
      inPage(`(el) => {
      const own = el.getBoundingClientRect();
      const around = el.closest('main').getBoundingClientRect();
      return [own.left - around.left, around.right - own.right];
    }`),
    );

    expect(gaps).toEqual(isPhone ? [12, 12] : [20, 20]);
  });

  test('[34-02-01 §6] the detail is a slideover beside the list; on a phone it is a full page', async () => {
    const page = await openKit(profile, 'listDetail');
    const other = page.getByText('Hall lights');
    await row(page, 'Boiler room').click();
    const detail = page.getByText('Facts of ext1');
    await detail.waitFor();

    if (isPhone) {
      await expect.poll(() => isOnTop(other)).toBe(false);
    } else {
      await expect
        .poll(() => boxOf(level(page, 'Boiler room')))
        .toEqual({ x: 820, y: 0, width: 460, height: 800 });
      // the panel does not cover the titles of the list
      const { x } = await boxOf(other);
      const width = Number(await other.evaluate(inPage(TEXT_WIDTH)));
      expect(x + width).toBeLessThanOrEqual(820);
    }

    await leaveOf(page).click();
    await detail.waitFor({ state: 'hidden' });
    await expect.poll(() => isOnTop(other)).toBe(true);
    await row(page, 'Hall lights').click();
    await page.getByText('Facts of dali1').waitFor();
  });

  // §10 leaves "rendering, routing and DOM behaviour" to the browser
  test('[34-02-01 §10] the slideovers are at the right, 460 and 500 wide; on a phone full pages', async () => {
    const page = await openKit(profile, 'slideover');
    const full = { x: 0, y: 0, width: 390, height: 844 };

    await openDevice(page);
    await expect
      .poll(() => boxOf(level(page, DEVICE)))
      .toEqual(isPhone ? full : { x: 820, y: 0, width: 460, height: 800 });

    await openSettings(page);
    await expect
      .poll(() => boxOf(level(page, SETTINGS)))
      .toEqual(isPhone ? full : { x: 780, y: 0, width: 500, height: 800 });
    // level 2 is over level 1, which stays open
    expect(await openLevels(page)).toEqual([DEVICE, SETTINGS]);
    await expect.poll(() => isOnTop(page.getByText('Pulse: 50 ms'))).toBe(true);
    await expect.poll(() => isOnTop(page.getByRole('button', { name: 'Save' }))).toBe(true);
  });

  test('[34-02-01 §6] the back arrow closes the upper level only', async () => {
    const page = await openKit(profile, 'slideover');
    await openDevice(page);
    await openSettings(page);

    await level(page, SETTINGS).getByRole('button', { name: /^back/i }).click();
    await expect.poll(() => openLevels(page)).toEqual([DEVICE]);

    // on a desktop level 1 has only the close button
    if (!isPhone) return;
    await level(page, DEVICE).getByRole('button', { name: /^back/i }).click();
    await expect.poll(() => openLevels(page)).toEqual([]);
  });

  test(
    '[34 §3] with the connection lost the controls in a slideover are disabled, but it can be left',
    RESTART_TIMEOUT,
    async () => {
      const node = await platform.startNode(config, { plugins: ['kit'] });
      const page = await platform.openPage(node, profile);
      await goto(page, 'slideover');
      await openDevice(page);
      await openSettings(page);
      const device = level(page, DEVICE);
      const settings = level(page, SETTINGS);
      // one in the body and one in the footer
      const ofDevice = enabledOf(
        device.getByRole('button', { name: 'Open the settings' }),
        device.getByRole('button', { name: 'Reset' }),
      );
      const ofSettings = enabledOf(
        settings.getByLabel('Unit name'),
        settings.getByRole('button', { name: 'Save' }),
      );
      await expect.poll(ofSettings).toEqual([true, true]);

      await node.stop();

      await expect.poll(ofSettings).toEqual([false, false]);
      await settings.getByRole('button', { name: /^back/i }).click();
      await expect.poll(() => openLevels(page)).toEqual([DEVICE]);
      await expect.poll(ofDevice).toEqual([false, false]);
      expect(await leaveOf(device).isEnabled()).toBe(true);

      await node.start();

      await expect.poll(ofDevice, RECONNECTED).toEqual([true, true]);
      await openSettings(page);
      await expect.poll(ofSettings).toEqual([true, true]);
    },
  );

  test('[34 §3] with the connection lost a control in the detail of a list is disabled, but it can be left', async () => {
    const node = await platform.startNode(config, { plugins: ['kit'] });
    const page = await platform.openPage(node, profile);
    await goto(page, 'listDetail');
    await row(page, 'Boiler room').click();
    const identify = page.getByRole('button', { name: 'Identify' });
    await expect.poll(() => identify.isEnabled()).toBe(true);

    await node.stop();

    await expect.poll(() => identify.isEnabled()).toBe(false);
    await leaveOf(page).click();
    await page.getByText('Facts of ext1').waitFor({ state: 'hidden' });
  });

  // on a phone a level has the back arrow
  if (!isPhone) {
    test('[34-02-02 §5] the close button has a name, and closes all levels', async () => {
      const page = await openKit(profile, 'slideover');
      await openDevice(page);
      await level(page, DEVICE)
        .getByRole('button', { name: /^close/i })
        .click();
      await expect.poll(() => openLevels(page)).toEqual([]);

      await openDevice(page);
      await openSettings(page);
      await level(page, SETTINGS)
        .getByRole('button', { name: /^close/i })
        .click();
      await expect.poll(() => openLevels(page)).toEqual([]);
    });

    // a phone has no Escape key
    test('[34-02-01 §6] Escape closes only the upper level', async () => {
      const page = await openKit(profile, 'slideover');
      await openDevice(page);
      await openSettings(page);

      await page.keyboard.press('Escape');
      await expect.poll(() => openLevels(page)).toEqual([DEVICE]);

      await page.keyboard.press('Escape');
      await expect.poll(() => openLevels(page)).toEqual([]);
    });

    // the window of a phone has one width
    test('[34-02-01 §3] 767 px is a phone, 768 px is not', async () => {
      const page = await openKit(profile, 'slideover');

      for (const [width, expected] of [
        [767, { x: 0, y: 0, width: 767, height: 800 }],
        [768, { x: 308, y: 0, width: 460, height: 800 }],
      ] as const) {
        await page.setViewportSize({ width, height: 800 });
        await goto(page, 'slideover');
        await openDevice(page);
        await expect.poll(() => boxOf(level(page, DEVICE))).toEqual(expected);
      }
    });
  }

  test.for(THEMES)(
    '[34-02-02 §10] [34-02-03 §6.5] every component is shown and the page reports no error: %s',
    async (theme) => {
      const node = await platform.startNode(config, { plugins: ['kit'] });
      const page = await platform.openPage(node, profile);
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript({
        content: `
          globalThis.violations = [];
          addEventListener('securitypolicyviolation', (event) => {
            violations.push([event.violatedDirective, event.blockedURI].join(' '));
          }, true);
        `,
      });
      const errors = errorsOf(page);
      const expectClean = async (): Promise<void> => {
        expect(await page.evaluate("document.documentElement.classList.contains('dark')")).toBe(
          theme === 'dark',
        );
        expect(await page.evaluate('violations')).toEqual([]);
        expect(errors).toEqual([]);
      };

      await goto(page, 'components');
      for (const name of [
        'badges',
        ...['dot 1', 'dot 2', 'dot 3', 'dot 4'],
        'gates',
        'buttons',
        ...['fresh value', 'stale value', 'unknown value'],
        'facts',
        'list',
        'code',
      ]) {
        const { width, height } = await boxOf(part(page, name));
        expect({ name, isShown: width > 0 && height > 0 }).toEqual({ name, isShown: true });
      }
      await expectClean();

      await goto(page, 'listDetail');
      await row(page, 'Boiler room').click();
      await page.getByText('Facts of ext1').waitFor();
      await expectClean();

      await goto(page, 'slideover');
      await openDevice(page);
      await openSettings(page);
      await expectClean();
    },
  );

  test('[34-02-02 §6] the colours of a component change with the theme', async () => {
    const page = await openKit(profile);
    const badge = part(page, 'badges').getByText('running');
    const stale = part(page, 'stale value').getByText('21.4');
    const colorsIn = async (theme: Theme): Promise<readonly string[]> => {
      await page.emulateMedia({ colorScheme: theme });
      await expect.poll(() => hasColor(page, badge, softText('success'))).toBe(true);
      await expect.poll(() => hasColor(page, stale, 'var(--ui-text-muted)')).toBe(true);
      return [await styleOf(badge, 'color'), await styleOf(stale, 'color')];
    };

    const light = await colorsIn('light');
    // the tokens themselves have to change first
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect
      .poll(() => page.evaluate("document.documentElement.classList.contains('dark')"))
      .toBe(true);
    const dark = await colorsIn('dark');

    expect(dark[0]).not.toBe(light[0]);
    expect(dark[1]).not.toBe(light[1]);
  });
});
