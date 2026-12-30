import { readFile } from 'node:fs/promises';

import { FakeLineTransport } from '@kapsle/line-kit/testing';
import { FakeClock, FakeLogger } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { foxtronAsciiPlugin, isDaliControllerFactory } from './index.js';
import { foxtronFactory } from './testing/foxtron-fixtures.js';

const ID = 'dali-foxtron-ASCII';

const member = (of: unknown, name: string): unknown =>
  typeof of === 'object' && of !== null ? Reflect.get(of, name) : undefined;

describe('the dali-foxtron-ASCII plugin', () => {
  it('[18 §6] its factory is for a line only, under its id, with an empty config', async () => {
    const factory = await foxtronFactory();

    expect(isDaliControllerFactory(factory, ID)).toBe(true);
    expect(factory.ctrlKind).toBe(ID);
    expect(factory.acceptsTransport).toEqual(['line']);
    expect(factory.config.codec.validate({})).toBe(true);
    expect(factory.config.codec.decode({})).toEqual({});
  });

  it('[18 §6] package.json contributes the dali-controller, naming that export', async () => {
    const json: unknown = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    );
    const contributes = member(member(json, 'kapsle'), 'contributes');
    const entry: unknown = Array.isArray(contributes)
      ? contributes.find((c: unknown) => member(c, 'id') === ID)
      : undefined;
    expect(member(entry, 'kind')).toBe('dali-controller');

    const path = String(member(entry, 'path'));
    expect(path).toMatch(/^\.\/dist\/.+\.js$/);
    // the source of the built file: tests need no build
    const source = path.replace('./dist/', './').replace(/\.js$/, '.ts');
    const loaded: unknown = await import(/* @vite-ignore */ new URL(source, import.meta.url).href);
    expect(member(loaded, String(member(entry, 'export')))).toBe(foxtronAsciiPlugin);
  });

  it('[18 §12] create() returns one controller at busIndex 0, with no queue of its own', async () => {
    const factory = await foxtronFactory();
    const clock = new FakeClock();

    const buses = factory.create(
      new FakeLineTransport({ clock }),
      {},
      { clock, log: new FakeLogger() },
    );

    expect([...buses.keys()]).toEqual([0]);
    expect(buses.get(0)?.queue).toBeUndefined();
  });
});
