import { _api, iconLoaded, loadIcons } from '@iconify/vue';
import { NuxtUIPlugin } from '@nuxt/ui/unplugin';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { icons } from './icons.js';
import { registerIcons } from './register-icons.js';

const KIT = '../../../../docs/dev/design/kapsle/34-Inspector-UI/34-01-Design-system/src/icons.mjs';
const kit = z
  .object({ icons: z.record(z.string(), z.string()) })
  .parse(await import(new URL(KIT, import.meta.url).href));
const KIT_NAMES = Object.keys(kit.icons);

/** The icons Nuxt UI uses by default, `i-lucide-check`: what its plugin puts in the app config. */
function nuxtUiDefaults(): string[] {
  const plugins = z
    .array(z.looseObject({ name: z.string(), load: z.unknown().optional() }))
    .parse(NuxtUIPlugin.raw({}, { framework: 'vite' }));
  const load = plugins.find(({ name }) => name === 'nuxt:ui:app-config')?.load;
  if (typeof load !== 'function') throw new Error('Nuxt UI has no app config');
  const source = z.string().parse(Reflect.apply(load, undefined, ['virtual:nuxt-ui-app-config']));
  const config = z
    .object({ ui: z.object({ icons: z.record(z.string(), z.string()) }) })
    .parse(JSON.parse(source.replace(/^\s*export default/, '')));
  return Object.values(config.ui.icons);
}
const NUXT_UI_NAMES = nuxtUiDefaults();

describe('the bundled icons', () => {
  it('[34-02-02 §5] every name of the kit is in the set, with a drawing', () => {
    expect(KIT_NAMES).not.toEqual([]);
    expect(KIT_NAMES.filter((name) => !/<\w/.test(icons[name] ?? ''))).toEqual([]);
  });

  it('[34-02-02 §5] every icon Nuxt UI uses by default is in the set, with a drawing', () => {
    const names = NUXT_UI_NAMES.map((name) => name.replace(/^i-lucide-/, 'lucide:'));

    expect(names).toContain('lucide:check');
    expect(names.filter((name) => !/<\w/.test(icons[name] ?? ''))).toEqual([]);
  });
});

describe('registerIcons', () => {
  const request = vi.fn<typeof fetch>(() => Promise.reject(new Error('no network in a test')));
  const original = _api.getFetch();

  beforeEach(() => {
    vi.useFakeTimers();
    request.mockClear();
    _api.setFetch(request);
  });

  afterEach(() => {
    vi.useRealTimers();
    if (original !== undefined) _api.setFetch(original);
  });

  it('[34-02-02 §5] Iconify has every icon, by the names of the kit and of Nuxt UI', () => {
    registerIcons();

    // `UIcon` takes the `i-` off and hands the rest to Iconify
    const names = [...KIT_NAMES, ...NUXT_UI_NAMES.map((name) => name.replace(/^i-/, ''))];
    expect(names.filter((name) => !iconLoaded(name))).toEqual([]);
  });

  // a name of a collection we have, of another one, and one without a collection
  it.each(['lucide:no-such-icon', 'mdi:home', 'nosuchicon'])(
    '[34-02-02 §5] a name that is not in the set gives no request: %s',
    async (name) => {
      registerIcons();

      loadIcons([name]);
      // Iconify collects names for a moment, and asks a second host after a while
      await vi.advanceTimersByTimeAsync(60_000);

      expect(request).not.toHaveBeenCalled();
      expect(iconLoaded(name)).toBe(false);
    },
  );
});
