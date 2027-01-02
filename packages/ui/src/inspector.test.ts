import { Values } from '@kapsle/module-sdk';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { PluginList } from './plugin-list.js';
import {
  createInspectorFixture,
  FILES,
  META,
  type InspectorFixture,
  type PluginFixture,
} from './testing/inspector-fixtures.js';

/** Not configured; removed at the end of the test. */
async function created(...plugins: readonly PluginFixture[]): Promise<InspectorFixture> {
  const inspector = await createInspectorFixture(plugins);
  onTestFinished(inspector.remove);
  return inspector;
}

async function configured(...plugins: readonly PluginFixture[]): Promise<InspectorFixture> {
  const inspector = await created(...plugins);
  await inspector.extension.configure?.();
  return inspector;
}

const listOf = async (...plugins: readonly PluginFixture[]): Promise<PluginList> =>
  (await configured(...plugins)).list();

const ids = (items: readonly { readonly id: string }[]): readonly string[] =>
  items.map(({ id }) => id).sort();

/** The parts of the URL of the plugin's module. */
function urlOf({ plugins }: PluginList, id: string) {
  const url = plugins.find((plugin) => plugin.id === id)?.module ?? '';
  const parts = /^\/ui\/plugins\/(.+)@([^@/-]+)-([^/]+)\/(.+)$/.exec(url);
  if (parts === null) throw new Error(`no module URL of ${id}: '${url}'`);
  const [, name, version, key, path] = parts;
  return { url, name, version, key, path };
}

const view = (id: string, more: Partial<PluginFixture> = {}): PluginFixture => ({
  kind: 'inspector-driver',
  id,
  descriptor: { for: 'dali' },
  ...more,
});

const CONFIG = Values.struct({ inverter: Values.string({}) });
const MENU = { label: { en: 'Solar' }, icon: 'sun' };

const app = (id: string): PluginFixture => ({
  kind: 'inspector-app',
  id,
  descriptor: { app: { instances: 'multi', config: CONFIG, menu: MENU } },
});

describe('the connection', () => {
  it('[34 §3] each one gets `inspector` with the `build` of plugins.json, then the server hello', async () => {
    const inspector = await configured(view('acme.view'));
    const { build } = await inspector.list();

    for (const client of [await inspector.connect(), await inspector.connect()]) {
      expect(client.received).toMatchObject([{ type: 'inspector' }, { type: 'hello' }]);
      expect(client.received[0]).toEqual({ type: 'inspector', build });
    }
  });
});

describe('plugins.json', () => {
  it('[34-02-03 §7] it is built in `configure`, not in `create` or on a request', async () => {
    const inspector = await created(view('acme.view'), app('acme.board'));
    const loads = (): readonly string[] =>
      inspector.registry.loads
        .filter(([kind]) => kind.startsWith('inspector-'))
        .map(([, id]) => id)
        .sort();
    expect(loads()).toEqual([]);

    await inspector.extension.configure?.();
    const loaded = loads();
    expect(loaded).toEqual(['acme.board', 'acme.view']);

    expect(ids((await inspector.list()).plugins)).toEqual(loaded);
    expect(loads()).toEqual(loaded);
  });

  it('[34-02-03 §7] it lists a plugin of each kind, with its target and whole texts', async () => {
    const styles = ['./dist/inspector/entry.css', './dist/theme/dark.css'];
    const list = await listOf(
      view('acme.view', {
        descriptor: { for: 'dali', styles },
        files: { ...FILES, 'dist/theme/dark.css': '.dark {}' },
      }),
      app('acme.board'),
      {
        kind: 'inspector-config',
        id: 'acme.editor',
        descriptor: { for: 'auth', forKind: 'ws-extension' },
      },
      { kind: 'inspector-extension', id: 'acme.login', descriptor: { for: 'auth' } },
    );

    const common = (id: string) => ({
      id,
      package: `@acme/${id}`,
      version: '1.4.0',
      meta: META,
      module: urlOf(list, id).url,
    });
    const base = urlOf(list, 'acme.view').url.replace('dist/inspector/entry.js', '');
    expect(list.conflicts).toEqual([]);
    expect(list.plugins).toHaveLength(4);
    expect(list.plugins).toEqual(
      expect.arrayContaining([
        {
          ...common('acme.view'),
          kind: 'inspector-driver',
          for: 'dali',
          styles: [`${base}dist/inspector/entry.css`, `${base}dist/theme/dark.css`],
        },
        {
          ...common('acme.board'),
          kind: 'inspector-app',
          app: { instances: 'multi', config: CONFIG.schema, menu: MENU },
        },
        {
          ...common('acme.editor'),
          kind: 'inspector-config',
          for: 'auth',
          forKind: 'ws-extension',
        },
        { ...common('acme.login'), kind: 'inspector-extension', for: 'auth' },
      ]),
    );
  });

  it('[34-02-03 §7] the URL of a module has the package, its version and a key', async () => {
    expect(urlOf(await listOf(view('acme.view')), 'acme.view')).toMatchObject({
      name: '@acme/acme.view',
      version: '1.4.0',
      path: 'dist/inspector/entry.js',
    });
  });

  it('[34-02-03 §7] a `fixed` app has no config', async () => {
    const { plugins } = await listOf({
      kind: 'inspector-app',
      id: 'acme.fixed',
      descriptor: { app: { instances: 'fixed', menu: { icon: 'sun' } } },
    });

    expect(plugins).toMatchObject([{ id: 'acme.fixed' }]);
    expect(plugins[0]).toHaveProperty('app', { instances: 'fixed', menu: { icon: 'sun' } });
  });

  it('[34-02-03 §12] a plugin that does not resolve is absent, the others stay', async () => {
    const { plugins, conflicts } = await listOf(
      view('acme.broken', { fails: true }),
      app('acme.board'),
    );

    expect(ids(plugins)).toEqual(['acme.board']);
    expect(conflicts).toEqual([]);
  });

  it('[34-02-03 §11] a plugin without its `module` directory is listed, its file is 404', async () => {
    const inspector = await configured(
      view('acme.empty', { files: { 'dist/plugin.js': '' } }),
      app('acme.board'),
    );
    const list = await inspector.list();

    expect(ids(list.plugins)).toEqual(['acme.board', 'acme.empty']);
    expect((await inspector.get(urlOf(list, 'acme.empty').url)).status).toBe(404);
    expect((await inspector.get(urlOf(list, 'acme.board').url)).status).toBe(200);
  });
});

