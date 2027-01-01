import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { hostPreset, SHARED_LIBRARIES, type SharedLibrary } from '@kapsle/ui-sdk/vite';
import { defineConfig, type Plugin } from 'vite';

import { importMapText, inlineScriptHash } from './src/build/import-map.js';
import type { SpaBuild } from './src/build/spa-build.js';

const SPA_BUILD = fileURLToPath(new URL('dist/spa-build.json', import.meta.url));

/** The file name of each shared library, without the hash (34-02-03 §6.2). */
const FILE_NAMES: Readonly<Record<SharedLibrary, string>> = {
  vue: 'vue',
  'vue-router': 'vue-router',
  '@nuxt/ui': 'nuxt-ui',
  '@kapsle/ui-sdk': 'ui-sdk',
  '@kapsle/client': 'client',
};

/** The entry of a shared library: `\0shared:vue`. */
const PREFIX = '\0shared:';

/**
 * Builds each shared library into a file of its own. Everything else, the SPA too, imports it by its
 * name through the import map, as a plugin does.
 */
function sharedLibraries(): Plugin {
  const urls: Record<string, string> = {};
  const isShared = (id: string): boolean => SHARED_LIBRARIES.some((name) => name === id);
  return {
    name: 'kapsle:shared-libraries',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id.startsWith(PREFIX)) return id;
      if (!isShared(id) || importer === PREFIX + id) return undefined;
      return { id, external: true };
    },
    load(id) {
      if (!id.startsWith(PREFIX)) return undefined;
      const name = id.slice(PREFIX.length);
      // the npm root of `@nuxt/ui` is a module for Nuxt, not the components
      return `export * from '${name === '@nuxt/ui' ? 'virtual:kapsle-nuxt-ui' : name}';`;
    },
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type !== 'chunk' || !file.facadeModuleId?.startsWith(PREFIX)) continue;
        urls[file.facadeModuleId.slice(PREFIX.length)] = `/ui/${file.fileName}`;
      }
    },
    transformIndexHtml: {
      order: 'post',
      handler: () => [
        {
          tag: 'script',
          attrs: { type: 'importmap' },
          children: importMapText(urls),
          // a browser ignores a map that comes after the first module
          injectTo: 'head-prepend',
        },
      ],
    },
    async writeBundle() {
      const build: SpaBuild = { importMapHash: inlineScriptHash(importMapText(urls)) };
      await writeFile(SPA_BUILD, `${JSON.stringify(build)}\n`);
    },
  };
}

export default defineConfig({
  base: '/ui/',
  publicDir: false,
  plugins: [sharedLibraries(), ...hostPreset()],
  build: {
    outDir: 'dist/spa',
    emptyOutDir: true,
    // `index.html` links the one file; it would not link the styles of a shared library
    cssCodeSplit: false,
    rolldownOptions: {
      input: {
        index: fileURLToPath(new URL('index.html', import.meta.url)),
        ...Object.fromEntries(SHARED_LIBRARIES.map((name) => [FILE_NAMES[name], PREFIX + name])),
      },
      // without it the exports of the libraries are dropped: no file of the SPA uses all of them
      preserveEntrySignatures: 'strict',
    },
  },
});
