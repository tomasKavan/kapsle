/**
 * The components of Nuxt UI as the SPA and every plugin get them: the theme has to reach their
 * classes, not only the variables. Each test takes the classes a component puts on its parts and
 * reads from the built stylesheet what they do.
 */
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runtimeDir } from '@nuxt/ui/unplugin';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { contrast, fromOklab, mix, oklab, srgb, type Triple } from '../testing/color-fixtures.js';
import { Stylesheet, type Style, type View } from '../testing/css-fixtures.js';
import { hostPreset } from './host-preset.js';
import { theme } from './theme.js';

/** A component by its key in the config of Nuxt UI → the file of its classes. */
const COMPONENTS = {
  alert: 'alert',
  badge: 'badge',
  button: 'button',
  card: 'card',
  drawer: 'drawer',
  dropdownMenu: 'dropdown-menu',
  formField: 'form-field',
  input: 'input',
  modal: 'modal',
  popover: 'popover',
  select: 'select',
  selectMenu: 'select-menu',
  slideover: 'slideover',
  table: 'table',
  textarea: 'textarea',
  toast: 'toast',
} as const;
type Component = keyof typeof COMPONENTS;
type Props = Readonly<Record<string, string | boolean>>;

/** Does what every component of Nuxt UI does to get the classes of a part. */
const PROBE = `
import 'virtual:kapsle-ui.css';
import appConfig from '#build/app.config';
import { tv } from ${JSON.stringify(path.join(runtimeDir, 'utils/tv.js'))};
${Object.entries(COMPONENTS)
  .map(([key, file]) => `import ${key} from '#build/ui/${file}';`)
  .join('\n')}

const themes = { ${Object.keys(COMPONENTS).join(', ')} };
export const classes = (component, part, props) =>
  tv({ extend: themes[component], ...(appConfig.ui?.[component] ?? {}) })(props)[part]();
`;

const DESKTOP: View = { theme: 'light', width: 1280 };
const PHONE: View = { theme: 'light', width: 390 };
const SCREENS = [
  ['a desktop', DESKTOP],
  ['a phone', PHONE],
] as const;

const THEMES = ['light', 'dark'] as const;
const TONES = ['primary', 'success', 'warning', 'error', 'info', 'neutral'] as const;
const TONES_IN_THEMES = THEMES.flatMap((name) => TONES.map((tone) => [tone, name] as const));