describe('two plugins for one target', () => {
  const builtin = (id: string, more: Partial<PluginFixture> = {}): PluginFixture =>
    view(id, { root: 'builtin', package: `@kapsle/${id}`, ...more });

  /** All that was logged, as one text. */
  const logged = ({ log }: InspectorFixture): string =>
    log.entries
      .map(({ msg, fields, err }) => JSON.stringify([msg, fields, String(err)]))
      .join('\n');

  it('[34-02-03 §12] none of a built-in package: both are in `conflicts`, none is used', async () => {
    const { plugins, conflicts } = await listOf(view('acme.one'), view('acme.two'));

    expect(plugins).toEqual([]);
    expect(conflicts).toHaveLength(2);
    expect(conflicts).toEqual(
      expect.arrayContaining(
        ['acme.one', 'acme.two'].map((id) => ({
          kind: 'inspector-driver',
          for: 'dali',
          id,
          package: `@acme/${id}`,
        })),
      ),
    );
  });

  it('[34-02-03 §7] a conflict of two inspector-configs has the `forKind`', async () => {
    const editor = (id: string): PluginFixture => ({
      kind: 'inspector-config',
      id,
      descriptor: { for: 'auth', forKind: 'driver' },
    });
    const { conflicts } = await listOf(editor('acme.one'), editor('acme.two'));

    expect(ids(conflicts)).toEqual(['acme.one', 'acme.two']);
    for (const conflict of conflicts) {
      expect(conflict).toMatchObject({ kind: 'inspector-config', for: 'auth', forKind: 'driver' });
    }
  });

  it('[34-02-03 §12] the log names the target and every plugin for it', async () => {
    const without = logged(await configured(view('acme.one')));
    expect(without).not.toContain('dali');

    const text = logged(await configured(view('acme.one'), view('acme.two'), builtin('own')));
    for (const name of ['dali', 'acme.one', 'acme.two', 'own']) expect(text).toContain(name);
  });

  it('[34-02-03 §12] with one of a built-in package only that one is used', async () => {
    const list = await listOf(view('acme.one'), builtin('own'), view('acme.two'));

    expect(ids(list.plugins)).toEqual(['own']);
    expect(ids(list.conflicts)).toEqual(['acme.one', 'acme.two']);
  });

  it('[34-02-03 §12] one that does not resolve does not count', async () => {
    const list = await listOf(view('acme.one'), view('acme.broken', { fails: true }));

    expect(ids(list.plugins)).toEqual(['acme.one']);
    expect(list.conflicts).toEqual([]);
  });

  it('[34-02-03 §12] two of built-in packages reject `configure`, naming both', async () => {
    const { extension } = await created(builtin('first'), view('acme.one'), builtin('second'));

    const failure = await extension.configure?.().then(
      () => 'fulfilled',
      (error: unknown) => String(error),
    );

    expect(failure).toContain('first');
    expect(failure).toContain('second');
  });

  it('[34-02-03 §7] a `@kapsle/*` package of another root is not built in', async () => {
    const other = view('other', { root: 'system', package: '@kapsle/other' });
    const list = await listOf(other, view('acme.one'));
    expect(list.plugins).toEqual([]);
    expect(ids(list.conflicts)).toEqual(['acme.one', 'other']);

    const withOwn = await listOf(other, builtin('own'));
    expect(ids(withOwn.plugins)).toEqual(['own']);
    expect(ids(withOwn.conflicts)).toEqual(['other']);
  });

  const pairs: readonly (readonly [string, PluginFixture, PluginFixture])[] = [
    [
      '[34-02-03 §12] configs for the driver `auth` and the ws-extension `auth`',
      {
        kind: 'inspector-config',
        id: 'acme.one',
        descriptor: { for: 'auth', forKind: 'driver' },
      },
      {
        kind: 'inspector-config',
        id: 'acme.two',
        descriptor: { for: 'auth', forKind: 'ws-extension' },
      },
    ],
    [
      '[34-02-03 §7] the same `for` under two kinds',
      view('acme.one', { descriptor: { for: 'auth' } }),
      { kind: 'inspector-extension', id: 'acme.two', descriptor: { for: 'auth' } },
    ],
    ['[34-02-03 §7] two apps, which have no target,', app('acme.one'), app('acme.two')],
  ];
  it.each(pairs)('%s are no conflict', async (_title, one, two) => {
    const list = await listOf(one, two);

    expect(ids(list.plugins)).toEqual(['acme.one', 'acme.two']);
    expect(list.conflicts).toEqual([]);
  });

  it('[34-02-03 §3] `*` is a target like any other: the built-in one is used', async () => {
    const any = { descriptor: { for: '*' } };
    const list = await listOf(view('acme.any', any), builtin('generic', any), view('acme.dali'));

    expect(ids(list.plugins)).toEqual(['acme.dali', 'generic']);
    expect(list.conflicts).toMatchObject([{ id: 'acme.any', for: '*' }]);
  });
});

