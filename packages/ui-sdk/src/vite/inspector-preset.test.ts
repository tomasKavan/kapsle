import { existsSync, readFileSync, readdirSync } from 'node:fs';
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, parseSync } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { inspectorPreset } from './inspector-preset.js';

const MODULES = fileURLToPath(new URL('../../../../node_modules/', import.meta.url));
const SHARED = ['@kapsle/client', '@kapsle/ui-sdk', '@nuxt/ui', 'vue', 'vue-router'];

/**
 * A plugin with two lazy views and a lazy module, as 34-02-03 §2 lays it out. Each `mt-[…px]` is in
 * one file only, so its number says which files the styles come from.
 */
const FILES: Readonly<Record<string, string>> = {
  'package.json': `{ "name": "@acme/kapsle-solar", "version": "1.4.0", "type": "module" }`,
  'src/plugin.ts': `export const descriptorClass = 'mt-[71px]';`,
  'src/inspector/entry.ts': `
export default {
  routes: [
    { path: '', component: () => import('./Board.vue') },
    { path: 'history', component: () => import('./History.vue') },
  ],
  files: () => import('./files.ts'),
};`,
  'src/inspector/files.ts': `
export const tileClass: string = 'mt-[17px]';
export const panelUrl: string = new URL('./panel.svg', import.meta.url).href;`,
  'src/inspector/Board.vue': `
<script setup lang="ts">
import { checkValue } from '@kapsle/ui-sdk';
import { createClient } from '@kapsle/client';
import { widgetClass } from 'solar-widgets';
import { ref } from 'vue';
import { useRoute } from 'vue-router';

const count = ref<number>(0);
const route = useRoute();
const used = [checkValue, createClient].length;
</script>
<template>
  <section class="mt-[13px] text-muted bg-elevated text-dense dark:underline" :class="widgetClass">
    board-marker {{ route.path }} {{ used }}
    <UButton @click="count++">{{ count }}</UButton>
  </section>
</template>
<style scoped>
section { outline-offset: 31px; }
</style>`,
  'src/inspector/History.vue': `
<template><div class="history mt-[19px]">history-marker</div></template>
<style>
.history { outline-offset: 37px; background-image: url('./grid.svg'); }
</style>`,
  'src/inspector/panel.svg': `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 1h2"/></svg>`,
  'src/inspector/grid.svg': `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 3h4"/></svg>`,
  'node_modules/solar-widgets/package.json': `{ "name": "solar-widgets", "version": "1.0.0", "type": "module", "exports": "./index.js" }`,
  'node_modules/solar-widgets/index.js': `export const widgetClass = 'mt-[73px]';`,
};

/** The packages of the workspace, as if npm had installed them in `dir`. */
async function linkModules(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const name of await readdir(MODULES)) {
    if (!name.startsWith('.')) await symlink(path.join(MODULES, name), path.join(dir, name));
  }
}

const member = (value: unknown, key: string): unknown => Reflect.get(Object(value), key);

const isBare = (specifier: string): boolean => !/^([./]|\w+:)/.test(specifier);

