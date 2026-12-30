/**
 * Fixture packages with loadable kinds and plugins, for the tests of the plugin
 * registry (04 §11). Not a fake and not exported by `module-sdk/testing`.
 *
 * The modules are JavaScript written to a temp directory. They import nothing of
 * the host; what they did is read from a `LoadLog` shared through `globalThis`.
 */
import { assembleManifest } from '../assemble-manifest.js';
import type { CoreKit } from '../core-kit.js';
import { createPluginRegistry } from '../create-plugin-registry.js';
import type { HostKits } from '../host-kits.js';
import type { PluginRegistry } from '../plugin-registry.js';
import { block, createFixture, type Fixture } from './assembly-fixtures.js';

export interface KindSpec {
  readonly name: string;
  /** JavaScript members of the `KindDefinition`; they replace the default ones. */
  readonly members?: string;
  /** The whole module, instead of the generated definition. */
  readonly source?: string;
  /** The `export` of the `defines` entry; left out: the key is left out. */
  readonly export?: string;
  /** The `path` of the `defines` entry, for a module that is not written. */
  readonly path?: string;
  /** The `keptOutside` of the `defines` entry only; the definition's is set in `members`. */
  readonly keptOutside?: true;
}

export interface PluginSpec {
  readonly kind: string;
  readonly id: string;
  /** JavaScript of the factory, `(kit, log) => …`. Default: an object with a label. */
  readonly factory?: string;
  /** The whole module, instead of the generated one. */
  readonly source?: string;
  readonly export?: string;
  readonly path?: string;
}

/** What the fixture modules did, in order. */
export interface LoadLog {
  /** Module evaluations: a kind name, or `kind id`. */
  readonly imports: string[];
  /** Factory calls, as `kind id`. */
  readonly factories: string[];
  /** By `kind id`: the kit its factory got. */
  readonly kits: Record<string, CoreKit & Readonly<Record<string, unknown>>>;
  /** Kinds whose `kit()` was called. */
  readonly ownerKits: string[];
  /** Each `guard` call of a default definition. */
  readonly guards: { readonly kind: string; readonly id: string; readonly mod: unknown }[];
  /** Resolves once `count` callers wait on it. */
  arrive(count: number): Promise<void>;
}

export interface RegistryFixture {
  readonly registry: PluginRegistry;
  readonly log: LoadLog;
  /** The directory and version of the package that holds the kinds and plugins. */
  readonly root: string;
  readonly package: string;
  readonly version: string;
  readonly remove: () => Promise<void>;
}

/** The host's namespaces, as `main` would give them (04 §5.1a). */
export const hostKits: HostKits = {
  driver: { driverKit: {}, modbus: {}, line: {} },
  api: { ws: {} },
};

const name = '@acme/kapsle-test';
const version = '2.3.4';
const defaultHostKinds: readonly KindSpec[] = [
  { name: 'driver' },
  { name: 'api' },
  { name: 'device' },
];

const head = (key: string): string => `const log = globalThis[${JSON.stringify(key)}];\n`;

const exported = (exportName: string | undefined, value: string): string =>
  exportName === undefined
    ? `export default ${value};\n`
    : `export const ${exportName} = ${value};\n`;

function kindModule(key: string, spec: KindSpec): string {
  const kind = JSON.stringify(spec.name);
  const definition = `{
  kind: ${kind},
  meta: { label: { en: ${kind} } },
  guard(mod, id) {
    log.guards.push({ kind: ${kind}, id, mod });
    if (typeof mod !== 'object' || mod === null) throw new Error('not an object');
    if (mod.kind !== undefined && mod.kind !== id) throw new Error('another id: ' + mod.kind);
    return mod;
  },
  ${spec.members ?? ''}
}`;
  const body = spec.source ?? exported(spec.export, definition);
  return `${head(key)}log.imports.push(${kind});\n${body}`;
}

