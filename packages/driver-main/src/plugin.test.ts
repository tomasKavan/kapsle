import { describe, expect, it } from 'vitest';

import { mainPlugin } from './index.js';
import {
  contributions,
  describePlugin,
  deviceRegistry,
  exported,
  member,
} from './testing/main-fixtures.js';

describe('the built-in plugin', () => {
  it('[03 §2.1] the manifest contributes the driver main, and its export is that driver', async () => {
    const drivers = contributions().filter((entry) => member(entry, 'kind') === 'driver');

    expect(drivers).toEqual([
      { kind: 'driver', id: 'main', path: './dist/index.js', export: 'mainPlugin' },
    ]);
    expect(await exported(drivers[0])).toBe(mainPlugin);
    const descriptor = await describePlugin(await deviceRegistry());
    expect(descriptor.meta.label).toEqual({ en: 'Main' });
  });
});