describe('the output of inspectorPreset', () => {
  let work = '';
  /** `dist/inspector` of the plugin. */
  let out = '';

  const files = (ending: string): string[] =>
    readdirSync(out, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith(ending));
  const text = (file: string): string => readFileSync(path.join(out, file), 'utf8');
  const css = (): string => text('entry.css');
  const moduleOf = (file: string): ReturnType<typeof parseSync>['module'] =>
    parseSync(file, text(file)).module;

  /** What a file imports with `import()`. */
  const lazy = (file: string): string[] =>
    moduleOf(file).dynamicImports.map(({ moduleRequest: { start, end } }) =>
      text(file)
        .slice(start, end)
        .replace(/^['"`]|['"`]$/g, ''),
    );

  /** What the files import, by any import or re-export. */
  const imported = (): string[] =>
    files('.js').flatMap((file) => {
      const { staticImports, staticExports } = moduleOf(file);
      return [
        ...staticImports.map(({ moduleRequest }) => moduleRequest.value),
        ...staticExports.flatMap(({ entries }) =>
          entries.flatMap(({ moduleRequest }) => moduleRequest?.value ?? []),
        ),
        ...lazy(file),
      ];
    });

  /** The one file with `marker` in it. */
  function fileWith(marker: string): string {
    const found = files('.js').filter((file) => text(file).includes(marker));
    expect(found).toHaveLength(1);
    return found[0] ?? '';
  }

  beforeAll(async () => {
    work = await realpath(await mkdtemp(path.join(tmpdir(), 'kapsle-preset-')));
    const root = path.join(work, 'plugin');
    out = path.join(root, 'dist/inspector');
    await linkModules(path.join(root, 'node_modules'));
    for (const [file, content] of Object.entries(FILES)) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), `${content.trim()}\n`);
    }

    // as `vite build` in a shell; vitest sets `test`
    vi.stubEnv('NODE_ENV', 'production');
    await build({ root, configFile: false, logLevel: 'silent', plugins: [inspectorPreset()] });
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await rm(work, { recursive: true, force: true });
  });

  it('[34-02-03 §6.1] `entry.js` is an ES module with the default export', () => {
    const names = moduleOf('entry.js').staticExports.flatMap(({ entries }) =>
      entries.map(({ exportName }) =>
        exportName.kind === 'Default' ? 'default' : exportName.name,
      ),
    );

    expect(names).toContain('default');
    expect(text('entry.js')).toContain('history');
  });

  it('[34-02-03 §6.3] each `import()` is a hashed chunk, not part of `entry.js`', () => {
    for (const [marker, name] of [
      ['board-marker', 'Board'],
      ['history-marker', 'History'],
      ['mt-[17px]', 'files'],
    ] as const) {
      expect(path.basename(fileWith(marker))).toMatch(new RegExp(`^${name}-[\\w-]{6,}\\.js$`));
    }
  });

  it('[34-02-03 §6.3] `entry.js` finds its chunks relative to itself', () => {
    const chunks = lazy('entry.js');

    expect(chunks).toHaveLength(3);
    for (const chunk of chunks) {
      expect(chunk).toMatch(/^\.\//);
      expect(existsSync(path.join(out, chunk))).toBe(true);
    }
  });

  it('[34-02-03 §6.4] a file named with `new URL` is emitted hashed and found from any directory', async () => {
    // where npm puts a plugin; below `node_modules` vitest leaves the import to Node
    const modules = path.join(work, 'installed/node_modules');
    await linkModules(modules);
    const dir = path.join(modules, '@acme/kapsle-solar');
    await cp(out, path.join(dir, 'dist/inspector'), { recursive: true });
    await writeFile(path.join(dir, 'package.json'), FILES['package.json'] ?? '');

    const href = pathToFileURL(path.join(dir, 'dist/inspector/entry.js')).href;
    const entry: unknown = await import(href);
    const load = member(member(entry, 'default'), 'files');
    if (typeof load !== 'function') throw new Error('no `files` in the entry');
    const url = String(member(await Reflect.apply(load, undefined, []), 'panelUrl'));

    // a `data:` URL would be an inlined one
    expect(url).toMatch(/^file:.*\/dist\/inspector\/(.*\/)?panel-[\w-]{6,}\.svg$/);
    expect(await readFile(new URL(url), 'utf8')).toContain('M0 1h2');
  });

  it('[34-02-03 §6.4] a file named in a style is emitted hashed, relative to `entry.css`', () => {
    const urls = [...css().matchAll(/url\(\s*['"]?([^'")]+)/g)].map((match) => match[1] ?? '');

    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/^(?!\/|\w+:).*grid-[\w-]{6,}\.svg$/);
    expect(existsSync(path.join(out, urls[0] ?? ''))).toBe(true);
  });

  it('[34-02-03 §6.2] every bare import left is a shared library, and all five are left', () => {
    expect([...new Set(imported().filter(isBare))].sort()).toEqual(SHARED);
  });

  it('[34-02-03 §6.2] no code of Vue is inside, and another package is', () => {
    const code = files('.js').map(text).join('\n');

    // an attribute the runtime of Vue sets on mount
    expect(code).not.toContain('data-v-app');
    expect(code).toContain('mt-[73px]');
  });

  it('[34-02-03 §6.3] `<UButton>` in a template is an import from `@nuxt/ui`', () => {
    const names = moduleOf(fileWith('board-marker'))
      .staticImports.filter(({ moduleRequest }) => moduleRequest.value === '@nuxt/ui')
      .flatMap(({ entries }) => entries.map(({ importName }) => importName.name));

    expect(names).toEqual(['UButton']);
  });

  it('[34-02-03 §6.3] the one CSS file is `entry.css`, with the styles of the lazy views', () => {
    expect(files('.css')).toEqual(['entry.css']);
    expect(css()).toMatch(/outline-offset:\s*31px/);
    expect(css()).toMatch(/outline-offset:\s*37px/);
  });

  it('[34-02-03 §6.3] it has no preflight', () => {
    expect(css()).not.toBe('');
    // each is only in the preflight of Tailwind
    expect(css()).not.toMatch(/text-size-adjust|file-selector-button|search-decoration/);
  });

  it('[34-02-03 §6.3] the classes come from the sources of `src/inspector/` only', () => {
    const margins = [...css().matchAll(/margin-top:\s*(\d+)px/g)].map((match) => Number(match[1]));

    // not 71, in src/plugin.ts, and not 73, in another package
    expect(margins.sort((a, b) => a - b)).toEqual([13, 17, 19]);
    // a class of the components of Nuxt UI, which the host has
    expect(css()).not.toContain('scroll-py-1');
  });

  it('[34-02-03 §6.3] a class of the theme of the host works', () => {
    expect(css()).toMatch(/\.text-dense\s*\{[^}]*font-size:/);
  });

  it('[34-02-03 §6.3] a colour class uses the token, and the file sets no token', () => {
    expect(css()).toMatch(/\.text-muted\s*\{[^}]*color:\s*var\(--ui-text-muted\b/);
    expect(css()).toMatch(/\.bg-elevated\s*\{[^}]*background-color:\s*var\(--ui-bg-elevated\b/);
    expect(css()).not.toMatch(/--(ui|chart)-[\w-]+\s*:/);
  });

  it('[34-02-03 §6.3] `dark:` follows the theme of the host, not the system', () => {
    // Nuxt UI marks the dark theme with the class `dark`
    expect(css()).toMatch(/\.dark\\:underline[^{}]*\.dark\b(?!\\)/);
    expect(css()).not.toContain('prefers-color-scheme');
  });
});

describe('the manifest of @kapsle/ui-sdk', () => {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
  );

  it.each(['vue', 'vue-router', '@nuxt/ui'])(
    '[34-02-03 §6.5] `%s` is a peer dependency, not a dependency',
    (name) => {
      expect(manifest).toHaveProperty(['peerDependencies', name]);
      expect(manifest).not.toHaveProperty(['dependencies', name]);
    },
  );
});
