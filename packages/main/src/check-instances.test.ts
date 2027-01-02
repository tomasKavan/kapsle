import {
  createPluginRegistry,
  Values,
  type Configurable,
  type NestedPlugin,
  type Value,
  type ValueType,
} from '@kapsle/module-sdk';
import { FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { assemblePlugins } from './assemble-plugins.js';
import * as entry from './index.js';
import { causes, fixture, fixturePair } from './testing/config-fixtures.js';
import {
  checkContents,
  checkFiles,
  checkValues,
  installModules,
  moduleRegistry,
  passed,
} from './testing/module-fixtures.js';
import { createPluginRootFixture } from './testing/plugin-root-fixtures.js';

const ok = (more: Readonly<Record<string, Value>> = {}) => ({
  type: 'module-ok',
  name: 'x',
  ...more,
});
const nested = (more: Readonly<Record<string, Value>>) => ({ type: 'module-nested', ...more });
const part = (config: Value = {}) => ({ use: 'linking-part', config });

/** The check of one static driver `A`. */
const checkDriver = (driver: Value) => checkValues({ drivers: { A: driver } });
const issuesOfDriver = async (driver: Value) => causes((await checkDriver(driver)).result.issues);

const ids = (entries: Readonly<Record<string, unknown>>) => Object.keys(entries).sort();
const rule = (path: readonly (string | number)[], name: string) => ({
  path,
  code: 'rule',
  rule: name,
});

const fileCheck = (name: string) =>
  checkFiles({ staticFile: fixture(name), dynamicFile: fixture('missing.yaml') });

describe('checkInstances: the module of a `type`', () => {
  it('[02 §10.3] `module-ok` resolves as kind driver under `drivers:` and kind api under `apis:`', async () => {
    const registry = await moduleRegistry();

    const checked = passed(
      await checkContents(
        {
          staticContent: {
            drivers: { A: ok({ run: 'child_process', resource: 'tcp:1', peers: ['kv'] }) },
            apis: { ws: ok({ drivers: ['*', 'main'] }) },
          },
          dynamic: { state: 'off' },
        },
        registry,
      ),
    );

    expect(checked.issues).toEqual([]);
    expect(checked.leftOutDrivers).toEqual([]);
    expect(ids(checked.drivers)).toEqual(['A', 'kv']);
    expect(ids(checked.apis)).toEqual(['ws']);
    const driver = checked.drivers['A'];
    expect(driver).toMatchObject({
      type: 'module-ok',
      run: 'child_process',
      source: 'static',
      body: { name: 'x', resource: 'tcp:1', peers: ['kv'] },
      config: { name: 'x', port: 502, resource: 'tcp:1', peers: ['kv'] },
      drivers: [],
      declaredLinks: ['kv'],
      resources: ['tcp:1'],
    });
    expect(driver?.module).toBe(await registry.resolve('driver', 'module-ok'));
    expect(checked.apis['ws']?.module).toBe(await registry.resolve('api', 'module-ok'));
    expect(checked.apis['ws']?.drivers).toEqual(['*', 'main']);
    expect(checked.drivers['kv']).toMatchObject({ type: 'kv-store', source: 'builtin' });
  });

  it('[02 §10.3] `checkInstances` is exported by the package', () => {
    expect(entry.checkInstances).toBeTypeOf('function');
  });

  const unusable = [
    ['module-gone', 'unknown-type'],
    ['module-load-fails', 'load-failed'],
    ['module-bad-shape', 'load-failed'],
  ] as const;

  describe.each(unusable)('`type: %s`', (type, name) => {
    it.each(['drivers', 'apis'])(
      `[02 §10.3] in a static entry of \`%s:\` is fatal: ${name}`,
      async (section) => {
        const { result } = await checkValues({ [section]: { A: { type } } });

        expect(result.ok).toBe(false);
        expect(causes(result.issues)).toEqual([rule([section, 'A', 'type'], name)]);
      },
    );

    it(`[02 §10.3] in a dynamic entry leaves it out: ${name}`, async () => {
      const checked = passed(
        await checkValues({}, { drivers: { A: { type } }, apis: { B: { type } } }),
      );

      expect(causes(checked.issues)).toEqual([
        rule(['apis', 'B', 'type'], name),
        rule(['drivers', 'A', 'type'], name),
      ]);
      expect(ids(checked.drivers)).toEqual(['kv']);
      expect(ids(checked.apis)).toEqual([]);
      expect(checked.leftOutDrivers).toEqual(['A']);
    });
  });

  it('[02 §10.3] a type whose package is dropped is unknown-type', async () => {
    const roots = await createPluginRootFixture();
    try {
      const { builtInRoot, systemRoot } = roots.input();
      await installModules(builtInRoot, ['module-host', 'module-kv-store']);
      await installModules(systemRoot, ['module-ok']);
      await roots.writePluginsJson(JSON.stringify({ disabled: ['module-ok'] }));
      const { manifest } = await assemblePlugins(roots.input());

      const { result } = await checkContents(
        { staticContent: { drivers: { A: ok() } }, dynamic: { state: 'off' } },
        createPluginRegistry(manifest, { driver: {}, api: {} }),
      );

      expect(result.ok).toBe(false);
      expect(causes(result.issues)).toEqual([rule(['drivers', 'A', 'type'], 'unknown-type')]);
    } finally {
      await roots.remove();
    }
  });
});

describe('checkInstances: the body', () => {
  it.each([
    ['unknown-type.yaml', rule(['drivers', 'A', 'type'], 'unknown-type')],
    ['module-body-invalid.yaml', { path: ['drivers', 'A', 'name'], code: 'required' }],
    ['module-rule-fails.yaml', rule(['drivers', 'A', 'name'], 'name-forbidden')],
  ])('[02 §10.4] %s is fatal, with its cause', async (name, cause) => {
    const { result } = await fileCheck(name);

    expect(result.ok).toBe(false);
    expect(causes(result.issues)).toEqual([cause]);
  });

  it('[02 §7] the body is checked with binding limits', async () => {
    expect(await issuesOfDriver(ok({ port: 0, colour: 'red' }))).toEqual([
      { path: ['drivers', 'A', 'colour'], code: 'unknown-field' },
      { path: ['drivers', 'A', 'port'], code: 'min' },
    ]);
  });

  it('[02 §7] `type`, `run` and `drivers` are not part of the body', async () => {
    const checked = passed(
      await checkValues({ apis: { ws: ok({ run: 'child_process', drivers: ['main'] }) } }),
    );

    expect(checked.issues).toEqual([]);
    expect(checked.apis['ws']?.body).toEqual({ name: 'x' });
  });

  it('[02 §7] `rules` sees the decoded config', async () => {
    expect(await issuesOfDriver(ok({ name: 'default-port' }))).toEqual([
      rule(['drivers', 'A', 'port'], 'default-port'),
    ]);
  });

  it('[02 §7] a decoded config that holds bytes is accepted', async () => {
    const checked = passed(await checkDriver(ok({ key: 'AQL/' })));

    expect(checked.issues).toEqual([]);
    expect(checked.drivers['A']?.config).toMatchObject({ key: new Uint8Array([1, 2, 255]) });
    expect(Object.isFrozen(checked.drivers['A']?.config)).toBe(true);
  });

  it('[02 §7] `rules` does not run when the body has issues', async () => {
    expect(await issuesOfDriver(ok({ name: 'forbidden', port: 0 }))).toEqual([
      { path: ['drivers', 'A', 'port'], code: 'min' },
    ]);
  });
});

describe('checkInstances: a `Values.plugin` in the body', () => {
  it('[02 §10.3] a valid nested ref is accepted, at any depth', async () => {
    const checked = passed(await checkDriver(nested({ part: part({ child: part() }) })));

    expect(checked.issues).toEqual([]);
    expect(checked.drivers['A']?.body).toEqual({
      part: { use: 'linking-part', config: { child: { use: 'linking-part', config: {} } } },
    });
  });

  it("[02 §10.3] a bad nested `config` is an issue at [<ref path>, 'config', …]", async () => {
    expect(
      await issuesOfDriver(nested({ part: part({ unitId: 0 }), extra: part({ colour: 'red' }) })),
    ).toEqual([
      { path: ['drivers', 'A', 'extra', 'config', 'colour'], code: 'unknown-field' },
      { path: ['drivers', 'A', 'part', 'config', 'unitId'], code: 'min' },
    ]);
  });

  it.each([
    ['gone-part', 'unknown-type'],
    ['broken-part', 'load-failed'],
  ])('[02 §7] a nested `use: %s` is an issue: %s', async (use, name) => {
    expect(await issuesOfDriver(nested({ part: { use } }))).toEqual([
      rule(['drivers', 'A', 'part', 'use'], name),
    ]);
  });

  it("[02 §7] the nested plugin's `rules` run, at the prefixed path", async () => {
    expect(await issuesOfDriver(nested({ part: part({ unitId: 13 }) }))).toEqual([
      rule(['drivers', 'A', 'part', 'config', 'unitId'], 'unit-13'),
    ]);
  });

  it('[02 §7] a ref inside a nested config is checked too', async () => {
    expect(await issuesOfDriver(nested({ part: part({ child: part({ unitId: 13 }) }) }))).toEqual([
      rule(['drivers', 'A', 'part', 'config', 'child', 'config', 'unitId'], 'unit-13'),
    ]);
  });
});

describe('checkInstances: a `Values.plugin` wherever it sits', () => {
  it.each<[string, Readonly<Record<string, Value>>, (string | number)[]]>([
    ['an array', { list: [part(), part({ unitId: 13 })] }, ['list', 1]],
    ['a record', { named: { one: part(), two: part({ unitId: 13 }) } }, ['named', 'two']],
    ['a union', { choice: { mode: 'chosen', part: part({ unitId: 13 }) } }, ['choice', 'part']],
  ])('[04 §8] a ref inside %s is checked, at its own path', async (_, member, at) => {
    expect(await issuesOfDriver(nested({ part: part(), ...member }))).toEqual([
      rule(['drivers', 'A', ...at, 'config', 'unitId'], 'unit-13'),
    ]);
  });

  it('[04 §8] a ref that comes from a `default` is checked too', async () => {
    expect(await issuesOfDriver(nested({ part: part(), choice: { mode: 'preset' } }))).toEqual([
      rule(['drivers', 'A', 'choice', 'part', 'config', 'unitId'], 'unit-13'),
    ]);
  });
});

describe('checkInstances: the nested plugins `rules` gets', () => {
  type Rules = NonNullable<Configurable<unknown>['rules']>;

  /** A plugin, and the `nested` of each call of its `rules`. */
  function recording(config: ValueType<unknown>, rules: Rules = () => [], more: object = {}) {
    const calls: (readonly NestedPlugin[])[] = [];
    const plugin = {
      meta: { label: { en: 'Recording' } },
      config,
      rules: (...args: Parameters<Rules>) => {
        calls.push(args[1]);
        return rules(...args);
      },
      isConfigEqual: () => false,
      createInstance: () => {
        throw new Error('the check creates no instance');
      },
      ...more,
    };
    return { plugin, calls };
  }

  const partRef = () => Values.plugin('part');
  const hostConfig = Values.struct({
    one: Values.optional(partRef()),
    extensions: Values.optional(Values.array(partRef())),
    named: Values.optional(Values.record(partRef())),
    choice: Values.optional(
      Values.union('mode', {
        chosen: Values.struct({ part: partRef() }),
        preset: Values.struct({
          part: Values.plugin('part', { default: { use: 'leaf', config: {} } }),
        }),
      }),
    ),
  });

  const unit13: Rules = (config) =>
    JSON.stringify(config) === '{"unitId":13}'
      ? [{ path: ['unitId'], code: 'rule', rule: 'unit-13', message: { en: 'unit-13' } }]
      : [];

  /** The api `host`; the parts `leaf`, `holder`, which holds a `child`, and `login`, with a role. */
  function world(hostRules?: Rules) {
    const host = recording(hostConfig, hostRules);
    const leaf = recording(Values.struct({ unitId: Values.uint8({ min: 1, default: 1 }) }), unit13);
    const holder = recording(Values.struct({ child: partRef() }));
    const login = recording(Values.struct({}), undefined, { role: 'auth' });
    const registry = new FakePluginRegistry()
      .add('driver', 'kv-store', recording(Values.struct({})).plugin)
      .add('api', 'host', host.plugin)
      .add('part', 'leaf', leaf.plugin)
      .add('part', 'holder', holder.plugin)
      .add('part', 'login', login.plugin);
    const check = (body: Readonly<Record<string, Value>>) =>
      checkContents(
        {
          staticContent: { apis: { ws: { type: 'host', ...body } } },
          dynamic: { state: 'off' },
        },
        registry,
      );
    return { host, leaf, holder, login, check };
  }

  /** The refs of each call, sorted: the design gives them no order. */
  const refs = (calls: readonly (readonly NestedPlugin[])[]) =>
    calls.map((nested) =>
      nested
        .map(({ path, use }) => ({ path, use }))
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    );

  it('[04 §11] one item per nested plugin: its path in the config, `use` and the resolved plugin', async () => {
    const { host, leaf, login, check } = world();

    passed(await check({ extensions: [{ use: 'login' }, { use: 'leaf' }] }));

    expect(refs(host.calls)).toEqual([
      [
        { path: ['extensions', 0], use: 'login' },
        { path: ['extensions', 1], use: 'leaf' },
      ],
    ]);
    const pluginOf = (id: string) => host.calls[0]?.find(({ use }) => use === id)?.plugin;
    expect(pluginOf('login')).toBe(login.plugin);
    expect(pluginOf('leaf')).toBe(leaf.plugin);
  });

  it('[04 §11] a plugin nested deeper is not in the list of the module', async () => {
    const { host, check } = world();

    passed(await check({ one: { use: 'holder', config: { child: { use: 'leaf' } } } }));

    expect(refs(host.calls)).toEqual([[{ path: ['one'], use: 'holder' }]]);
  });

  it('[04 §8] a nested plugin gets those of its own config, with paths that start there', async () => {
    const { holder, leaf, check } = world();

    passed(await check({ one: { use: 'holder', config: { child: { use: 'leaf' } } } }));

    expect(refs(holder.calls)).toEqual([[{ path: ['child'], use: 'leaf' }]]);
    expect(holder.calls[0]?.[0]?.plugin).toBe(leaf.plugin);
  });

  it('[04 §8] refs in a member, an array, a record and a union are all there', async () => {
    const { host, check } = world();

    passed(
      await check({
        one: { use: 'leaf' },
        extensions: [{ use: 'leaf' }],
        named: { first: { use: 'login' } },
        choice: { mode: 'chosen', part: { use: 'login' } },
      }),
    );

    expect(refs(host.calls)).toEqual([
      [
        { path: ['choice', 'part'], use: 'login' },
        { path: ['extensions', 0], use: 'leaf' },
        { path: ['named', 'first'], use: 'login' },
        { path: ['one'], use: 'leaf' },
      ],
    ]);
  });

  it('[04 §8] a ref that comes from a `default` is there', async () => {
    const { host, check } = world();

    passed(await check({ choice: { mode: 'preset' } }));

    expect(refs(host.calls)).toEqual([[{ path: ['choice', 'part'], use: 'leaf' }]]);
  });

  it('[04 §8] one plugin used twice gives two items', async () => {
    const { host, leaf, check } = world();

    passed(await check({ extensions: [{ use: 'leaf' }, { use: 'leaf', config: { unitId: 2 } }] }));

    expect(refs(host.calls)).toEqual([
      [
        { path: ['extensions', 0], use: 'leaf' },
        { path: ['extensions', 1], use: 'leaf' },
      ],
    ]);
    for (const { plugin } of host.calls[0] ?? []) expect(plugin).toBe(leaf.plugin);
  });

  it('[04 §8] a config without a nested plugin gives an empty list', async () => {
    const { host, check } = world();

    passed(await check({}));

    expect(host.calls).toEqual([[]]);
  });

  it("[04 §8] a rule on a member of the plugin gives its issue at the ref's path", async () => {
    const { check } = world((_config, nested) =>
      nested
        .filter(({ plugin }) => 'role' in plugin && plugin.role === 'auth')
        .map(({ path }) => ({ path, code: 'rule', rule: 'no-auth', message: { en: 'no-auth' } })),
    );

    const { result } = await check({ extensions: [{ use: 'leaf' }, { use: 'login' }] });

    expect(result.ok).toBe(false);
    expect(causes(result.issues)).toEqual([rule(['apis', 'ws', 'extensions', 1], 'no-auth')]);
  });

  it.each<[string, Value]>([
    ['an unknown `use`', { use: 'gone' }],
    ['a bad config', { use: 'leaf', config: { unitId: 0 } }],
    ['an issue of its own `rules`', { use: 'leaf', config: { unitId: 13 } }],
  ])('[02 §7] `rules` does not run when a nested plugin has %s', async (_, one) => {
    const { host, check } = world();

    const { result } = await check({ one });

    expect(result.issues).toHaveLength(1);
    expect(host.calls).toEqual([]);
  });
});

describe('checkInstances: dynamic entries', () => {
  it('[02 §10.4] dynamic-entry-invalid: only that entry is left out, with its issues', async () => {
    const checked = passed(await checkFiles(fixturePair('dynamic-entry-invalid')));

    expect(causes(checked.issues)).toEqual([{ path: ['drivers', 'BAD', 'port'], code: 'min' }]);
    expect(ids(checked.drivers)).toEqual(['EXT', 'PLC', 'kv']);
    expect(ids(checked.apis)).toEqual(['extra']);
    expect(checked.leftOutDrivers).toEqual(['BAD']);
  });
});

describe('checkInstances: resources', () => {
  const warningsOf = async (content: Value) => {
    const checked = await checkValues(content);
    expect(passed(checked).issues).toEqual([]);
    return checked.log.entries
      .filter(({ level }) => level === 'warn')
      .map(({ fields: { resource, instances } }) => ({
        resource,
        instances: Array.isArray(instances) ? instances.map(String).sort() : instances,
      }));
  };

  it('[02 §10.3] two instances declaring one resource log one `warn` naming both, and are accepted', async () => {
    const resource = 'serial:/dev/ttyUSB0';

    expect(await warningsOf({ drivers: { A: ok({ resource }), B: ok({ resource }) } })).toEqual([
      { resource, instances: ['A', 'B'] },
    ]);
  });

  it("[02 §10.3] a nested plugin's resource counts as its instance's", async () => {
    const resource = 'tcp:10.0.0.5:502';

    expect(
      await warningsOf({
        drivers: {
          A: ok({ resource }),
          B: nested({ part: part({ child: part({ resource }) }) }),
        },
      }),
    ).toEqual([{ resource, instances: ['A', 'B'] }]);
  });

  it('[02 §9] different strings give no warning', async () => {
    expect(
      await warningsOf({
        drivers: {
          kv: { type: 'kv-store', path: '/data/kv.db' },
          A: ok({ resource: 'file:/data/./kv.db' }),
          B: ok({ resource: 'tcp:10.0.0.5:503' }),
        },
      }),
    ).toEqual([]);
  });
});

describe('checkInstances: a serial line decides the placement', () => {
  const resource = 'serial:/dev/ttyUSB0';
  const message = { en: 'A serial line needs `run: child_process`' };
  const needsProcess = (section: 'drivers' | 'apis', id: string) => ({
    path: [section, id, 'run'],
    code: 'rule',
    rule: 'serial-needs-process',
    message,
  });

  type With = (run: Readonly<Record<string, Value>>) => Readonly<Record<string, Value>>;
  const sources: readonly (readonly [string, With])[] = [
    ['the module', (run) => ok({ resource, ...run })],
    ['a nested plugin', (run) => nested({ part: part({ resource }), ...run })],
    [
      'a plugin nested twice',
      (run) => nested({ part: part({ child: part({ resource }) }), ...run }),
    ],
  ];

  const runOf = async (driver: Value) => {
    const checked = passed(await checkDriver(driver));
    expect(checked.issues).toEqual([]);
    return checked.drivers['A']?.run;
  };

  describe.each(sources)('a `serial:` resource of %s', (_whose, entry) => {
    it('[02 §10.3] with no `run`: `child_process`', async () => {
      expect(await runOf(entry({}))).toBe('child_process');
    });

    it('[02 §10.3] with `run: child_process`: `child_process`', async () => {
      expect(await runOf(entry({ run: 'child_process' }))).toBe('child_process');
    });

    it('[02 §10.3] with `run: worker_thread`: the issue at `run`, fatal in a static entry', async () => {
      const { result } = await checkDriver(entry({ run: 'worker_thread' }));

      expect(result.ok).toBe(false);
      expect(result.issues).toEqual([needsProcess('drivers', 'A')]);
    });
  });

  it.each<[string, Readonly<Record<string, Value>>]>([
    ['no resource', {}],
    ['a `tcp:` resource', { resource: 'tcp:10.0.0.5:502' }],
    ['a `file:` resource', { resource: 'file:/var/lib/kapsle/x.db' }],
  ])('[02 §10.3] no serial line, %s: `run` as written, else `worker_thread`', async (_, more) => {
    expect(await runOf(ok(more))).toBe('worker_thread');
    expect(await runOf(ok({ ...more, run: 'worker_thread' }))).toBe('worker_thread');
    expect(await runOf(ok({ ...more, run: 'child_process' }))).toBe('child_process');
  });

  it('[02 §9] a dynamic entry with the issue is left out, the others start', async () => {
    const checked = passed(
      await checkValues({}, { drivers: { A: ok({ resource, run: 'worker_thread' }), B: ok() } }),
    );

    expect(checked.issues).toEqual([needsProcess('drivers', 'A')]);
    expect(ids(checked.drivers)).toEqual(['B', 'kv']);
    expect(checked.leftOutDrivers).toEqual(['A']);
  });

  it('[02 §9] an entry under `apis:` with no `run` is placed in `child_process`', async () => {
    const checked = passed(await checkValues({ apis: { ws: ok({ resource }) } }));

    expect(checked.issues).toEqual([]);
    expect(checked.apis['ws']?.run).toBe('child_process');
  });

  it('[02 §9] an entry under `apis:` with `run: worker_thread` has the issue at its `run`', async () => {
    const { result } = await checkValues({
      apis: { ws: ok({ resource, run: 'worker_thread' }) },
    });

    expect(result.ok).toBe(false);
    expect(result.issues).toEqual([needsProcess('apis', 'ws')]);
  });
});
