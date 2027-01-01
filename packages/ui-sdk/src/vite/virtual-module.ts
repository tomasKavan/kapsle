import type { Plugin } from 'vite';

/**
 * A module with no file, imported by `id`.
 *
 * @param code gets the directory of the project, Vite's `root`
 */
export function virtualModule(id: string, code: (root: string) => string): Plugin {
  let root = '';
  return {
    name: `kapsle:${id}`,
    enforce: 'pre',
    configResolved(config) {
      root = config.root;
    },
    resolveId: (source) => (source === id ? id : undefined),
    load: (loaded) => (loaded === id ? code(root) : undefined),
  };
}
