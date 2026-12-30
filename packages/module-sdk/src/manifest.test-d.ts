import { describe, expectTypeOf, it } from 'vitest';

import type { Manifest, ManifestEntry } from './index.js';

type KindEntry = Manifest['kinds'] extends ReadonlyMap<string, infer E> ? E : never;

describe('manifest: types', () => {
  it('[04 §6.1] a kind entry may have `keptOutside`, only as `true`', () => {
    expectTypeOf<KindEntry['keptOutside']>().toEqualTypeOf<true | undefined>();
    expectTypeOf<ManifestEntry>().toExtend<KindEntry>();
    expectTypeOf<ManifestEntry & { keptOutside: true }>().toExtend<KindEntry>();
    expectTypeOf<ManifestEntry & { keptOutside: false }>().not.toExtend<KindEntry>();
  });
});
