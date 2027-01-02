import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';

import type { Logger } from '@kapsle/module-sdk';

import { filesBelow } from './files-below.js';
import type { LoadedPlugin } from './load-plugins.js';
import { shortHash } from './short-hash.js';

/** The browser files of the plugins and where they are served (34-02-03 §7). */
export interface PluginFiles {
  /** URL path, not percent-encoded → the file. What is not here is not served. */
  readonly files: ReadonlyMap<string, string>;
  /** The URL path of a file that the descriptor of `plugin` names. */
  readonly urlOf: (plugin: LoadedPlugin, file: string) => string;
}

/** Each file in `dir` with the hash of its content; none when it cannot be read. */
async function hashedFiles(dir: string, log: Logger): Promise<readonly [string, string][]> {
  try {
    const hashed: [string, string][] = [];
    // one at a time: a PLC has little memory
    for (const file of await filesBelow(dir)) {
      hashed.push([
        file,
        createHash('sha256')
          .update(await readFile(file))
          .digest('hex'),
      ]);
    }
    return hashed;
  } catch (error) {
    // the plugin stays in the list: the page shows that its module does not load (34-02-03 §11)
    log.error('cannot read the browser files of an Inspector plugin', error, { dir });
    return [];
  }
}

/** Finds the files in the directories of `module` and `styles`, and makes the key of each package. */
export async function findPluginFiles(
  plugins: readonly LoadedPlugin[],
  log: Logger,
): Promise<PluginFiles> {
  const files = new Map<string, string>();
  const bases = new Map<string, string>();
  const packages = new Map(plugins.map((plugin) => [plugin.package, plugin]));
  for (const { package: name, version, root } of packages.values()) {
    const dirs = new Set(
      plugins
        .filter((plugin) => plugin.package === name)
        .flatMap(({ module, styles = [] }) => [module, ...styles])
        .map((file) => dirname(join(root, file))),
    );
    const hashes = new Map<string, string>();
    for (const dir of dirs) {
      for (const [file, hash] of await hashedFiles(dir, log)) {
        hashes.set(relative(root, file), hash);
      }
    }
    const paths = [...hashes.keys()].sort();
    const key = shortHash(paths.map((path) => [path, hashes.get(path)]));
    const base = `/ui/plugins/${name}@${version}-${key}/`;
    bases.set(name, base);
    for (const path of paths) files.set(base + path, join(root, path));
  }
  return {
    files,
    urlOf: (plugin, file) => {
      const base = bases.get(plugin.package);
      if (base === undefined) throw new Error(`no files of ${plugin.package}`);
      const path = relative(plugin.root, join(plugin.root, file));
      return base + path.split('/').map(encodeURIComponent).join('/');
    },
  };
}
