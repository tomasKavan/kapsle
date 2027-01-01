import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const KIT = '../../../docs/dev/design/kapsle/34-Inspector-UI/34-01-Design-system/src/tokens.mjs';

const colors = z.record(z.string(), z.string());
const tokens = z
  .object({ light: colors, dark: colors })
  .parse(await import(new URL(KIT, import.meta.url).href));

type Triple = readonly [number, number, number];

const each = (a: Triple, f: (value: number, index: 0 | 1 | 2) => number): Triple => [
  f(a[0], 0),
  f(a[1], 1),
  f(a[2], 2),
];
const dot = (a: Triple, b: Triple): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const mix = (a: Triple, b: Triple, share: number): Triple =>
  each(a, (value, i) => value * share + b[i] * (1 - share));

/** sRGB, each channel 0–1. */
function srgb(hex: string): Triple {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (match === null) throw new Error(`not a colour: ${hex}`);
  const [, r = '', g = '', b = ''] = match;
  return [parseInt(r, 16) / 255, parseInt(g, 16) / 255, parseInt(b, 16) / 255];
}

// The transfer function of sRGB, IEC 61966-2-1.
const linear = (color: Triple): Triple =>
  each(color, (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const gamma = (color: Triple): Triple =>
  each(color, (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));

// OKLab, in which CSS mixes: https://bottosson.github.io/posts/oklab/
function oklab(color: Triple): Triple {
  const rgb = linear(color);
  const lms: Triple = [
    Math.cbrt(dot(rgb, [0.4122214708, 0.5363325363, 0.0514459929])),
    Math.cbrt(dot(rgb, [0.2119034982, 0.6806995451, 0.1073969566])),
    Math.cbrt(dot(rgb, [0.0883024619, 0.2817188376, 0.6299787005])),
  ];
  return [
    dot(lms, [0.2104542553, 0.793617785, -0.0040720468]),
    dot(lms, [1.9779984951, -2.428592205, 0.4505937099]),
    dot(lms, [0.0259040371, 0.7827717662, -0.808675766]),
  ];
}
function fromOklab(lab: Triple): Triple {
  const lms: Triple = [
    dot(lab, [1, 0.3963377774, 0.2158037573]) ** 3,
    dot(lab, [1, -0.1055613458, -0.0638541728]) ** 3,
    dot(lab, [1, -0.0894841775, -1.291485548]) ** 3,
  ];
  return gamma([
    dot(lms, [4.0767416621, -3.3077115913, 0.2309699292]),
    dot(lms, [-1.2684380046, 2.6097574011, -0.3413193965]),
    dot(lms, [-0.0041960863, -0.7034186147, 1.707614701]),
  ]);
}

// WCAG 2.1, "relative luminance" and "contrast ratio".
const luminance = (color: Triple): number => dot(linear(color), [0.2126, 0.7152, 0.0722]);
function contrast(a: Triple, b: Triple): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const TEXT = 4.5;
const GRAPHICS = 3;

const PAIRS: readonly (readonly [string, string, number])[] = [
  ['ui-text', 'ui-bg', TEXT],
  ['ui-text-muted', 'ui-bg', TEXT],
  ['ui-text-muted', 'ui-bg-elevated', TEXT],
  ['ui-primary', 'ui-bg', TEXT],
  ['ui-success', 'ui-bg', TEXT],
  ['ui-warning', 'ui-bg', TEXT],
  ['ui-error', 'ui-bg', TEXT],
  ['ui-info', 'ui-bg', TEXT],
  ['ui-text-inverted', 'ui-primary', TEXT],
  ['chart-1', 'ui-bg', GRAPHICS],
  ['chart-2', 'ui-bg', GRAPHICS],
  ['chart-3', 'ui-bg', GRAPHICS],
  ['chart-4', 'ui-bg', GRAPHICS],
  ['chart-5', 'ui-bg', GRAPHICS],
  ['chart-6', 'ui-bg', GRAPHICS],
];

const TONES = ['primary', 'success', 'warning', 'error', 'info', 'neutral'];

describe.each(['light', 'dark'] as const)('the contrast of the %s tokens', (name) => {
  const color = (token: string): Triple => srgb(tokens[name][token] ?? '');

  it.each(PAIRS)('[34-02-02 §10] `%s` on `%s` is at least %s : 1', (front, back, limit) => {
    expect(contrast(color(front), color(back))).toBeGreaterThanOrEqual(limit);
  });

  // §3.2: the tone at 9–14 % on `bg`, its text pulled 20 % toward `text`
  it.each(TONES.flatMap((tone) => [0.09, 0.14].map((share) => [tone, share] as const)))(
    '[34-02-02 §10] the text of a soft `%s` badge on its tint of %s is at least 4.5 : 1',
    (tone, share) => {
      const own = color(`ui-${tone}`);
      const text = fromOklab(mix(oklab(own), oklab(color('ui-text')), 0.8));

      expect(contrast(text, mix(own, color('ui-bg'), share))).toBeGreaterThanOrEqual(TEXT);
    },
  );
});

describe('the contrast formula of this test', () => {
  // the ends of the scale and a ratio of the table in §3.4
  it.each([
    ['#000000', '#ffffff', 21],
    ['#ffffff', '#ffffff', 1],
    ['#18181b', '#ffffff', 17.7],
  ])('[34-02-02 §3.4] %s on %s is %s', (a, b, ratio) => {
    expect(contrast(srgb(a), srgb(b))).toBeCloseTo(ratio, 1);
  });
});
