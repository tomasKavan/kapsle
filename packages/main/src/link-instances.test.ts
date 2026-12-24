import type { Value } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import * as entry from './index.js';
import type { LinkedInstance } from './link-instances.js';
import { causes, fixture, fixturePair } from './testing/config-fixtures.js';
import { checkFiles, checkValues, linked, linksOf } from './testing/module-fixtures.js';

const ok = (more: Readonly<Record<string, Value>> = {}) => ({
  type: 'module-ok',
  name: 'x',
  ...more,
});
/** A driver that declares links to `peers`. */
const to = (...peers: string[]) => ok({ peers });
const api = (...drivers: string[]) => ok({ drivers });

const ids = (entries: Readonly<Record<string, unknown>>) => Object.keys(entries).sort();
const linksIn = (entries: Readonly<Record<string, LinkedInstance>>, id: string) =>
  entries[id]?.links.map(String).sort();
const rule = (section: string, id: string, name: string) => ({
  path: [section, id],
  code: 'rule',
  rule: name,
});

const link = async (staticContent: Value, dynamicContent?: Value) =>
  linked(await checkValues(staticContent, dynamicContent));

const fatal = async (staticContent: Value, dynamicContent?: Value) => {
  const result = linksOf(await checkValues(staticContent, dynamicContent));
  expect(result.ok).toBe(false);
  return causes(result.issues);
};

describe('linkInstances: the links', () => {
  it("[02 §7] a driver's `declaredLinks`, from its decoded config, are its links", async () => {
    const result = await link({ drivers: { A: to('B'), B: ok() } });

    expect(result.issues).toEqual([]);
    expect(linksIn(result.drivers, 'A')).toEqual(['B', 'kv']);
    expect(linksIn(result.drivers, 'B')).toEqual(['kv']);
  });

  it("[02 §10.3] a nested plugin's `declaredLinks` are in the instance's links", async () => {
    const part = (config: Value) => ({ use: 'linking-part', config });

    const result = await link({
      drivers: {
        A: {
          type: 'module-nested',
          peers: ['B'],
          part: part({ peer: 'C', child: part({ peer: 'D' }) }),
          extra: part({ peer: 'B' }),
        },
        B: ok(),
        C: ok(),
        D: ok(),
      },
    });

    expect(linksIn(result.drivers, 'A')).toEqual(['B', 'C', 'D', 'kv']);
  });

  it("[02 §10.4] star-links: `'*'` is every driver but `main`, `kv` included", async () => {
    const result = linked(await checkFiles(fixturePair('star-links')));

    expect(result.issues).toEqual([]);
    expect(linksIn(result.apis, 'all')).toEqual(['EXT', 'PLC', 'kv']);
  });

  it('[02 §10.4] star-links: `main` is linked only by name, and is a valid target', async () => {
    const result = linked(await checkFiles(fixturePair('star-links')));

    expect(linksIn(result.apis, 'admin')).toEqual(['EXT', 'PLC', 'kv', 'main']);
    expect(linksIn(result.apis, 'named')).toEqual(['kv', 'main']);
  });

  it('[02 §5] every instance but `kv` links `kv`, once also when it names it', async () => {
    const result = await link({
      drivers: { A: to('kv'), B: ok() },
      apis: { silent: ok(), named: api('kv', '*') },
    });

    expect(linksIn(result.drivers, 'A')).toEqual(['kv']);
    expect(linksIn(result.drivers, 'B')).toEqual(['kv']);
    expect(linksIn(result.apis, 'silent')).toEqual(['kv']);
    expect(linksIn(result.apis, 'named')).toEqual(['A', 'B', 'kv']);
  });

  it('[02 §5] the `main` driver links `kv`, and `kv` links nothing', async () => {
    const result = await link({});

    expect(result.mainDriverLinks).toEqual(['kv']);
    expect(linksIn(result.drivers, 'kv')).toEqual([]);
  });

  it('[04 §8] `declaredLinks` of refs in an array, a record and a union count', async () => {
    const part = (peer: string) => ({ use: 'linking-part', config: { peer } });

    const result = await link({
      drivers: {
        A: {
          type: 'module-nested',
          part: { use: 'linking-part' },
          list: [part('B')],
          named: { one: part('C') },
          choice: { mode: 'chosen', part: part('D') },
        },
        B: ok(),
        C: ok(),
        D: ok(),
      },
    });

    expect(linksIn(result.drivers, 'A')).toEqual(['B', 'C', 'D', 'kv']);
  });

  it('[02 §7] `linkInstances` is exported by the package', () => {
    expect(entry.linkInstances).toBeTypeOf('function');
  });
});

describe('linkInstances: an unknown id', () => {
  it('[05 §9] in `drivers:` of a static api is fatal', async () => {
    expect(await fatal({ apis: { ws: api('NOPE') } })).toEqual([
      rule('apis', 'ws', 'unknown-link'),
    ]);
  });

  it("[05 §9] in a static driver's `declaredLinks` is fatal", async () => {
    expect(await fatal({ drivers: { A: to('NOPE') } })).toEqual([
      rule('drivers', 'A', 'unknown-link'),
    ]);
  });

  it('[02 §7] in a dynamic entry leaves that entry out, and no other', async () => {
    const result = await link(
      {},
      {
        drivers: { A: to('NOPE'), B: to('A') },
        apis: { bad: api('NOPE'), good: api('A') },
      },
    );

    expect(causes(result.issues)).toEqual([
      rule('apis', 'bad', 'unknown-link'),
      rule('drivers', 'A', 'unknown-link'),
    ]);
    expect(ids(result.drivers)).toEqual(['B', 'kv']);
    expect(ids(result.apis)).toEqual(['good']);
    expect(linksIn(result.drivers, 'B')).toEqual(['A', 'kv']);
  });
});

