import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NuxtUIPlugin } from '@nuxt/ui/unplugin';
import vue from '@vitejs/plugin-vue';
import type { Plugin } from 'vite';

import { COMPONENT_THEME, componentClasses } from './component-theme.js';
import { nuxtUiComponents, nuxtUiImports } from './nuxt-ui-components.js';
import { theme } from './theme.js';
import { hostCss, TONE_COLORS } from './theme-css.js';
import { virtualModule } from './virtual-module.js';

/** The components of this package: a plugin has no styles for them (34-02-03 §6.3). */
const KIT = fileURLToPath(new URL('../kit', import.meta.url));

/**
 * Vue and Nuxt UI with the theme of the Inspector, for the build of the SPA. The classes are those
 * of `src/spa/` under Vite's `root` and of the kit. It adds two modules:
 *
 * - `virtual:kapsle-ui.css`: the styles, Tailwind with its preflight, Nuxt UI and {@link theme}
 * - `virtual:kapsle-nuxt-ui`: the components of Nuxt UI by their names in a template, the content of
 *   the shared library `@nuxt/ui`
 */
export function hostPreset(): Plugin[] {
  return [
    virtualModule('virtual:kapsle-ui.css', (root) =>
      hostCss([path.join(root, 'src/spa'), KIT], componentClasses()),
    ),
    virtualModule('virtual:kapsle-nuxt-ui', () =>
      [...nuxtUiComponents()]
        .map(([name, module]) => `export { default as ${name} } from '${module}';`)
        .join('\n'),
    ),
    vue(),
    ...nuxtUiImports(),
    ...[
      NuxtUIPlugin.vite({
        // `nuxtUiImports` does it, so the SPA and the plugins share one copy
        components: false,
        autoImport: false,
        dts: false,
        // the SPA switches the theme and bundles the icons itself
        colorMode: false,
        icon: { clientBundle: false },
        theme: { colors: [...TONE_COLORS] },
        ui: {
          ...COMPONENT_THEME,
          colors: { neutral: 'zinc' },
          // else `text-dense` counts as a colour, and `text-muted` next to it removes it
          tv: { twMergeConfig: { extend: { theme: { text: Object.keys(theme.text) } } } },
        },
      }),
    ].flat(),
  ];
}
