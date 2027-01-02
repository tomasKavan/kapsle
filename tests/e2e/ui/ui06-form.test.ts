/** `SchemaForm` and `ValueControl` of `@kapsle/ui-sdk` (34-02-02 §9.3, 06 §4), shown by `plugins/form/`. */
import type { Locator, Page } from 'playwright';
import { expect } from 'vitest';
import { z } from 'zod';

import type { BrowserProfile } from '../harness/browser-profile.js';
import { makeConfig } from '../harness/define.js';
import { boxOf, errorsOf, gotoView, hasColor, inPage } from '../harness/in-page.js';
import { platform, uiE2e } from '../harness/platform-ui.js';

const config = makeConfig({
  id: 'ui-form',
  title: 'Forms from a schema',
  description: 'A fixture plugin fills forms and gets the values; its driver lists the rooms',
});

/** The views of the fixture with their headings. */
const VIEWS = {
  '': 'Device',
  array: 'An array',
  record: 'A record',
  controls: 'Controls',
} as const;
type View = keyof typeof VIEWS;

const goto = (page: Page, view: View): Promise<void> =>
  gotoView(
    page,
    `/ui/apps/acme.form/${view}`,
    page.getByRole('heading', { name: VIEWS[view], exact: true }),
  );

async function openBlank(profile: BrowserProfile): Promise<Page> {
  const node = await platform.startNode(config, {
    plugins: ['form'],
    drivers: { rooms: { type: 'acme.rooms' } },
  });
  return platform.openPage(node, profile);
}

async function openForm(profile: BrowserProfile, view: View = ''): Promise<Page> {
  const page = await openBlank(profile);
  await goto(page, view);
  return page;
}

/** The input with this label, whatever its kind. */
const input = (page: Page, label: string): Locator => page.getByLabel(label, { exact: true });
/** A select; one with a search may be a button that opens a list. */
const select = (page: Page, label: string): Locator =>
  page
    .getByRole('combobox', { name: label, exact: true })
    .or(page.getByRole('button', { name: label, exact: true }));
const save = (page: Page): Locator => page.getByRole('button', { name: 'Save', exact: true });
const press = (page: Page, name: string): Promise<void> =>
  page.getByRole('button', { name, exact: true }).click();

async function choose(page: Page, label: string, option: string | RegExp): Promise<void> {
  await select(page, label).click();
  await page.getByRole('option', { name: option }).click();
}

/** The buttons of this act on rows, the first row first; not those of the frame. */
const rowButtons = (page: Page, act: 'add' | 'remove' | 'move up' | 'move down'): Locator =>
  page.getByRole('main').getByRole('button', { name: new RegExp(`^${act}\\b`, 'i') });

/** What the plugin got so far. */
const sentBy = async (page: Page): Promise<unknown> =>
  JSON.parse(await page.getByRole('region', { name: 'sent' }).innerText());

/** Fills in what the form of the view `Device` requires. */
async function fillDevice(page: Page): Promise<void> {
  await input(page, 'Name').fill('Pump');
  await input(page, 'Level').fill('21.5');
  await page.getByRole('checkbox', { name: 'Active', exact: true }).click();
  await choose(page, 'Speed', 'Fast');
  await input(page, 'Host').fill('10.0.0.7');
  await input(page, 'Port').fill('502');
  await choose(page, 'mode', 'voltage');
  await input(page, 'Volts').fill('5');
}
const PUMP = {
  name: 'Pump',
  level: 21.5,
  active: true,
  speed: 2,
  transport: { host: '10.0.0.7', port: 502 },
  output: { mode: 'voltage', volts: 5 },
  password: { $secret: 'k7f3q2mxa9' },
};

/** An input whose accessible description has this text. */
const described = (page: Page, label: string, description: string | RegExp): Locator =>
  page.getByRole('textbox', { name: label, exact: true, description });

/** All the text of the page and of its inputs, and all of its attributes. */
const ALL_TEXT = `() => [
  document.documentElement.outerHTML,
  ...[...document.querySelectorAll('input, textarea')].map((el) => el.value),
].join(' ')`;