describe('an inspector-extension and the list of the api', () => {
  const WITHOUT = ['public', 'inspector'];
  const WITH = ['public', 'l10n', 'inspector'];

  /** Configured in an api with these extensions. */
  const inApi = async (
    extensions: readonly string[],
    ...plugins: readonly PluginFixture[]
  ): Promise<InspectorFixture> => {
    const inspector = await createInspectorFixture(plugins, {}, extensions);
    onTestFinished(inspector.remove);
    await inspector.extension.configure?.();
    return inspector;
  };
  const listIn = async (
    extensions: readonly string[],
    ...plugins: readonly PluginFixture[]
  ): Promise<PluginList> => (await inApi(extensions, ...plugins)).list();

  const extension = (id: string, more: Partial<PluginFixture> = {}): PluginFixture => ({
    kind: 'inspector-extension',
    id,
    descriptor: { for: 'l10n' },
    ...more,
  });
  const builtin = (id: string): PluginFixture =>
    extension(id, { root: 'builtin', package: `@kapsle/${id}` });

  it('[34-02-03 §12] with its ws-extension in the list it is in `plugins`', async () => {
    const list = await listIn(WITH, extension('acme.language'));

    expect(list.plugins).toMatchObject([
      { kind: 'inspector-extension', id: 'acme.language', for: 'l10n' },
    ]);
    expect(list.conflicts).toEqual([]);
  });

  it.each([
    { title: 'one', plugins: [extension('acme.one')] },
    { title: 'two', plugins: [extension('acme.one'), extension('acme.two')] },
  ])('[34-02-03 §12] without its ws-extension it is in neither: $title', async ({ plugins }) => {
    const list = await listIn(WITHOUT, ...plugins, view('acme.view'));

    expect(ids(list.plugins)).toEqual(['acme.view']);
    expect(list.conflicts).toEqual([]);
  });

  it('[34-02-03 §7] with its ws-extension in the list, two are both in `conflicts`', async () => {
    const list = await listIn(WITH, extension('acme.one'), extension('acme.two'));

    expect(list.plugins).toEqual([]);
    expect(ids(list.conflicts)).toEqual(['acme.one', 'acme.two']);
  });

  it('[34-02-03 §7] two of built-in packages reject `configure` only with it in the list', async () => {
    const two = [builtin('first'), builtin('second')];
    await expect(inApi(WITH, ...two)).rejects.toThrow('first');

    const list = await listIn(WITHOUT, ...two);

    expect(list.plugins).toEqual([]);
    expect(list.conflicts).toEqual([]);
  });

  it.each([
    { title: 'one', plugins: [extension('acme.one')] },
    { title: 'two', plugins: [extension('acme.one'), extension('acme.two')] },
  ])('[34-02-03 §7] left out is no failure in the log: $title', async ({ plugins }) => {
    const inspector = await inApi(WITHOUT, ...plugins);

    expect((await inspector.list()).plugins).toEqual([]);
    const failures = inspector.log.entries.filter(({ level }) =>
      ['warn', 'error', 'fatal'].includes(level),
    );
    expect(failures).toEqual([]);
  });

  it('[34-02-03 §7] each one follows its own ws-extension', async () => {
    const plugins = [
      extension('acme.language'),
      extension('acme.login', { descriptor: { for: 'auth' } }),
    ];

    expect(ids((await listIn(['inspector'], ...plugins)).plugins)).toEqual([]);
    expect(ids((await listIn(['l10n', 'inspector'], ...plugins)).plugins)).toEqual([
      'acme.language',
    ]);
  });

  const others: readonly (readonly [string, PluginFixture])[] = [
    [
      '[34-02-03 §12] an inspector-config for the ws-extension',
      {
        kind: 'inspector-config',
        id: 'acme.other',
        descriptor: { for: 'l10n', forKind: 'ws-extension' },
      },
    ],
    [
      '[34-02-03 §7] an inspector-driver with the same `for`',
      view('acme.other', { descriptor: { for: 'l10n' } }),
    ],
  ];
  it.each(others)('%s is in `plugins` with and without it in the list', async (_title, other) => {
    for (const extensions of [WITH, WITHOUT]) {
      const list = await listIn(extensions, other);

      expect(ids(list.plugins), extensions.join()).toEqual(['acme.other']);
      expect(list.conflicts).toEqual([]);
    }
  });

  it('[34-02-03 §7] `build` differs when the list gets its ws-extension', async () => {
    const plugins = [extension('acme.language'), view('acme.view')];

    const before = await listIn(WITHOUT, ...plugins);
    const after = await listIn(WITH, ...plugins);

    expect(after.build).not.toBe(before.build);
  });

  it('[34-02-03 §7] `build` is the same when the list gets one that no plugin is for', async () => {
    const plugins = [extension('acme.language'), view('acme.view')];

    const before = await listIn(WITH, ...plugins);
    const after = await listIn([...WITH, 'acme.ldap'], ...plugins);

    expect(after.build).toBe(before.build);
  });
});

