import { createRequire } from 'node:module';
import path from 'node:path';
import { runtimeDir } from '@nuxt/ui/unplugin';
import { normalizePath } from 'vite';

import { theme, type TextSize, type ThemeColors } from './theme.js';

const require = createRequire(import.meta.url);

/** The tones with a colour class of their own, `bg-error`; Nuxt UI treats `neutral` apart. */
export const TONE_COLORS: readonly string[] = ['primary', 'success', 'info', 'warning', 'error'];

/** Line heights in px. */
const LINE_HEIGHT: Readonly<Record<TextSize, number>> = {
  '2xs': 16,
  xs: 16,
  dense: 20,
  sm: 20,
  base: 24,
  lg: 28,
  mono: 20,
};

/** The class names Nuxt UI gives to its tokens: `text-muted` is `--ui-text-muted`. */
const NUXT_UI_COLORS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'text-color': {
    dimmed: 'text-dimmed',
    muted: 'text-muted',
    toned: 'text-toned',
    default: 'text',
    highlighted: 'text-highlighted',
    inverted: 'text-inverted',
  },
  'background-color': {
    default: 'bg',
    muted: 'bg-muted',
    elevated: 'bg-elevated',
    accented: 'bg-accented',
    inverted: 'bg-inverted',
    border: 'border',
  },
  ...Object.fromEntries(
    ['border-color', 'ring-color', 'ring-offset-color', 'divide-color'].map((namespace) => [
      namespace,
      {
        default: 'border',
        muted: 'border-muted',
        accented: 'border-accented',
        inverted: 'border-inverted',
        bg: 'bg',
      },
    ]),
  ),
  'outline-color': { default: 'border', inverted: 'border-inverted' },
  stroke: { default: 'border', inverted: 'border-inverted', bg: 'bg' },
  fill: { default: 'border', inverted: 'border-inverted', bg: 'bg' },
};

/** Tokens Nuxt UI has and the kit does not, each with the one that stands for it. */
const NUXT_UI_ALIASES: Readonly<Record<string, keyof ThemeColors>> = {
  'ui-text-toned': 'ui-text-muted',
  'ui-text-highlighted': 'ui-text',
  'ui-bg-inverted': 'ui-text',
  'ui-border-muted': 'ui-border',
  'ui-border-inverted': 'ui-text',
  'ui-chart-1': 'chart-1',
  'ui-chart-2': 'chart-2',
  'ui-chart-3': 'chart-3',
  'ui-chart-4': 'chart-4',
  'ui-chart-5': 'chart-5',
  'ui-chart-6': 'chart-6',
};

/** A path as a CSS string. */
const quoted = (file: string): string => JSON.stringify(normalizePath(file));

const tailwind = (file: string): string => quoted(require.resolve(`tailwindcss/${file}`));

const declarations = (values: Readonly<Record<string, string>>): string =>
  Object.entries(values)
    .map(([name, value]) => `  --${name}: ${value};`)
    .join('\n');

/** Of 16 px, so text follows the font size the user set in the browser. */
const rem = (px: number): string => `${String(px / 16)}rem`;

/** What {@link theme} changes in the theme of Tailwind and Nuxt UI, the same for host and plugin. */
function themeVariables(): string {
  return declarations({
    'font-sans': theme.fontSans,
    'font-mono': theme.fontMono,
    // no other size (34-02-02 §2)
    'text-*': 'initial',
    ...Object.fromEntries(
      Object.entries(theme.text).map(([name, px]) => [`text-${name}`, rem(px)]),
    ),
    ...Object.fromEntries(
      Object.entries(LINE_HEIGHT).map(([name, px]) => [`text-${name}--line-height`, rem(px)]),
    ),
    // the class Nuxt UI puts on what floats (34-02-02 §4)
    'shadow-lg': 'var(--ui-shadow)',
    ...Object.fromEntries(
      Object.entries(theme.radius).map(([name, px]) => [`radius-${name}`, `${String(px)}px`]),
    ),
  });
}

/**
 * Colour classes Nuxt UI does not have: `text-neutral`, `bg-chart-1`, and `text-soft-error` for a
 * text on the tint of its tone (34-02-02 §3.2).
 */
function extraColors(): string {
  return declarations({
    'color-neutral': 'var(--ui-neutral)',
    ...Object.fromEntries(
      Object.keys(theme.light)
        .filter((token) => token.startsWith('chart-'))
        .map((token) => [`color-${token}`, `var(--${token})`]),
    ),
    ...Object.fromEntries(
      [...TONE_COLORS, 'neutral'].map((tone) => [
        `text-color-soft-${tone}`,
        `color-mix(in oklab, var(--ui-${tone}) 80%, var(--ui-text))`,
      ]),
    ),
  });
}

/**
 * The styles of the SPA: Tailwind with its preflight, Nuxt UI, and the tokens.
 *
 * @param sources the directories whose classes are made
 * @param classes more classes to make
 */
export function hostCss(sources: readonly string[], classes: readonly string[]): string {
  const aliases = Object.fromEntries(
    Object.entries(NUXT_UI_ALIASES).map(([name, token]) => [name, `var(--${token})`]),
  );
  // The tokens are in no layer: Nuxt UI sets its own ones in `theme`, at runtime too.
  return `@import ${tailwind('index.css')} source(none);
@import ${quoted(path.join(runtimeDir, 'index.css'))};
${sources.map((directory) => `@source ${quoted(directory)};`).join('\n')}
@source inline(${JSON.stringify(classes.join(' '))});

@theme static {
${themeVariables()}
}
@theme inline {
${extraColors()}
}

@layer base {
  body {
    @apply text-sm;
  }
}

:root, .light {
${declarations({ ...theme.light })}
}
.dark {
${declarations({ ...theme.dark })}
}
:root, .light, .dark {
${declarations(aliases)}
}
`;
}

/**
 * The styles of a plugin: only the classes its sources use. The theme is a reference, so the values
 * stay those of the host's page (34-02-03 §6.3).
 *
 * @param sources the directory whose classes are made
 */
export function pluginCss(sources: string): string {
  const colors = declarations({
    ...Object.fromEntries(TONE_COLORS.map((tone) => [`color-${tone}`, `var(--ui-${tone})`])),
    ...Object.fromEntries(
      Object.entries(NUXT_UI_COLORS).flatMap(([namespace, names]) =>
        Object.entries(names).map(([name, token]) => [
          `${namespace}-${name}`,
          `var(--ui-${token})`,
        ]),
      ),
    ),
  });
  return `@layer theme, base, components, utilities;
@import ${tailwind('theme.css')} layer(theme) theme(reference);
@import ${tailwind('utilities.css')} layer(utilities) source(${quoted(sources)});

@theme reference {
${themeVariables()}
}
@theme reference inline {
${colors}
${extraColors()}
}

@custom-variant light (&:where(.light, .light *));
@custom-variant dark (&:where(.dark, .dark *));
`;
}
