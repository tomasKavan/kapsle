import type { Manifest } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { manifestOf, plainManifest } from './plain-manifest.js';
import { spawnMessage, type KindEntry } from './runner-messages.js';

const ENTRY: KindEntry = {
  package: '@acme/kapsle-parts',
  path: './dist/kinds.js',
  export: 'partKind',
  version: '1.2.0',
  root: '/srv/node_modules/@acme/kapsle-parts',
};

/** The entry of the kind `acme.part` in the manifest a worker builds its registry from. */
function arrived(entry: KindEntry): KindEntry | undefined {
  const manifest: Manifest = { kinds: new Map([['acme.part', entry]]), plugins: new Map() };
  const message = spawnMessage.parse({
    kind: 'driver',
    type: 'acme.solar',
    id: 'ext1',
    links: [],
    manifest: plainManifest(manifest),
    runtimeDir: '/run/kapsle',
    stateDir: '/srv/kapsle-state',
    configDir: '/etc/kapsle-config',
  });
  return manifestOf(message.manifest).kinds.get('acme.part');
}

describe('the manifest at spawn', () => {
  it('[04 §6.1] `keptOutside: true` of a kind entry reaches the worker', () => {
    expect(arrived({ ...ENTRY, keptOutside: true })).toStrictEqual({ ...ENTRY, keptOutside: true });
  });

  it('[04 §6.1] a kind entry without `keptOutside` has no such key in the worker', () => {
    const entry = arrived(ENTRY);

    expect(entry).toStrictEqual(ENTRY);
    expect(entry).not.toHaveProperty('keptOutside');
  });

  it('[04 §6.1] `namespaceSegment` of a kind entry reaches the worker', () => {
    expect(arrived({ ...ENTRY, namespaceSegment: 2 })).toStrictEqual({
      ...ENTRY,
      namespaceSegment: 2,
    });
  });
});