uiE2e(config, (test, profile) => {
  test('[34-03-01 §6] a form with a struct and a union is filled in, and the plugin gets the value', async () => {
    const page = await openForm(profile);

    await fillDevice(page);
    expect(await sentBy(page)).toEqual([]);
    await save(page).click();

    await expect.poll(() => sentBy(page)).toEqual([PUMP]);
  });

  test('[06 §4] only the fields of the picked variant are on the page, and in the value', async () => {
    const page = await openForm(profile);
    await fillDevice(page);
    expect(await input(page, 'Amps').count()).toBe(0);

    await choose(page, 'mode', 'current');
    await input(page, 'Amps').fill('0.02');
    expect(await input(page, 'Volts').count()).toBe(0);
    await save(page).click();

    await expect
      .poll(() => sentBy(page))
      .toEqual([{ ...PUMP, output: { mode: 'current', amps: 0.02 } }]);
  });

  test('[34-02-02 §9.3] the label is the name of the input; its hint and unit are on the page', async () => {
    const page = await openForm(profile);

    await page.getByRole('textbox', { name: 'Name', exact: true }).waitFor();
    for (const text of ['Name', 'Shown in the list', '%', 'Transport', 'Output']) {
      await page.getByText(text, { exact: true }).first().waitFor();
    }
  });

  test('[06 §4] label, hint and the labels of a select are in the language of the session', async () => {
    const page = await openBlank(profile);
    await page.addInitScript({
      content: `Object.defineProperty(Navigator.prototype, 'languages', { get: () => ['cs'] })`,
    });
    await goto(page, '');

    await input(page, 'Název').waitFor();
    await page.getByText('Je vidět v seznamu', { exact: true }).waitFor();
    await choose(page, 'Speed', 'Rychle');
    await expect.poll(() => select(page, 'Speed').innerText()).toContain('Rychle');
    await choose(page, 'Room', /Hala/);
  });

  test('[34-02-02 §9.3] errors wait for the first try to submit, and then are under their fields', async () => {
    const page = await openForm(profile);
    const required = page.getByText('Required', { exact: true });
    await input(page, 'Host').fill('h');
    await input(page, 'Host').blur();
    await input(page, 'Level').fill('500');
    await input(page, 'Level').blur();
    expect(await required.count()).toBe(0);
    expect(await page.getByText('At most 100', { exact: true }).count()).toBe(0);

    await save(page).click();

    await described(page, 'Name', /Required/).waitFor();
    const error = page.getByText('At most 100', { exact: true });
    await error.waitFor();
    const level = await boxOf(input(page, 'Level'));
    expect((await boxOf(error)).y).toBeGreaterThanOrEqual(level.y + level.height);
    expect(await described(page, 'Host', /Required/).count()).toBe(0);
    expect(await sentBy(page)).toEqual([]);

    // from now on at once
    await input(page, 'Name').fill('Pump');
    await described(page, 'Name', /Required/).waitFor({ state: 'hidden' });
    await input(page, 'Level').fill('50');
    await error.waitFor({ state: 'hidden' });
    await input(page, 'Level').fill('500');
    await error.waitFor();
  });

  test('[34-02-02 §9.3] an issue of the server is under its field until the field is edited', async () => {
    const page = await openForm(profile);

    await press(page, 'Refuse the name');
    await described(page, 'Name', /The name is taken/).waitFor();
    expect(await page.getByText('Required', { exact: true }).count()).toBe(0);

    await input(page, 'Name').fill('Pump');
    await page.getByText('The name is taken').waitFor({ state: 'hidden' });
  });

  test('[09 §3.13] a ref is picked by its label and path, and gives its id', async () => {
    const page = await openForm(profile);
    await fillDevice(page);

    await select(page, 'Room').click();
    const attic = page.getByRole('option', { name: /Attic/ });
    await attic.waitFor();
    expect(await page.getByRole('option', { name: /Hall/ }).innerText()).toContain('Ground');
    expect(await attic.innerText()).toContain('Top');
    await attic.click();
    await expect.poll(() => select(page, 'Room').innerText()).toContain('Attic');
    await save(page).click();

    await expect.poll(() => sentBy(page)).toEqual([{ ...PUMP, room: 'attic' }]);
  });

  test('[06 §4] a sensitive value is nowhere on the page, and what is typed is hidden', async () => {
    const page = await openForm(profile);
    const password = input(page, 'Password');
    await password.waitFor();

    expect(await page.evaluate(inPage(ALL_TEXT))).not.toContain('k7f3q2mxa9');
    expect(await password.inputValue()).toBe('');
    expect(await password.getAttribute('type')).toBe('password');

    await fillDevice(page);
    await password.fill('n3w');
    await save(page).click();
    await expect.poll(() => sentBy(page)).toEqual([{ ...PUMP, password: 'n3w' }]);
  });

  test('[06 §4] rows of an array: add, fill in, reorder, remove', async () => {
    const page = await openForm(profile, 'array');
    const names = page.getByRole('textbox');
    const shown = async (): Promise<readonly string[]> =>
      Promise.all((await names.all()).map((name) => name.inputValue()));

    for (const [i, name] of ['a', 'b', 'c'].entries()) {
      await rowButtons(page, 'add').click();
      await expect.poll(() => names.count()).toBe(i + 1);
      await names.nth(i).fill(name);
    }
    // 34-02-02 §9.3: never an input without a label, also when the schema gives none
    expect(await page.getByRole('main').ariaSnapshot()).not.toMatch(/- textbox(?! ")/);

    await rowButtons(page, 'move up').last().click();
    await expect.poll(shown).toEqual(['a', 'c', 'b']);
    await rowButtons(page, 'move down').first().click();
    await expect.poll(shown).toEqual(['c', 'a', 'b']);
    await rowButtons(page, 'remove').nth(1).click();
    await expect.poll(shown).toEqual(['c', 'b']);

    await save(page).click();
    await expect.poll(() => sentBy(page)).toEqual([{ names: ['c', 'b'] }]);
  });

  test('[06 §4] rows of a record: rename, add, remove; a key that is there twice is an error', async () => {
    const page = await openForm(profile, 'record');
    const keys = page.getByRole('textbox', { name: /^key\b/i });
    const shownKeys = async (): Promise<readonly string[]> =>
      Promise.all((await keys.all()).map((key) => key.inputValue()));
    expect(await shownKeys()).toEqual(['fast', 'medium']);

    await rowButtons(page, 'add').click();
    await expect.poll(() => keys.count()).toBe(3);
    // key by key: on its way the input stays the same one, and keeps the focus
    await keys.nth(2).pressSequentially('fast');
    await input(page, 'Interval').nth(2).fill('900');
    await save(page).click();
    await expect.poll(() => keys.nth(2).getAttribute('aria-invalid')).toBe('true');
    expect(await sentBy(page)).toEqual([]);

    await keys.nth(2).fill('slow');
    await rowButtons(page, 'remove').first().click();
    await expect.poll(shownKeys).toEqual(['medium', 'slow']);
    await save(page).click();
    await expect.poll(() => sentBy(page)).toEqual([{ rates: { medium: 500, slow: 900 } }]);
  });

  test('[34 §6] Enter submits; leaving a field or the page sends nothing', async () => {
    const page = await openForm(profile);
    await fillDevice(page);
    await input(page, 'Port').focus();
    await input(page, 'Port').blur();
    await press(page, 'Leave the page');
    await page.getByRole('heading', { name: VIEWS.array, exact: true }).waitFor();
    expect(await sentBy(page)).toEqual([]);

    await goto(page, '');
    await fillDevice(page);
    await input(page, 'Port').press('Enter');

    await expect.poll(() => sentBy(page)).toEqual([PUMP]);
  });

  test.for([
    ['is disabled', 'Disable the form', 'Save'],
    ['waits for its answer', 'Wait for the answer', 'Saving…'],
  ] as const)(
    '[34-02-02 §9.1] a form that %s takes no submit, also not with Enter',
    async ([, state, label]) => {
      const page = await openForm(profile);
      await fillDevice(page);

      await press(page, state);
      const button = page.getByRole('button', { name: label, exact: true });
      await button.waitFor();
      await button.click({ force: true });
      // an input may be disabled with its form
      const port = input(page, 'Port');
      if (await port.isEnabled()) await port.press('Enter');
      await press(page, 'Render again');
      await page.getByText('Renders: 1').waitFor();

      expect(await sentBy(page)).toEqual([]);
    },
  );

  test('[34-02-02 §9.3] what the user typed stays when the caller renders again', async () => {
    const page = await openForm(profile);
    await input(page, 'Name').fill('Pump');

    await press(page, 'Render again');
    await page.getByText('Renders: 1').waitFor();

    expect(await input(page, 'Name').inputValue()).toBe('Pump');
  });

  test('[34-02-02 §9.3] [34 §6] a switch acts at once; a number with Enter or Set, not on leaving', async () => {
    const page = await openForm(profile, 'controls');
    await page.getByRole('switch', { name: 'Relay', exact: true }).click();
    await expect.poll(() => sentBy(page)).toEqual([true]);

    const level = input(page, 'Level');
    expect(await level.inputValue()).toBe('5');
    await level.fill('6');
    await level.blur();
    await level.fill('7');
    await level.press('Enter');
    await expect.poll(() => sentBy(page)).toEqual([true, 7]);

    await level.fill('8');
    await press(page, 'Set');
    await expect.poll(() => sentBy(page)).toEqual([true, 7, 8]);

    await level.fill('50');
    await level.press('Enter');
    await page.getByText('At most 10', { exact: true }).waitFor();
    expect(await sentBy(page)).toEqual([true, 7, 8]);
  });

  test.for(['light', 'dark'] as const)(
    '[34-02-02 §6] the forms are shown and the page reports no error: %s',
    async (theme) => {
      const page = await openBlank(profile);
      await page.emulateMedia({ colorScheme: theme });
      const errors = errorsOf(page);

      await goto(page, '');
      expect(
        z
          .boolean()
          .parse(await page.evaluate("document.documentElement.classList.contains('dark')")),
      ).toBe(theme === 'dark');
      await save(page).click();
      const error = page.getByText('Required', { exact: true }).first();
      await error.waitFor();
      await expect.poll(() => hasColor(page, error, 'var(--ui-error)')).toBe(true);

      await goto(page, 'array');
      await rowButtons(page, 'add').click();
      await page.getByRole('textbox').waitFor();
      await goto(page, 'record');
      await input(page, 'Interval').first().waitFor();
      await goto(page, 'controls');
      await page.getByRole('switch', { name: 'Relay', exact: true }).waitFor();

      expect(errors).toEqual([]);
    },
  );
});