describe('linkInstances: a cycle', () => {
  it.each<[string, Value, string[]]>([
    ['two static drivers', { A: to('B'), B: to('A') }, ['A', 'B']],
    ['three static drivers', { A: to('B'), B: to('C'), C: to('A') }, ['A', 'B', 'C']],
    ['a static driver that links itself', { A: to('A') }, ['A']],
  ])('[05 §9] of %s is fatal', async (_, drivers, onIt) => {
    expect(await fatal({ drivers })).toEqual(onIt.map((id) => rule('drivers', id, 'cycle')));
  });

  it('[02 §7] of dynamic drivers leaves out its entries only', async () => {
    const result = await link(
      {},
      { drivers: { A: to('B'), B: to('A'), C: to('A'), D: ok() }, apis: { ws: api('B') } },
    );

    expect(causes(result.issues)).toEqual([
      rule('drivers', 'A', 'cycle'),
      rule('drivers', 'B', 'cycle'),
    ]);
    expect(ids(result.drivers)).toEqual(['C', 'D', 'kv']);
    expect(ids(result.apis)).toEqual(['ws']);
  });
});

describe('linkInstances: a left-out driver', () => {
  it('[02 §10.4] dynamic-link-to-left-out: the linking entry starts, the link stays', async () => {
    const result = linked(await checkFiles(fixturePair('dynamic-link-to-left-out')));

    expect(causes(result.issues)).toEqual([
      { path: ['drivers', 'GONE', 'type'], code: 'rule', rule: 'unknown-type' },
    ]);
    expect(linksIn(result.drivers, 'HOME')).toEqual(['GONE', 'kv']);
    expect(linksIn(result.apis, 'mqtt')).toEqual(['GONE', 'kv']);
  });

  it('[02 §7] the same for a target left out by the head check: no unknown-link', async () => {
    const result = await link(
      {},
      { drivers: { GONE: { run: 'worker_thread' }, A: to('GONE') }, apis: { ws: api('GONE') } },
    );

    expect(causes(result.issues)).toEqual([
      { path: ['drivers', 'GONE', 'type'], code: 'required' },
    ]);
    expect(linksIn(result.drivers, 'A')).toEqual(['GONE', 'kv']);
    expect(linksIn(result.apis, 'ws')).toEqual(['GONE', 'kv']);
  });

  const { staticFile, dynamicFile } = fixturePair('static-links-dynamic');

  it.each([
    ['the dynamic file is missing', fixture('missing.yaml')],
    ['the dynamic file does not parse', fixture('dynamic-unparsable.dynamic.yaml')],
    ['that driver is left out', dynamicFile],
  ])('[02 §10.4] static-links-dynamic: fatal when %s', async (_, file) => {
    const result = linksOf(await checkFiles({ staticFile, dynamicFile: file }));

    expect(result.ok).toBe(false);
    expect(causes(result.issues)).toContainEqual(rule('drivers', 'HOME', 'unknown-link'));
  });

  it("[02 §7] a static api with `'*'` is not fatal when a dynamic driver is left out", async () => {
    const result = await link(
      { apis: { ws: api('*') } },
      { drivers: { GONE: { type: 'module-gone' }, A: ok() } },
    );

    expect(ids(result.apis)).toEqual(['ws']);
    expect(linksIn(result.apis, 'ws')).toEqual(expect.arrayContaining(['A', 'kv']));
  });

  // step 5 leaves these out, where `module-gone` above is left out by step 4
  it.each<[string, Readonly<Record<string, Value>>, string[], string]>([
    ['an unknown link', { BAD: to('NOPE') }, ['BAD'], 'unknown-link'],
    ['a cycle', { BAD: to('BAD2'), BAD2: to('BAD') }, ['BAD', 'BAD2'], 'cycle'],
  ])(
    "[02 §7] a static api with `'*'` is not fatal when %s leaves a dynamic driver out",
    async (_, bad, leftOut, name) => {
      const result = await link({ apis: { ws: api('*') } }, { drivers: { ...bad, A: ok() } });

      expect(causes(result.issues)).toEqual(leftOut.map((id) => rule('drivers', id, name)));
      expect(ids(result.drivers)).toEqual(['A', 'kv']);
      expect(ids(result.apis)).toEqual(['ws']);
      expect(linksIn(result.apis, 'ws')).toEqual(expect.arrayContaining(['A', 'kv']));
    },
  );

  // the design does not say whether `'*'` lists a left-out driver, only that it never blocks
  it.each(['static', 'dynamic'])(
    "[05 §9] `'*'` of a %s api treats drivers left out by step 4 and by step 5 alike",
    async (file) => {
      const apis = { ws: api('*') };
      const drivers = { GONE: { type: 'module-gone' }, BAD: to('NOPE'), A: ok() };

      const result =
        file === 'static' ? await link({ apis }, { drivers }) : await link({}, { drivers, apis });

      const links = linksIn(result.apis, 'ws') ?? [];
      expect(links.includes('BAD')).toBe(links.includes('GONE'));
    },
  );

  it("[02 §10.4] static-links-dynamic: fatal also beside `'*'`, for a step 5 removal", async () => {
    const drivers = { BAD: to('NOPE') };

    expect(await fatal({ apis: { ws: api('*', 'BAD') } }, { drivers })).toEqual([
      rule('apis', 'ws', 'unknown-link'),
      rule('drivers', 'BAD', 'unknown-link'),
    ]);
  });
});
