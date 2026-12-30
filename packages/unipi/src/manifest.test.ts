import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const manifest: unknown = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

/** The names in one dependency block of the package's `package.json`. */
function names(block: string): readonly string[] {
  if (typeof manifest !== 'object' || manifest === null) throw new Error('not the manifest');
  const value: unknown = Reflect.get(manifest, block);
  return typeof value === 'object' && value !== null ? Object.keys(value) : [];
}

describe('the manifest of @kapsle/unipi', () => {
  it('[04 §3] contributes the driver `onboard`', () => {
    expect(manifest).toHaveProperty(
      'kapsle.contributes',
      expect.arrayContaining([
        expect.objectContaining({ kind: 'driver', id: 'onboard', export: 'onboardPlugin' }),
      ]),
    );
  });

  // 04 §9.3: a generation that holds one is refused, so no `peerDependencies` of them either.
  it('[04 §3] takes no `kapsle` or `@kapsle/*` in a block that installs them', () => {
    const installed = ['dependencies', 'peerDependencies', 'optionalDependencies'].flatMap(names);

    expect(installed.filter((name) => /^(kapsle$|@kapsle\/)/.test(name))).toEqual([]);
  });
});
