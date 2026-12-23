import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

import { hwDefinitionKind } from './kinds.js';

const ID = 'modbus/acme/wm-3f';
const META = { label: { en: 'Water meter' } };

const guard = (mod: unknown): unknown => hwDefinitionKind.guard(mod, ID);

/** The guard accepts a good export, so a throw below is about the bad one. */
function expectRejected(mod: unknown): void {
  expect(() => guard({ meta: META, file: 'hw/wm-3f.yaml' })).not.toThrow();
  expect(() => guard(mod)).toThrow();
}

describe('hw-definition kind', () => {
  it('[04 §4] the manifest defines `hw-definition` with `namespaceSegment` 2', async () => {
    const manifest: unknown = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    );

    expect(hwDefinitionKind.kind).toBe('hw-definition');
    expect(manifest).toMatchObject({
      kapsle: {
        defines: [
          {
            kind: 'hw-definition',
            path: './dist/kinds.js',
            export: 'hwDefinitionKind',
            namespaceSegment: 2,
          },
        ],
      },
    });
  });

  it.each(['wm-3f.yaml', 'hw/wm-3f.yaml', './hw/wm-3f.yaml', 'hw/wm..3f.yaml'])(
    '[38 §2] the guard accepts the file `%s` inside the package',
    (file) => {
      expect(guard({ meta: META, file })).toEqual({ meta: META, file });
    },
  );

  it.each(['/etc/wm-3f.yaml', '..', '../wm-3f.yaml', 'hw/../../wm-3f.yaml', 'hw/../wm-3f.yaml'])(
    '[04 §5.1] the guard rejects the file `%s`',
    (file) => {
      expectRejected({ meta: META, file });
    },
  );

  it.each<[string, unknown]>([
    ['undefined', undefined],
    ['null', null],
    ['a string', 'hw/wm-3f.yaml'],
    ['without `file`', { meta: META }],
    ['with a numeric `file`', { meta: META, file: 7 }],
  ])('[04 §5.1] the guard rejects an export that is %s', (_name, mod) => {
    expectRejected(mod);
  });
});
