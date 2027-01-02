import { describe, expect, it } from 'vitest';

import { theme } from './theme.js';

const KIT = '../../../../docs/dev/design/kapsle/34-Inspector-UI/34-01-Design-system/src/tokens.mjs';
const kit: unknown = await import(new URL(KIT, import.meta.url).href);

const ascending = (sizes: Readonly<Record<string, number>>): number[] =>
  Object.values(sizes).sort((a, b) => a - b);

describe('the theme', () => {
  it.each(['light', 'dark'] as const)(
    '[34-02-02 §3] the %s colours are those of the kit, all of them',
    (name) => {
      expect(kit).toHaveProperty(name);
      expect(kit).toMatchObject({ [name]: theme[name] });
      // and no colour of the kit is left out
      expect(theme[name]).toMatchObject(Reflect.get(Object(kit), name));
    },
  );

  it.each(['light', 'dark'] as const)(
    '[34-02-02 §3.3] the %s theme has the six chart series',
    (name) => {
      const series = Object.keys(theme[name]).filter((key) => key.startsWith('chart-'));

      expect(series).toEqual(['chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5', 'chart-6']);
    },
  );

  it('[34-02-02 §2] the text sizes are those of the table, no other', () => {
    expect(ascending(theme.text)).toEqual([11, 12, 12.5, 13, 14, 15, 18]);
    expect(theme.text.mono).toBe(12.5);
  });

  it('[34-02-02 §2] the font is the system stack', () => {
    expect(theme.fontSans).toMatch(/\bsystem-ui\b.*, sans-serif$/);
    expect(theme.fontMono).toMatch(/^ui-monospace\b.*, monospace$/);
  });

  it('[34-02-02 §4] the radius is 5 badge, 6 control, 8 card, 10 overlay, 14 sheet', () => {
    expect(theme.radius).toEqual({ sm: 5, md: 6, lg: 8, xl: 10, '2xl': 14 });
  });

  it('[34-02-02 §7] controls are 32 px by default, small 28, extra small 24', () => {
    expect(theme.controlHeight).toEqual({ md: 32, sm: 28, xs: 24 });
  });
});
