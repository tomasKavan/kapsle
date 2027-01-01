import { readdirSync } from 'node:fs';
import path from 'node:path';
import { runtimeDir } from '@nuxt/ui/unplugin';
import components from 'unplugin-vue-components/vite';
import type { Plugin } from 'vite';

/**
 * Not shared, and not in 34-02-02 §9: the chart needs a library Nuxt UI leaves to its user, and the
 * parts of the rich text editor would be a large part of a file every page loads.
 */
const LEFT_OUT = /^U(Chart|Editor\w*)$/;

/**
 * The components the host shares as `@nuxt/ui` (34-02-03 §6.2): the name in a template → the module
 * of Nuxt UI.
 */
export function nuxtUiComponents(): ReadonlyMap<string, string> {
  return new Map(
    readdirSync(path.join(runtimeDir, 'components'))
      .filter((file) => file.endsWith('.vue'))
      .map((file): [string, string] => [
        `U${path.basename(file, '.vue')}`,
        `@nuxt/ui/components/${file}`,
      ])
      .filter(([name]) => !LEFT_OUT.test(name)),
  );
}

/** Makes `<UButton>` in a template an import of `UButton` from `@nuxt/ui`. */
export function nuxtUiImports(): Plugin[] {
  const shared = nuxtUiComponents();
  return [
    components({
      dirs: [],
      dts: false,
      resolvers: [
        {
          type: 'component',
          resolve: (name) => (shared.has(name) ? { name, from: '@nuxt/ui' } : undefined),
        },
      ],
    }),
  ].flat();
}