function pluginModule(key: string, spec: PluginSpec): string {
  const at = JSON.stringify(`${spec.kind} ${spec.id}`);
  const factory = spec.factory ?? `() => ({ meta: { label: { en: ${JSON.stringify(spec.id)} } } })`;
  const wrapped = `(kit) => {
  log.factories.push(${at});
  log.kits[${at}] = kit;
  return (${factory})(kit, log);
}`;
  const body = spec.source ?? exported(spec.export, wrapped);
  return `${head(key)}log.imports.push(${at});\n${body}`;
}

function createLog(): LoadLog {
  let waiting: (() => void)[] = [];
  return {
    imports: [],
    factories: [],
    kits: {},
    ownerKits: [],
    guards: [],
    arrive: (count) =>
      new Promise((resolve) => {
        waiting.push(resolve);
        if (waiting.length < count) return;
        for (const release of waiting) release();
        waiting = [];
      }),
  };
}

const optionalExport = (exportName: string | undefined): { export?: string } =>
  exportName === undefined ? {} : { export: exportName };

async function addPackages(
  fx: Fixture,
  key: string,
  kinds: readonly KindSpec[],
  plugins: readonly PluginSpec[],
  hostKinds: readonly KindSpec[],
): Promise<string> {
  const defines = (specs: readonly KindSpec[]) => ({
    entries: specs.map((spec, i) => ({
      kind: spec.name,
      path: spec.path ?? `./dist/kind-${String(i)}.js`,
      ...optionalExport(spec.export),
      ...(spec.keptOutside === undefined ? {} : { keptOutside: spec.keptOutside }),
    })),
    files: Object.fromEntries(
      specs.flatMap((spec, i) =>
        spec.path === undefined ? [[`dist/kind-${String(i)}.js`, kindModule(key, spec)]] : [],
      ),
    ),
  });

  const host = defines(hostKinds);
  await fx.add('builtin', '@kapsle/module-sdk', {
    kapsle: block({ defines: host.entries }),
    files: host.files,
  });

  const own = defines(kinds);
  const contributes = plugins.map((spec, i) => ({
    kind: spec.kind,
    id: spec.id,
    path: spec.path ?? `./dist/plugin-${String(i)}.js`,
    ...optionalExport(spec.export),
  }));
  const files = Object.fromEntries(
    plugins.flatMap((spec, i) =>
      spec.path === undefined ? [[`dist/plugin-${String(i)}.js`, pluginModule(key, spec)]] : [],
    ),
  );
  return fx.add('user', name, {
    version,
    kapsle: block({ namespaces: ['acme'], defines: own.entries, contributes }),
    files: { ...own.files, ...files },
  });
}

/**
 * Assembles the host and one package of `kinds` and `plugins`, and builds their registry.
 *
 * @param hostKinds the kinds of the `module-sdk` fixture package
 */
export async function createRegistryFixture(
  plugins: readonly PluginSpec[],
  kinds: readonly KindSpec[] = [],
  hostKinds: readonly KindSpec[] = defaultHostKinds,
): Promise<RegistryFixture> {
  const fx = await createFixture();
  const key = `kapsleRegistry:${fx.rootPath('user')}`;
  const log = createLog();
  Reflect.set(globalThis, key, log);
  const remove = async (): Promise<void> => {
    Reflect.deleteProperty(globalThis, key);
    await fx.remove();
  };

  try {
    const root = await addPackages(fx, key, kinds, plugins, hostKinds);
    const { manifest, packages } = await assembleManifest(fx.input());
    const inactive = packages.filter((p) => p.status !== 'active');
    if (inactive.length > 0) throw new Error(`bad fixture: ${JSON.stringify(inactive)}`);
    const registry = createPluginRegistry(manifest, hostKits);
    return { registry, log, root, package: name, version, remove };
  } catch (error) {
    await remove();
    throw error;
  }
}

/** What a resolve rejects with; throws when it fulfils. */
export const rejectionOf = (registry: PluginRegistry, kind: string, id: string): Promise<unknown> =>
  registry.resolve(kind, id).then(
    () => {
      throw new Error(`resolve of ${kind} ${id} fulfilled`);
    },
    (error: unknown) => error,
  );
