import { describe, expect, it } from 'vitest';

import { contrast, fromOklab, mix, oklab, srgb, type Triple } from '../testing/color-fixtures.js';

const KIT = '../../../../docs/dev/design/kapsle/34-Inspector-UI/34-01-Design-system/src/tokens.mjs';
const kit: unknown = await import(new URL(KIT, import.meta.url).href);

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
  const color = (token: string): Triple =>
    srgb(String(Reflect.get(Object(Reflect.get(Object(kit), name)), token)));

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
