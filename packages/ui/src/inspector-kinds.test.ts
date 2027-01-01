import { readFile } from 'node:fs/promises';
import { Values, type KindDefinition } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  inspectorAppKind,
  inspectorConfigKind,
  inspectorDriverKind,
  inspectorExtensionKind,
} from './inspector-kinds.js';

const ID = 'acme.solar';
const META = { label: { en: 'Solar' } };
const MODULE = './dist/inspector/entry.js';
const CSS = './dist/inspector/entry.css';
const MENU = { icon: 'sun' };
const CONFIG = Values.struct({ inverter: Values.string({}) });

type Members = Readonly<Record<string, unknown>>;
interface Case {
  readonly kind: string;
  readonly definition: KindDefinition<unknown>;
  /** A descriptor with the required members only (34-02-03 §3). */
  readonly good: Members;
}

const driver: Case = {
  kind: 'inspector-driver',
  definition: inspectorDriverKind,
  good: { meta: META, for: 'dali', module: MODULE },
};
const app: Case = {
  kind: 'inspector-app',
  definition: inspectorAppKind,
  good: { meta: META, module: MODULE, app: { instances: 'fixed', menu: MENU } },
};
const config: Case = {
  kind: 'inspector-config',
  definition: inspectorConfigKind,
  good: { meta: META, for: 'auth', forKind: 'driver', module: MODULE },
};
const extension: Case = {
  kind: 'inspector-extension',
  definition: inspectorExtensionKind,
  good: { meta: META, for: 'auth', module: MODULE },
};

const ALL = [driver, app, config, extension];
const WITH_FOR = [driver, config, extension];
const WITHOUT_FOR_KIND = [driver, app, extension];

const without = (from: Members, key: string): Members =>
  Object.fromEntries(Object.entries(from).filter(([name]) => name !== key));

function expectAccepted({ definition }: Case, mod: unknown): void {
  expect(definition.guard(mod, ID)).toBe(mod);
}

/** The guard accepts the good descriptor, so a throw below is about the bad one. */
function expectRefused(of: Case, mod: unknown): void {
  expectAccepted(of, of.good);
  expect(() => of.definition.guard(mod, ID)).toThrow();
}

const packageJson = z.object({
  kapsle: z.object({
    defines: z.array(z.object({ kind: z.string(), path: z.string(), export: z.string() })),
  }),
});

describe('the inspector kinds', () => {
  it.each([
    ['inspector-driver', inspectorDriverKind],
    ['inspector-app', inspectorAppKind],
    ['inspector-config', inspectorConfigKind],
    ['inspector-extension', inspectorExtensionKind],
  ])(
    '[04 §3] the manifest defines `%s`; the named export is its KindDefinition',
    async (kind, definition) => {
      const { kapsle } = packageJson.parse(
        JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')),
      );
      const entry = kapsle.defines.find((one) => one.kind === kind);
      expect(entry?.path).toMatch(/^\.\/dist\/.+\.js$/);

      // the source of the built module the entry names
      const source = entry?.path.replace('./dist/', './').replace(/\.js$/, '.ts') ?? '';
      const module = z
        .record(z.string(), z.unknown())
        .parse(await import(new URL(source, import.meta.url).href));

      expect(module[entry?.export ?? '']).toBe(definition);
    },
  );

  it.each(ALL)('[04 §5.1] `$kind` has its name and a label, and is not nestable', (of) => {
    expect(of.definition.kind).toBe(of.kind);
    expect(of.definition.meta.label).toBeDefined();
    expect(of.definition.nestable).toBeUndefined();
  });
});

describe('the guard accepts', () => {
  it.each(ALL)('[34-02-03 §3] a good `$kind`, unchanged, without `styles`', (of) => {
    expectAccepted(of, of.good);
  });

  it.each(ALL)('[34-02-03 §3] a `$kind` with several `styles`', (of) => {
    expectAccepted(of, { ...of.good, styles: [CSS, './dist/inspector/print.css'] });
  });

  it.each(['single', 'multi'])('[34-02-03 §3] a `%s` app with a config', (instances) => {
    expectAccepted(app, { ...app.good, app: { instances, config: CONFIG, menu: MENU } });
  });

  it.each(['driver', 'api', 'inspector-app', 'ws-extension'])(
    '[34-02-03 §3] an inspector-config with `forKind: %s`',
    (forKind) => {
      expectAccepted(config, { ...config.good, forKind });
    },
  );

  it.each(ALL)('[34-02-03 §3] a `$kind` with files one directory below the root', (of) => {
    expectAccepted(of, { ...of.good, module: './dist/entry.js', styles: ['./dist/entry.css'] });
  });

  it.each(ALL)('[07 §7] a `$kind` whose label is a plain string', (of) => {
    expectAccepted(of, { ...of.good, meta: { label: 'Solar' } });
  });
});

