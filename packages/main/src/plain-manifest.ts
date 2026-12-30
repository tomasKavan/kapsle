import type { Manifest } from '@kapsle/module-sdk';

import type { SpawnMessage } from './runner-messages.js';

/** A `Manifest` as it crosses, see `spawnMessage`. */
export function plainManifest({ kinds, plugins }: Manifest): SpawnMessage['manifest'] {
  return {
    kinds: copy(kinds),
    plugins: [...plugins].map(([kind, ids]) => [kind, copy(ids)]),
  };
}

/** The `Manifest` a host builds its registry from (04 §6.2). */
export function manifestOf({ kinds, plugins }: SpawnMessage['manifest']): Manifest {
  return {
    kinds: new Map(kinds),
    plugins: new Map(plugins.map(([kind, ids]) => [kind, new Map(ids)])),
  };
}

function copy<Entry extends object>(entries: ReadonlyMap<string, Entry>): [string, Entry][] {
  return [...entries].map(([name, entry]) => [name, { ...entry }]);
}