describe('the content key and `build`', () => {
  const ID = 'acme.view';
  const marks = async (...plugins: readonly PluginFixture[]) => {
    const list = await listOf(...plugins);
    return { key: urlOf(list, ID).key, build: list.build };
  };
  const { 'dist/inspector/chunk-a1.js': chunk = '', ...withoutChunk } = FILES;
  const styled = { for: 'dali', styles: ['./dist/theme/dark.css'] };
  const THEME = 'dist/theme/dark.css';

  it('[34-02-03 §12] a changed file at the same version changes both', async () => {
    const before = await marks(view(ID));
    const after = await marks(
      view(ID, { files: { ...FILES, 'dist/inspector/chunk-a1.js': 'export default 2;' } }),
    );

    expect(after.key).not.toBe(before.key);
    expect(after.build).not.toBe(before.build);
  });

  it('[34-02-03 §7] a changed file in a directory of `styles` changes both', async () => {
    const before = await marks(
      view(ID, { descriptor: styled, files: { ...FILES, [THEME]: '.a {}' } }),
    );
    const after = await marks(
      view(ID, { descriptor: styled, files: { ...FILES, [THEME]: '.b {}' } }),
    );

    expect(after.key).not.toBe(before.key);
    expect(after.build).not.toBe(before.build);
  });

  it('[34-02-03 §12] the same files give the same ones, also from another root', async () => {
    const before = await marks(view(ID));

    await expect(marks(view(ID))).resolves.toEqual(before);
    await expect(marks(view(ID, { root: 'system' }))).resolves.toEqual(before);
  });

  it('[34-02-03 §7] a renamed file with the same content changes the key', async () => {
    const before = await marks(view(ID));
    const after = await marks(
      view(ID, { files: { ...withoutChunk, 'dist/inspector/chunk-b2.js': chunk } }),
    );

    expect(after.key).not.toBe(before.key);
  });

  it('[34-02-03 §7] a file outside the served directories changes neither', async () => {
    const before = await marks(view(ID));
    const after = await marks(
      view(ID, { files: { ...FILES, 'dist/plugin.js': 'export const plugin = 2;', 'a.txt': '' } }),
    );

    expect(after).toEqual(before);
  });

  it('[34-02-03 §7] a plugin added or removed changes `build`', async () => {
    const one = await marks(view(ID));
    const two = await marks(view(ID), app('acme.board'));

    expect(two.build).not.toBe(one.build);
    expect(two.key).toBe(one.key);
  });

  it('[34-02-03 §12] a plugin added to `conflicts` changes `build`', async () => {
    const before = await listOf(view('acme.one'), view('acme.two'));
    const after = await listOf(view('acme.one'), view('acme.two'), view('acme.three'));

    expect(after.plugins).toEqual(before.plugins);
    expect(after.build).not.toBe(before.build);
  });
});
