import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { normalizePath, type Plugin } from 'vite';

import { nuxtUiImports } from './nuxt-ui-components.js';
import { SHARED_LIBRARIES } from './shared-libraries.js';
import { pluginCss } from './theme-css.js';
import { virtualModule } from './virtual-module.js';

const SOURCES = 'src/inspector';
const ENTRY = `${SOURCES}/entry.ts`;
const STYLES = 'virtual:kapsle-inspector.css';

/**
 * The Vite preset of an Inspector plugin (34-02-03 §6.1, §6.3). It builds `src/inspector/entry.ts`
 * under Vite's `root` into `dist/inspector/`: `entry.js`, hashed chunks and assets, and one
 * `entry.css`. The shared libraries stay imports.
 *
 * ```ts
 * // vite.config.ts
 * export default defineConfig({ plugins: [inspectorPreset()] });
 * ```
 */
export function inspectorPreset(): Plugin[] {
  return [
    libraryBuild(),
    virtualModule(STYLES, (root) => pluginCss(path.join(root, SOURCES))),
    vue(),
    ...nuxtUiImports(),
    ...tailwindcss(),
  ];
}

/** The build settings, and the import of the styles in the entry. */
function libraryBuild(): Plugin {
  let entry = '';
  return {
    name: 'kapsle:inspector',
    enforce: 'pre',
    config: (user) => ({
      // files find each other wherever the host serves them
      base: './',
      publicDir: false,
      // not `build.lib`: it puts every asset inline (34-02-03 §6.4 wants files)
      build: {
        outDir: 'dist/inspector',
        emptyOutDir: true,
        assetsInlineLimit: 0,
        cssCodeSplit: false,
        modulePreload: false,
        rolldownOptions: {
          input: { entry: path.resolve(user.root ?? '.', ENTRY) },
          external: [...SHARED_LIBRARIES],
          preserveEntrySignatures: 'strict',
          output: {
            format: 'es',
            entryFileNames: '[name].js',
            chunkFileNames: '[name]-[hash].js',
            // Vite names the one file of all styles `style.css`
            assetFileNames: ({ names }) =>
              names.includes('style.css') ? 'entry.css' : '[name]-[hash][extname]',
          },
        },
      },
    }),
    configResolved(config) {
      entry = normalizePath(path.join(config.root, ENTRY));
    },
    transform: (code, id) =>
      id === entry ? { code: `${code}\nimport '${STYLES}';\n`, map: null } : undefined,
  };
}