describe('the guard refuses', () => {
  describe.each(ALL)('in $kind', (of) => {
    it.each<[string, string]>([
      ['an absolute path', '/opt/solar/entry.js'],
      ['a URL', 'https://cdn.example.com/entry.js'],
      ['a file URL', 'file:///opt/solar/entry.js'],
      ['`..` at the start', '../other/dist/entry.js'],
      ['`..` inside', './dist/../../other/entry.js'],
      ['no `.js` at the end', './dist/inspector/entry.ts'],
      ['a style sheet', CSS],
      ['in the package root', './entry.js'],
      ['in the package root, without `./`', 'entry.js'],
      ['in the package root, with `./` twice', '././entry.js'],
    ])('[34-02-03 §12] a `module` that is %s', (_name, module) => {
      expectRefused(of, { ...of.good, module });
    });

    it.each<[string, string]>([
      ['an absolute path', '/opt/solar/entry.css'],
      ['a URL', 'https://cdn.example.com/entry.css'],
      ['`..` at the start', '../other/dist/entry.css'],
      ['`..` inside', './dist/../../other/entry.css'],
      ['no `.css` at the end', './dist/inspector/entry.scss'],
      ['a script', MODULE],
      ['in the package root', './entry.css'],
      ['in the package root, without `./`', 'entry.css'],
      ['in the package root, with `./` twice', '././entry.css'],
    ])('[34-02-03 §12] a `styles` entry that is %s, as the first and the second', (_name, css) => {
      expectRefused(of, { ...of.good, styles: [css] });
      expectRefused(of, { ...of.good, styles: [CSS, css] });
    });

    it.each<[string, unknown]>([
      ['undefined', undefined],
      ['null', null],
      ['a string', MODULE],
      ['without `meta`', without(of.good, 'meta')],
      ['without `meta.label`', { ...of.good, meta: {} }],
      ['with a label record without `en`', { ...of.good, meta: { label: { cs: 'Panel' } } }],
      ['without `module`', without(of.good, 'module')],
      ['with a `module` that is no string', { ...of.good, module: 1 }],
      ['with `styles` that are no list', { ...of.good, styles: CSS }],
    ])('[04 §5.1] an export that is %s', (_name, mod) => {
      expectRefused(of, mod);
    });

    it('[04 §5.1] with an error that names the kind and the plugin id', () => {
      const guard = (): unknown => of.definition.guard({ ...of.good, module: '/x.js' }, ID);

      expect(guard).toThrow(of.kind);
      expect(guard).toThrow(ID);
    });
  });

  it.each(WITH_FOR)('[34-02-03 §12] a `$kind` without `for`', (of) => {
    expectRefused(of, without(of.good, 'for'));
  });

  it.each(WITH_FOR)('[04 §5.1] a `$kind` with a `for` that is no string', (of) => {
    expectRefused(of, { ...of.good, for: 1 });
  });

  it('[34-02-03 §12] an inspector-app with `for`', () => {
    expectRefused(app, { ...app.good, for: 'dali' });
  });

  it('[34-02-03 §12] an inspector-config without `forKind`', () => {
    expectRefused(config, without(config.good, 'forKind'));
  });

  it.each(['device', 'inspector-driver', '', 1, null])(
    '[34-02-03 §12] an inspector-config with `forKind: %j`',
    (forKind) => {
      expectRefused(config, { ...config.good, forKind });
    },
  );

  it.each(WITHOUT_FOR_KIND)('[34-02-03 §12] a `$kind` with `forKind`', (of) => {
    expectRefused(of, { ...of.good, forKind: 'driver' });
  });

  it('[34-02-03 §12] a `fixed` app with a config', () => {
    expectRefused(app, { ...app.good, app: { instances: 'fixed', config: CONFIG, menu: MENU } });
  });

  it.each(['single', 'multi'])('[34-02-03 §12] a `%s` app without a config', (instances) => {
    expectRefused(app, { ...app.good, app: { instances, menu: MENU } });
  });

  it('[04 §5.1] an inspector-app without `app`', () => {
    expectRefused(app, without(app.good, 'app'));
  });

  it.each<[string, Members]>([
    ['unknown `instances`', { instances: 'many', config: CONFIG, menu: MENU }],
    ['no `instances`', { menu: MENU }],
    ['no `menu`', { instances: 'fixed' }],
    ['no `menu.icon`', { instances: 'fixed', menu: { label: 'Solar' } }],
    ['a string as config', { instances: 'multi', config: 'struct', menu: MENU }],
    ['an empty object as config', { instances: 'multi', config: {}, menu: MENU }],
    [
      'a config without a codec',
      { instances: 'multi', config: { schema: CONFIG.schema }, menu: MENU },
    ],
  ])('[04 §5.1] an inspector-app with %s', (_name, members) => {
    expectRefused(app, { ...app.good, app: members });
  });
});