describe('the components of Nuxt UI with hostPreset', () => {
  let work = '';
  let css = new Stylesheet('');
  let probe: unknown;

  function classes(component: Component, part: string, props: Props = {}): string {
    const call: unknown = Reflect.get(Object(probe), 'classes');
    if (typeof call !== 'function') throw new Error('the probe exports no `classes`');
    return String(Reflect.apply(call, undefined, [component, part, props]));
  }
  const style = (component: Component, part: string, props: Props = {}, view = DESKTOP): Style =>
    css.element(classes(component, part, props), view);

  beforeAll(async () => {
    work = await realpath(await mkdtemp(path.join(tmpdir(), 'kapsle-host-')));
    await mkdir(path.join(work, 'src/spa'), { recursive: true });
    await writeFile(path.join(work, 'src/spa/probe.js'), PROBE);

    // as `vite build` in a shell; vitest sets `test`
    vi.stubEnv('NODE_ENV', 'production');
    await build({
      root: work,
      configFile: false,
      logLevel: 'silent',
      plugins: [hostPreset()],
      build: {
        minify: false,
        cssMinify: false,
        cssCodeSplit: false,
        rolldownOptions: {
          input: path.join(work, 'src/spa/probe.js'),
          preserveEntrySignatures: 'strict',
          output: { entryFileNames: 'probe.mjs', assetFileNames: '[name][extname]' },
        },
      },
    });

    const out = path.join(work, 'dist');
    const styles = (await readdir(out)).filter((file) => file.endsWith('.css'));
    expect(styles).toHaveLength(1);
    css = new Stylesheet(await readFile(path.join(out, styles[0] ?? ''), 'utf8'));
    probe = await import(pathToFileURL(path.join(out, 'probe.mjs')).href);
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await rm(work, { recursive: true, force: true });
  });

  describe('colours', () => {
    const token = (name: 'light' | 'dark', key: keyof typeof theme.light): Triple =>
      srgb(theme[name][key]);

    /** The background of a part on `bg`, and the colour of a text on it. */
    function soft(component: Component, tone: string, name: 'light' | 'dark', text: string) {
      const view = { ...DESKTOP, theme: name };
      const props = { color: tone, variant: 'soft', title: true };
      const root = style(component, component === 'alert' ? 'root' : 'base', props, view);
      const inner = style(component, text, props, view);
      const tint = root.paint('background-color', 'background');
      const own = inner.paint('color') ?? root.paint('color');
      if (tint === undefined || own === undefined) throw new Error('no colour on the component');
      const back = mix(tint.color, token(name, 'ui-bg'), tint.alpha);
      const opacity = inner.value('opacity') ?? '1';
      const seen = own.alpha * parseFloat(opacity) * (opacity.endsWith('%') ? 0.01 : 1);
      return { back, text: mix(own.color, back, seen) };
    }

    /** The largest difference of a channel. */
    const distance = (a: Triple, b: Triple): number =>
      Math.max(...a.map((channel, i) => Math.abs(channel - (b[i] ?? Number.NaN))));

    /** The tone at 9–14 % on `bg`, both ways a browser can lay it there. */
    function isTint(back: Triple, tone: Triple, bg: Triple): boolean {
      return [9, 10, 11, 12, 13, 14].some((percent) =>
        [mix(tone, bg, percent / 100), fromOklab(mix(oklab(tone), oklab(bg), percent / 100))].some(
          (tint) => distance(back, tint) < 0.005,
        ),
      );
    }

    it.each(TONES_IN_THEMES)(
      '[34-02-02 §3.4] the text of a soft `%s` badge is at least 4.5 : 1 on its tint, %s',
      (tone, name) => {
        const { back, text } = soft('badge', tone, name, 'base');

        expect(contrast(text, back)).toBeGreaterThanOrEqual(4.5);
      },
    );

    it.each(TONES_IN_THEMES)(
      '[34-02-02 §3.2] a soft `%s` badge is the tone at 9–14 percent, its text pulled toward `text`, %s',
      (tone, name) => {
        const { back, text } = soft('badge', tone, name, 'base');
        const own = token(name, `ui-${tone}`);
        const pulled = fromOklab(mix(oklab(own), oklab(token(name, 'ui-text')), 0.8));

        expect(isTint(back, own, token(name, 'ui-bg'))).toBe(true);
        expect(distance(text, pulled)).toBeLessThan(0.005);
      },
    );

    it.each(TONES_IN_THEMES)(
      '[34-02-02 §3.2] a soft `%s` alert is the tone at 9–14 percent, its texts at least 4.5 : 1, %s',
      (tone, name) => {
        const title = soft('alert', tone, name, 'title');
        const description = soft('alert', tone, name, 'description');

        expect(isTint(title.back, token(name, `ui-${tone}`), token(name, 'ui-bg'))).toBe(true);
        expect(contrast(title.text, title.back)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(description.text, description.back)).toBeGreaterThanOrEqual(4.5);
      },
    );
  });

  describe('shape', () => {
    const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
    /** The radius of each corner in px, clockwise from the top left. */
    const corners = (element: Style): number[] =>
      CORNERS.map((corner) => element.px(['border-radius', `border-${corner}-radius`]) ?? 0);

    it.each(['xs', 'sm', 'md', 'lg', 'xl'])(
      '[34-02-02 §4] the radius of a badge is 5, size %s',
      (size) => {
        expect(corners(style('badge', 'base', { size }))).toEqual([5, 5, 5, 5]);
      },
    );

    it.each(
      (['button', 'input', 'select', 'selectMenu', 'textarea'] as const).flatMap((component) =>
        ['md', 'sm', 'xs'].map((size) => [component, size] as const),
      ),
    )('[34-02-02 §4] the radius of a control is 6: %s, size %s', (component, size) => {
      expect(corners(style(component, 'base', { size }))).toEqual([6, 6, 6, 6]);
    });

    it('[34-02-02 §4] the radius of a card is 8', () => {
      expect(corners(style('card', 'root'))).toEqual([8, 8, 8, 8]);
    });

    it.each([
      ['modal', 'content', { fullscreen: false }],
      ['popover', 'content', {}],
      ['dropdownMenu', 'content', {}],
      ['toast', 'root', {}],
    ] as const)('[34-02-02 §4] the radius of an overlay is 10: %s', (component, part, props) => {
      for (const [, view] of SCREENS) {
        expect(corners(style(component, part, props, view))).toEqual([10, 10, 10, 10]);
      }
    });

    it('[34-02-02 §4] the radius of a sheet is 14, at its top only', () => {
      const sheet = style('drawer', 'content', { direction: 'bottom', inset: false }, PHONE);

      expect(corners(sheet)).toEqual([14, 14, 0, 0]);
    });

    /** The `box-shadow` without the parts that draw nothing. */
    const shadow = (element: Style): string =>
      (element.value('box-shadow') ?? '')
        .replace(/(?<![\w.#])0 0 (#0000|transparent)\b/g, '')
        .replace(/[\s,]+/g, ' ')
        .trim();

    it.each([
      ['modal', 'content', { fullscreen: false }],
      ['slideover', 'content', { side: 'right', inset: false }],
      ['drawer', 'content', { direction: 'bottom', inset: false }],
      ['popover', 'content', {}],
      ['dropdownMenu', 'content', {}],
      ['toast', 'root', {}],
    ] as const)(
      '[34-02-02 §4] %s floats, so it has the shadow of the kit',
      (component, part, props) => {
        for (const name of THEMES) {
          const element = style(component, part, props, { ...DESKTOP, theme: name });
          const own = element.resolve('var(--ui-shadow)').replace(/[\s,]+/g, ' ');

          expect(shadow(element)).toContain(own);
        }
      },
    );

    it.each([
      ['card', 'root', {}],
      ['alert', 'root', { variant: 'soft' }],
    ] as const)(
      '[34-02-02 §4] %s does not float, so it has no shadow',
      (component, part, props) => {
        const element = style(component, part, props);

        // a ring is how Nuxt UI draws a border: no offset and no blur
        expect(shadow(element).replace(/(inset )?0 0 0 [^ ]*px/g, '')).not.toMatch(/\d(px)? /);
      },
    );
  });

  describe('sizes', () => {
    /** Its own text size, or that of the nearest part around it, at last of the page. */
    function textSize(view: View, ...parts: readonly Style[]): number {
      const own = [...parts, css.body(view)].map((part) => part.px(['font-size'], 16));
      return own.find((size) => size !== undefined) ?? 16;
    }
    const inset = (element: Style, axis: 'block' | 'inline'): number =>
      2 * (element.px(['padding', `padding-${axis}`]) ?? 0);

    /** The height of a control with one line of text. */
    function height(element: Style, view: View): number {
      const fixed = element.px(['height']);
      if (fixed !== undefined) return fixed;
      const line = element.px(['line-height'], textSize(view, element));
      if (line === undefined) throw new Error('no line height on the control');
      return Math.max(line + inset(element, 'block'), element.px(['min-height']) ?? 0);
    }
    const iconSize = (icon: Style): number | undefined => icon.px(['width']);

    const CONTROLS = ['button', 'input', 'select', 'selectMenu'] as const;

    it.each(
      SCREENS.flatMap(([screen, view]) =>
        CONTROLS.map((component) => [component, screen, view] as const),
      ),
    )('[34-02-02 §7] controls are 32, 28 and 24 high: %s on %s', (component, _screen, view) => {
      const heights = [{}, { size: 'sm' }, { size: 'xs' }].map((size) =>
        height(style(component, 'base', { fixed: false, ...size }, view), view),
      );

      expect(heights).toEqual([32, 28, 24]);
    });

    it('[34-02-02 §2] the text of a button is 14, in a small one 13, in an extra small one 12', () => {
      const sizes = [{}, { size: 'sm' }, { size: 'xs' }].map((size) =>
        textSize(DESKTOP, style('button', 'base', size)),
      );

      expect(sizes).toEqual([14, 13, 12]);
    });

    it.each(
      SCREENS.flatMap(([screen, view]) =>
        (['input', 'select', 'selectMenu', 'textarea'] as const).map(
          (component) => [component, screen, view] as const,
        ),
      ),
    )('[34-02-02 §2] the text of a form control is 14: %s on %s', (component, _screen, view) => {
      expect(textSize(view, style(component, 'base', { fixed: false }, view))).toBe(14);
    });

    it('[34-02-02 §2] the text of an alert is 13', () => {
      const props = { variant: 'soft', title: true };

      expect(textSize(DESKTOP, style('alert', 'description', props))).toBe(13);
    });

    it.each(['hint', 'help', 'error'])('[34-02-02 §2] the %s of a form field is 12', (part) => {
      expect(textSize(DESKTOP, style('formField', part), style('formField', 'root'))).toBe(12);
    });

    it.each([
      ['card', 'root'],
      ['modal', 'content'],
      ['slideover', 'content'],
      ['drawer', 'content'],
    ] as const)('[34-02-02 §2] the title of %s is 15, weight 600', (component, around) => {
      const title = style(component, 'title');

      expect(textSize(DESKTOP, title, style(component, around))).toBe(15);
      expect(title.value('font-weight')).toBe('600');
    });

    it('[34-02-02 §2] the text of the page is 14 when nothing else is said', () => {
      expect(textSize(DESKTOP)).toBe(14);
      expect(textSize(PHONE)).toBe(14);
    });

    it('[34-02-02 §5] the icon of a button is 16, in the small ones 14', () => {
      const sizes = [{}, { size: 'sm' }, { size: 'xs' }].flatMap((size) => [
        iconSize(style('button', 'leadingIcon', size)),
        iconSize(style('button', 'trailingIcon', size)),
      ]);

      expect(sizes).toEqual([16, 16, 14, 14, 14, 14]);
    });

    it('[34-02-02 §7] a button with only an icon is as wide as it is high', () => {
      const boxes = [{}, { size: 'sm' }, { size: 'xs' }].map((size) => {
        const button = style('button', 'base', { ...size, square: true });
        const icon = iconSize(style('button', 'leadingIcon', { ...size, square: true })) ?? 0;
        return {
          width: button.px(['width']) ?? icon + inset(button, 'inline'),
          height: button.px(['height']) ?? icon + inset(button, 'block'),
        };
      });

      expect(boxes).toEqual([32, 28, 24].map((side) => ({ width: side, height: side })));
    });

    it.each([
      ['input', 'leadingIcon'],
      ['input', 'trailingIcon'],
      ['select', 'trailingIcon'],
      ['selectMenu', 'trailingIcon'],
      ['dropdownMenu', 'itemLeadingIcon'],
      ['alert', 'icon'],
      ['toast', 'icon'],
    ] as const)('[34-02-02 §5] an icon is 16 by default: %s, %s', (component, part) => {
      expect(iconSize(style(component, part))).toBe(16);
    });

    it('[34-02-02 §7] a row of a table is 36 high, its text 14 and that of the header 12', () => {
      const cell = style('table', 'td');

      expect(height(cell, DESKTOP)).toBe(36);
      expect(textSize(DESKTOP, cell)).toBe(14);
      expect(textSize(DESKTOP, style('table', 'th'))).toBe(12);
    });
  });
});
