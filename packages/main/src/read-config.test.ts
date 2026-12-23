import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readConfig } from './read-config.js';
import {
  causes,
  contentsOf,
  createConfigDir,
  fixture,
  type ConfigDir,
} from './testing/config-fixtures.js';

let dir: ConfigDir;
beforeEach(async () => {
  dir = await createConfigDir();
});
afterEach(() => dir.remove());

describe('readConfig', () => {
  it('[02 §10.4] a static file that does not parse is fatal', async () => {
    const read = await readConfig({
      staticFile: fixture('invalid-yaml.yaml'),
      dynamicFile: dir.files.dynamicFile,
    });

    expect(read.ok).toBe(false);
    expect(causes(read.ok ? [] : read.issues)).toEqual([{ path: ['static'], code: 'type' }]);
  });

  it('[02 §7] a missing dynamic file is an empty one', async () => {
    await dir.writeStatic('main: { dynamicConfig: true }\n');

    const contents = await contentsOf(dir.files);

    expect(contents.dynamic).toEqual({ state: 'read', content: {} });
  });

  it.each([
    ['absent', 'drivers: {}\n'],
    ['false', 'main: { dynamicConfig: false }\ndrivers: {}\n'],
  ])('[02 §7] with dynamicConfig %s the static file is read alone', async (_, text) => {
    await dir.writeStatic(text);
    await dir.writeDynamic('drivers:\n  PLC: { type: onboard }\n');

    const contents = await contentsOf(dir.files);

    expect(contents.dynamic).toEqual({ state: 'off' });
    expect(contents.staticContent).toMatchObject({ drivers: {} });
  });
});
