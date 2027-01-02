# 04 — Plugins

## 1. Scope

How kapsle is extended without changing its own code: packages, the plugins they contribute, the kinds those belong to. How a package declares them, how they are found, checked and loaded, how a plugin sits inside a module's config, and how packages are installed. Each kind's own doc states only its type and its guard (§5.2); everything they share is here.

It assumes 02 (config, startup §5, runner §6) and 06 (values). Not here: what a driver or an api must do (08, 29); the `main` driver's methods that manage packages (03 §2.5).

## 2. Terms

| Term | Means | Example |
|---|---|---|
| **package** | an npm package — what is installed, updated, removed | `@acme/kapsle-wm3f` |
| **plugin** | one entry in a package's `contributes`: a kind, an id, where to load it | driver `acme.wm3f` |
| **kind** | a family of plugins with one shape, defined by one package | `home-template` |
| **owner** | the package that defines a kind — the only code that runs its plugins | `driver-home` for `home-template` |
| **built-in** | a package shipped inside the `kapsle` npm package | `@kapsle/driver-dali` |
| **factory** | what a plugin exports: a function that gets the kit and returns the plugin (§5.1a) | `(kit) => DeviceType` |
| **kit** | the host's runtime helpers, handed to a factory — never imported (§5.1a) | `Values`, `device` |

A built-in plugin differs from any other only in who is to blame when it is broken (§7) and, together with `@kapsle/*` packages, in how it is named (§4).

## 3. The manifest

Every package declares itself in its own `package.json`:

```json
{
  "name": "@acme/kapsle-wm3f",
  "version": "1.4.0",
  "devDependencies": { "kapsle": "^1.2", "@kapsle/home": "^1.2" },
  "kapsle": {
    "manifest": 2,
    "namespaces": ["acme"],
    "requires": { "kapsle": ">=1.2 <2" },
    "contributes": [
      { "kind": "device",        "id": "acme.wm-relay",     "path": "./dist/index.js", "export": "WmRelay" },
      { "kind": "modbus-binder", "id": "acme.wm-relay",     "path": "./dist/index.js", "export": "wmRelayBinder" },
      { "kind": "hw-definition", "id": "modbus/acme/wm-3f", "path": "./dist/defs.js",  "export": "wm3f" },
      { "kind": "home-template", "id": "acme.plug-from-wm", "path": "./dist/home.js",  "export": "PlugFromWm" }
    ]
  }
}
```

A package that owns kinds lists them in `defines`:

```json
{
  "name": "@kapsle/home",
  "kapsle": {
    "manifest": 2,
    "defines": [
      { "kind": "home-template", "path": "./dist/kinds.js", "export": "homeTemplateKind", "keptOutside": true },
      { "kind": "home-bundle",   "path": "./dist/kinds.js", "export": "homeBundleKind",   "keptOutside": true },
      { "kind": "home-rule",     "path": "./dist/kinds.js", "export": "homeRuleKind",     "keptOutside": true }
    ],
    "contributes": [
      { "kind": "driver",        "id": "home",               "path": "./dist/index.js" },
      { "kind": "device",        "id": "home.OnOffLight",    "path": "./dist/types.js", "export": "OnOffLight" },
      { "kind": "home-template", "id": "dimmable-from-dali", "path": "./dist/templates.js", "export": "DimmableFromDali" }
    ]
  }
}
```

| Key | Means |
|---|---|
| `manifest` | the format's version, not the package's. Only `2` is read. |
| `namespaces` | a plugin package's namespaces (§4). Built-ins and `@kapsle/*` packages leave it out. |
| `requires` | package name → semver range. `kapsle` is the release — the version of the `kapsle` package. Any other name is another package, e.g. the owner of a kind this one contributes to (§5.3). |
| `defines` | kinds this package owns: `kind`, `path`, `export` → a `KindDefinition` (§5.1); `namespaceSegment` — where the kind's ids hold their namespace (§4); `keptOutside: true` — as in the `KindDefinition`, here so that the `packages` reading (03 §2.5) needs no import. |
| `contributes` | plugins: `kind`, `id`, `path`, `export`. |

- `path` is relative to the package root and names an ES module of built JavaScript, never source — for every kind (§5.1). `export` defaults to `default`.
- A package without a `kapsle` key is not read further.
- Description, author, license and homepage are the `package.json`'s own fields — not repeated here.
- A plugin package takes `kapsle` and `@kapsle/*` for types only: `devDependencies` and `import type`, never `dependencies` (§5.1a, §9.3). What it needs from the host at runtime comes through its factory's kit.

## 4. Ids and namespaces

An id is unique within its kind. Kinds are separate: a driver `RO` and a device `RO` never collide.

- **The namespace** of an id is the part before its first `.` — `acme.wm-relay` → `acme`. An id without one — `onboard` — is **unprefixed**.
- **A kind may hold it elsewhere.** Its `defines` entry says `namespaceSegment`: the id is split by `/`, segments count from 1, and that segment is the namespace. An id with fewer segments is unprefixed.

  ```json
  // @kapsle/hw-definitions — modbus/acme/wm-3f → acme
  "defines": [{ "kind": "hw-definition", "path": "./dist/kinds.js", "export": "hwDefinitionKind", "namespaceSegment": 2 }]
  ```

- **Built-ins and `@kapsle/*` packages** (`@kapsle/home`, `@kapsle/unipi`, …), from any root, use unprefixed ids and the namespaces below, and list no `namespaces`. A failure of a `@kapsle/*` package that is not built in is still a plugin package's (§7).
- **Reserved** is every namespace in the table below, plus every namespace used by a package in the built-in root. The table is a constant in `module-sdk`.
- **A namespace belongs to the package that defines the kind**, and is the package's name without its `driver-` or `api-` prefix. One package may hold several (`hw-definitions` carries its vendors').

  | Namespace | Package | | Namespace | Package |
  |---|---|---|---|---|
  | `modbus-kit` | `modbus-kit` | | `almanac` | `driver-almanac` |
  | `unipi` | `unipi` | | `ism8i` | `driver-ism8i` |
  | `dali` | `driver-dali` | | `mimb19n` | `driver-mimb19n` |
  | `onewire` | `driver-onewire` | | `heating` | `driver-central-heating` |
  | `system` | `driver-system` | | `rainwater` | `driver-rainwater` |
  | `auth` | `driver-auth` | | `airgenio` | `driver-airgenio` |
  | `home` | `home` | | `dyp`, … | `hw-definitions`, one per vendor of a shipped definition |
  | `sensor` | `driver-kit` | | | |

  `heating` and `sensor` are the names that are not the package's. A new built-in or `@kapsle/*` package adds its row here.
- **Any other plugin package** lists its `namespaces`. Every id it contributes and every kind it defines is in one of them; unprefixed or reserved is refused.
- **One namespace, one such package.** A second package claiming it is refused at install (03 §2.5); found at startup, both are `conflict` (§7).

```yaml
drivers:
  PLC: { type: onboard }       # built-in
  WM:  { type: acme.wm3f }     # plugin
```

## 5. Kinds

### 5.1. `KindDefinition`

```ts
// @kapsle/module-sdk
interface KindDefinition<T, K extends object = {}> {
  readonly kind: string;                          // equals the manifest's defines[].kind
  readonly meta: PluginMeta;                      // the kind itself — "Home template", for grouping in the UI
  readonly nestable?: true;                       // T is Configurable and may sit in a module's config — §8
  readonly keptOutside?: true;                    // data outside config names its plugins (KV) — removing the package leaves them dangling; the Inspector warns (34-04-05 §4.2). Equals the manifest's defines[].keptOutside
  guard(mod: unknown, id: string): T;             // gets what the factory returned; throws on a bad shape or an id disagreement
  metaOf?(p: T): PluginMeta;                      // default: p.meta
  forms?(p: T): Readonly<Record<string, ValueSchema>>;   // describe (§6.2): 'settings', 'options'… — 'config' of a Configurable is added for it
  kit?(plugins: PluginRegistry): K;               // the owner kit of this kind's plugins — §5.1a; built once per process
}

interface PluginMeta {
  readonly label: LocalizedText;                  // 07 §7
  readonly description?: LocalizedText;           // one or two sentences — a list, a picker
  readonly helpMd?: LocalizedText;                // Markdown — 06 §4
  readonly docsUrl?: string;
}

interface Configurable<C> {                       // driver, api, and every nestable kind
  readonly meta: PluginMeta;
  readonly config: ValueType<C>;                  // 06
  rules?(config: C, nested: readonly NestedPlugin[]): readonly Issue[];   // code 'rule' — 06 §5; `nested` — §8
  declaredLinks?(config: C): { readonly drivers: readonly DriverId[] };   // 05 §9
  declaredResources?(config: C): readonly string[];                       // 02 §9
}

interface NestedPlugin {                          // one Values.plugin of the config, resolved — §8
  readonly path: Issue['path'];                   // of the ref: ['extensions', 0]
  readonly use: string;
  readonly plugin: Configurable<unknown>;         // what its factory returned; the kind's owner knows the full type
}
```

**One way to load.** Every plugin is the export of an ES module — a factory (§5.1a) — `import()`ed in the process that asks and called there with the kit. What the kind does with the result is its consumer's business, not the plugin system's. A payload that is not code for this process — a browser module, a data file — is named by what the factory returns, and the consumer reads it:

```ts
// inspector-driver — the factory returns a descriptor; the browser code is a separate file (34 §4.3)
const daliView: InspectorDriverPlugin = () => ({ meta: { label: { en: 'DALI view' } }, for: 'dali', module: './dist/inspector.js' });
export default daliView;

// hw-definition — the factory names the file; the owner reads and parses it
const wm3f: HwDefinitionPlugin = () => ({ meta: { label: { en: 'WM-3F' } }, file: './defs/wm-3f.yaml' });
export default wm3f;
```

- **Safe to import in the daemon.** A module a `path` names never touches browser globals or the Inspector's libraries at import time. The guard cannot check this; the rule stands.
- **A file the export names** is relative to the package root and stays inside it — no absolute path, no `..`. The guard checks the shape; the consumer opens the file (`locate`, §6.2).
- **A helper a plugin needs** — reading a file, say — comes from its kit (§5.1a), never from an import of the host.

- **Every plugin has a `PluginMeta`** — `metaOf(p)`, by default its export's own `meta`. The registry checks `label` after the guard.
- **An export that names its own id** — `DeviceType.kind`, `ModbusKindBinder.kind`, `AssemblyTemplate.kind` — must equal the manifest's `id`. The guard checks it.
- **Guards are duck-typed**, never `instanceof`: a plugin holds no code of the host, only its types.

### 5.1a. Factory and kit

A plugin never imports the host at runtime. It takes types by `import type` and receives everything else — builders, libraries, other plugins — as the argument of its **factory**. Where the host is installed is then no business of a plugin, and a process holds one object per plugin (09 §3.6).

```ts
// @kapsle/module-sdk
type Plugin<T, K extends object = {}> = (kit: CoreKit & K) => T | Promise<T>;

interface CoreKit {
  readonly Values: ValuesApi;          // 06
  readonly plugins: PluginRegistry;    // §6.2 — this process's registry
}

// every owner publishes an alias for its kind, so an author never writes the kit type
type DevicePlugin<F> = Plugin<DeviceType<F>, DeviceKit>;

// kapsle — the `driver` and `api` kits name library types, which module-sdk cannot import
type DriverPlugin<C> = Plugin<ModuleDescriptor<C>, DriverPluginKit>;   // driverKit, modbus, line
type ApiPlugin<C>    = Plugin<ModuleDescriptor<C>, ApiPluginKit>;      // ws
```

- **The kit** is `CoreKit` plus the **owner kit** of the plugin's own kind (`KindDefinition.kit`, §5.1), and nothing from another kind. §5.2 names each. An owner kit holds what only that kind's plugins need:
  - `device`: the endpoint builders `device`, `reading`, `channel`, `method`, `optional`, `polled` (09 §3.3, §3.4).
  - `driver`: one namespace per library a driver builds on — `driverKit` (09), `modbus` (11, 12; its members are in 12 §13), `line` (13).
  - `api` and `ws-extension`: the `ws` namespace of ws-kit (33).
  - the home kinds: `home` (19 §3).
- **A namespace is a library's API**, documented where the library is. Its types come as every other type does, by `import type`.
- **The host passes in the `driver` and `api` namespaces.** Their owner, `module-sdk`, imports no library, so `main` gives every registry it builds a `HostKits` object (§6.2). `kapsle` exports it as `hostKits`. Every other owner builds its own kit (`KindDefinition.kit`, §5.1).

  ```ts
  // @kapsle/module-sdk
  interface HostKits {
    readonly driver: object;   // { driverKit, modbus, line }
    readonly api: object;      // { ws }
  }
  ```

- **The registry calls the factory**: once per plugin, in each process that uses it (§6.2). Nothing else does — a second call makes a second object, and two `DeviceType`s of one kind are fatal (09 §3.6). Code that needs another plugin's object asks the registry: `plugins.resolve('device', kind)`.
- **A factory may be async**, for that very call. Factories waiting on each other fail (§6.2).
- **A kind may add sugar** over the registry: `home.deviceType(kind)` is `plugins.resolve('device', kind)` (19 §3).
- **Types of another plugin package** come from that package, by `import type`, and the package is in `requires` (§3).
- **Built-in packages** are the host itself: they import their sibling libraries directly. They cannot import `kapsle`, so a built-in driver or api types its factory as `Plugin<ModuleDescriptor<C>>`. They still reach another plugin's object only through the registry.
- **Browser modules** are another case: the host reaches them through the import map and `host` (34-02-03 §6). This section is about code the daemon loads.
- **Tests:** `createKit` of `module-sdk` builds the same kit for a plugin's own tests.

  ```ts
  // @kapsle/module-sdk
  function createKit<K extends object = {}>(kind: string, opts?: {
    hostKits?: HostKits;                              // required for 'driver' and 'api'
    plugins?: PluginRegistry;                         // default: an empty registry
    definition?: KindDefinition<unknown, K>;          // required for a kind module-sdk does not own
  }): CoreKit & K;                                    // throws when a required one is missing

  createKit('device');
  createKit('driver', { hostKits });
  createKit('home-template', { definition: homeTemplateKind, plugins });
  ```

One device and the template that uses it:

```ts
// @acme/kapsle-wm3f — device.ts
import type { DevicePlugin } from 'kapsle';

const wmRelay = (({ device, reading, channel, Values }) =>
  device('acme.wm-relay', {
    '@':    channel(Values.bool()),
    energy: reading(Values.struct({ kWh: Values.float32({ unit: 'kWh' }) })),
  })) satisfies DevicePlugin<any>;
export default wmRelay;
export type WmRelay = Awaited<ReturnType<typeof wmRelay>>;   // consumers take this type only

// @acme/kapsle-home-wm — template.ts; its manifest `requires` "@acme/kapsle-wm3f"
import type { HomeTemplatePlugin } from '@kapsle/home';
import type { WmRelay } from '@acme/kapsle-wm3f';

const plugFromWm: HomeTemplatePlugin<…> = async ({ home }) => {
  const Relay = await home.deviceType<WmRelay>('acme.wm-relay');   // the host's object, never a second one
  return { kind: 'acme-home.plug-from-wm', /* roles: { relay: { types: [Relay], … } }, assemble … */ };
};
export default plugFromWm;
```

### 5.2. The catalogue

| Kind | Owner | Nestable | Kit | Resolves to | Doc |
|---|---|---|---|---|---|
| `driver` | `module-sdk` | top level | `driverKit`, `modbus`, `line` | `ModuleDescriptor` | 02 §6, 08 |
| `api` | `module-sdk` | top level | `ws` | `ModuleDescriptor` | 02 §6, 29 |
| `device` | `module-sdk` | — | `device`, `reading`, `channel`, `method`, `optional`, `polled` | `DeviceType` | 09 §3.4, §3.6 |
| `ws-extension` | `ws-kit` | yes | `ws` | `WsExtensionDescriptor` | 33 |
| `modbus-binder` | `modbus-kit` | — | — | `ModbusKindBinder` | 12 §8 |
| `modbus-handshake` | `modbus-kit` | — | — | `ModbusHandshake` | 12 §10 |
| `hw-definition` | `hw-definitions` | — | — | `{ meta, file }` — a hardware definition file, read and parsed by the owner | 38, 15 §8, 16 §4 |
| `dali-controller` | `driver-dali` | yes | — | `DaliControllerFactory` | 18 §3 |
| `home-template` | `driver-home` | — | `home` | `AssemblyTemplate` | 19 §3 |
| `home-bundle` | `driver-home` | — | `home` | `TemplateBundle` | 19 §4 |
| `home-rule` | `driver-home` | — | `home` | `RuleKind` | 20 §2 |
| `inspector-driver` | `ui` | — | — | `InspectorPluginDescriptor` — an Inspector view of one driver type, or of every type without one | 34 §4.1, 34-02-03 §3 |
| `inspector-app` | `ui` | — | — | `InspectorAppDescriptor` — menu, instances, config schema; its module exports an `InspectorAppModule` | 34 §4.2, 34-02-03 §3 |
| `inspector-config` | `ui` | — | — | `InspectorConfigDescriptor` — a config editor for one module type, app or ws-extension | 34 §4.1, 34-02-03 §3 |
| `inspector-extension` | `ui` | — | — | `InspectorPluginDescriptor` — its module exports an `InspectorExtensionModule`, the browser half of a ws-extension | 34 §4.4, 34-02-03 §3 |

A kit column of `—` means the kind's plugins need nothing beyond `CoreKit`. `Values` and `plugins` are in every kit (§5.1a).

`main` owns no kind. It resolves `driver` and `api` like any other consumer (02 §7).

### 5.3. A kind of your own

Any package may define a kind — a plugin package too, inside its own namespace:

```json
// @acme/kapsle-solar
"namespaces": ["acme"],
"defines":     [{ "kind": "acme.inverter-profile", "path": "./dist/kinds.js", "export": "profileKind" }],
"contributes": [{ "kind": "driver", "id": "acme.solar", "path": "./dist/driver.js" }]

// @other/solar-profiles
"namespaces": ["other"],
"requires":    { "kapsle": ">=1.2 <2", "@acme/kapsle-solar": "^2" },
"contributes": [{ "kind": "acme.inverter-profile", "id": "other.fronius-gen24", "path": "./dist/gen24.js" }]
```

- A kind may carry a kit (`KindDefinition.kit`, §5.1a); a package contributing to it gets that kit, built by the owner's code.
- Only the owner's code resolves and runs the kind's plugins — `acme.solar` through `ctx.plugins` (§6.2). `main` and the Inspector only list and describe them.
- A package contributing to a plugin kind names the owner in `requires`: plugin kinds change with their owner's release, not with kapsle's.
- An owner that is not active takes its kind along: the kind's plugins are `unknown-kind`.

## 6. Discovery and loading

### 6.1. Assembly

`module-sdk`'s, run once at startup (02 §7 step 1); `plugin-stage` runs it too (§9.3). Nothing is imported.

1. **Roots**, in order: built-in, system, user (§9.1). In each, the top-level `node_modules` entries, and one level below an `@scope/`.
2. **Read** each `package.json` with a `kapsle` key and check the block's shape.
3. **Skip** a package `plugins.json` disables (§9.2). The same package name in a later root is `conflict`; the earlier root's copy is used, a built-in one too.
4. **Check** each package: namespaces (§4), ids unique within each kind, `requires` met.
5. **Mark** each plugin whose kind no active package defines: `unknown-kind`.

Steps 4–5 repeat until nothing changes: a package that drops out takes its kinds with it, and a package that `requires` it drops out too.

The result is the **manifest** — plain strings, nothing loaded:

```ts
type Manifest = {
  kinds:   ReadonlyMap<string, ManifestEntry & { namespaceSegment?: number; keptOutside?: true }>;    // kind → its KindDefinition
  plugins: ReadonlyMap<string, ReadonlyMap<string, ManifestEntry>>;              // kind → id → where
};
type ManifestEntry = {
  package: string; path: string; export?: string;
  version: string;                                // from the package's `package.json`
  root: string;                                   // the package's directory
};
```

Every process gets the whole manifest at spawn (02 §8): any instance may meet any kind.

### 6.2. `PluginRegistry`

```ts
// @kapsle/module-sdk — one per process, built at spawn from the manifest and HostKits (§5.1a); ctx.plugins (05 §10)
interface PluginRegistry {
  has(kind: string, id: string): boolean;                       // the manifest only — nothing loaded
  list(kind: string): readonly string[];                        // ids, the manifest only
  resolve<T>(kind: string, id: string): Promise<T>;             // memoized per (kind, id)
  describe(kind: string, id: string): Promise<PluginDescription>;
  locate(kind: string, id: string): { package: string; version: string; root: string };   // the manifest only (§6.1); root is for a file the export names (§5.1)
}

interface PluginDescription {
  readonly meta: PluginMeta;
  readonly forms: Readonly<Record<string, ValueSchema>>;        // kind.forms(p), plus 'config' for driver, api and a nestable kind
}
```

```
resolve('home-template', 'acme.plug-from-wm')
  1. the kind's KindDefinition   — loaded from defines, once per kind; `kind` and `keptOutside` equal the entry's; its kit() built once
  2. the plugin's module         — import()
  3. the factory                 — await mod[export](kit); kit = CoreKit + the kind's owner kit (§5.1a)
  4. kind.guard(p, id)           — shape, own id
  5. metaOf(p).label present
  6. every plugin ref in p.config names a nestable kind (§8)
  → T, memoized; a failure is memoized too — no retry until the next start
```

- **Lazy.** An id nobody names is never loaded, so a broken plugin nobody uses costs nothing.
- **A rejection means this plugin cannot be used.** What follows is the caller's: a static instance is fatal and a dynamic one is left out (02 §7); a driver's `configure()` rejects (12, 18); the home driver marks the device `missing` (19 §5.2).
- **Imported and built by the process that uses it.** Each process calls the factories of the plugins it resolves; nothing is shared between processes. `main` imports driver and api modules for the config check (02 §7 step 4); each instance's own worker or child imports its own module; the owner of a kind imports the plugins of that kind; the four inspector kinds are read as descriptors in the ws api's worker. The `main` driver's pre-check of a candidate (03 §2.2) imports in its own worker, limited to 3 s per import.
- **No registration API.** A built-in plugin is in the manifest like any other. Nothing imports a plugin's export and calls it: every object comes from `resolve`, built-in code included, so a process has one object per plugin (§5.1a).
- **A cycle fails.** A factory that waits, directly or through other plugins, on a plugin still being built rejects: every plugin on the cycle is `load-failed`.

## 7. Failure policy and status

| Problem | Built-in package | Plugin package |
|---|---|---|
| `kapsle` block malformed | fatal at startup | `invalid` |
| id outside its namespaces, unprefixed, or in a reserved namespace | cannot happen (§4) | `invalid` |
| namespace claimed by another package | cannot happen (§4) | `conflict` |
| duplicate id within a kind | fatal | `conflict` |
| `requires` not met | fatal | `incompatible` |
| a plugin of a kind no active package defines | fatal | that plugin `unknown-kind` |
| fails to load, its factory throws, or it fails its guard | where it is used (§6.2) | the same |

- **A problem in a built-in package is our bug**: the daemon does not start.
- **The same package in two roots** is never fatal: the later copy is `conflict`. A user install of `@kapsle/driver-dali` does not stop the daemon.
- **A plugin package that drops out never stops the daemon by itself.** What uses it follows 02 §7: a static entry whose `type` is gone is fatal, a dynamic one is left out. So the `main` driver refuses a change that takes away a plugin a static entry uses (`in-use`, 03 §2.5).

```ts
type PackageStatus = 'active' | 'disabled' | 'invalid' | 'conflict' | 'incompatible';
type PluginStatus  = 'unresolved' | 'ok' | 'load-failed' | 'unknown-kind';   // ok / load-failed: as the main driver last resolved it
```

Every status other than `active`, `unresolved` and `ok` carries a `detail` naming the cause.

## 8. A plugin inside a module's config — `Values.plugin`

```ts
// @kapsle/module-sdk — 06 §3
Values.plugin(kind: string, a?: Annotations): ValueType<PluginRef>;
type PluginRef = { readonly use: string; readonly config: Value };   // config defaults to {}
```

```yaml
drivers:
  DALI1:
    type: dali
    ctrl: { use: dali-foxtron-ASCII }                    # 18 §2
    transport: { kind: line, line: { kind: serial, path: /dev/ttyUSB0, baudRate: 19200 } }
apis:
  ws:
    type: ws
    drivers: ['*', main]
    publicUrl: https://byt3.t86.cz:8401
    extensions:                                          # 33
      - { use: auth, config: { idp: auth } }
      - { use: acl,  config: { idp: auth } }
```

- **The schema** is a struct `{ use: string, config: json }` annotated `plugin: { kind }` (06 §2). `Values.plugin` accepts any kind.
- **Only a `nestable` kind.** The registry checks it when it resolves a plugin: a `config` holding a ref to a kind that is not nestable, or that no active package defines, is `load-failed` (§6.2).

  ```ts
  config: Values.struct({ ctrl: Values.plugin('dali-controller') })   // nestable — resolves
  config: Values.struct({ dev:  Values.plugin('device') })            // built, but resolve rejects
  ```
- **`main` checks it like a body**, wherever it sits in a module's config (02 §7 step 4): resolve `use` under `kind`; `checkValue` the `config` against the plugin's `config`, binding; decode; `rules`. Issue paths continue the ref's — `['ctrl', 'config', 'unitId']`. A nested plugin's config may hold `Values.plugin` in turn.
- **Links.** A nested plugin's `declaredLinks` join its module's links (05 §9). An api relays to its clients only its own `drivers:` (29 §3).
- **Resources.** A nested plugin's `declaredResources` join its module's (02 §9).
- **The module gets `{ use, config }`** with `config` still plain data. It resolves `use` through `ctx.plugins` and decodes `config` with that plugin's own value type.
- **Forms.** A picker lists the kind's plugins with their labels (03 §2.3), then shows the chosen plugin's `config` form (`describe`).
- **Rules across nested plugins.** A module's `rules` sees the ref in `config` as plain data, and gets the resolved plugins in `nested`: those of its own config, not the ones nested deeper. So it can check what depends on the chosen plugin — a WS API needs exactly one extension with `role: 'auth'` (33 §7.1).
- **Equality.** The module's `isConfigEqual` sees the ref as plain data. A changed nested config is a changed module config (02 §7.1).

## 9. Packages

### 9.1. Sources

| Source | Root | Installed by | Inspector |
|---|---|---|---|
| `builtin` | `kapsle`'s own `node_modules` (basics/01 §3.2) | the `kapsle` package, by npm or Debian | read-only |
| `system` | `/usr/lib/kapsle/plugins/node_modules` — Debian only | another Debian package, `kapsle-unipi` for one | enable, disable |
| `user` | `<state dir>/plugins/current/node_modules` | the `main` driver (03 §2.5), or `kapsle plugins sync` (§9.5) | managed, unless locked (§9.5) |

A built-in package cannot be disabled.

### 9.2. The user root

```
<state dir>/plugins/          (`/var/lib/kapsle/` as a service — basics/01 §3.2)
  plugins.json         { "disabled": ["@acme/kapsle-wm3f"] }   — system and user packages
  current  → gen-0007/
  previous → gen-0006/
  next     → gen-0008/      staged — becomes current at the next start
  gen-0007/  package.json  package-lock.json  node_modules/…
```

- **A generation** is one npm project; its `dependencies` are the installed user packages. It is built in `.building-NNNN/`, renamed to `gen-NNNN` when complete, and only then is `next` pointed at it, so every `gen-*` and every `next` is whole.
- **`current` is never changed while the daemon runs**: a plugin may still be loaded from it lazily (§6.2). Install, update and remove build the next generation from a copy of `next`, or of `current` when nothing is staged.
- **At startup, before assembly:** with a `next`, it is checked against its `staged.json` (below). Accepted: `previous` := `current`, `current` := `next`, `next` removed. Refused: `next` is removed, `current` and `previous` do not move, and the reason is logged. So a refused generation is never the base of the next install. Promotion takes no lock and never waits.
- **Clean-up**, at every start, after promotion: every `gen-*` that `current`, `previous` and `next` do not point at is deleted. It tries the lock (`tryLock`, §9.3) without waiting; while someone else holds it, this start skips the clean-up, so it never deletes a generation that is being staged. A `.building-*` is left alone and removed when it is older than a day.
- **Rollback** stages `previous` as `next`.
- **`staged.json`** in a staged generation holds each user package as the preview pinned it (03 §2.5). `plugin-stage` writes it, `main` reads it:

  ```json
  { "packages": [{ "name": "@acme/kapsle-wm3f", "version": "1.4.2", "integrity": "sha512-…" }] }
  ```

  The generation is **refused** when the names are not exactly the root `dependencies` of its `package-lock.json`, a `version` or `integrity` differs from the lock's `node_modules/<name>`, or one of the two files is missing or unreadable. Transitive dependencies are not compared. A lock without a root entry has no root `dependencies`: npm leaves it out when the only package is removed and the `package.json` has no `name`. `sync` adds a `spec` to each package (§9.5); this check ignores it.
- **`plugins.json`** is read at assembly; a change takes effect at the next start too. A missing file disables nothing. `enablePackage` and `disablePackage` (03 §2.5) write it, holding the lock (§9.3): the whole file, tmp + fsync + rename. A removal leaves the name in it, so after a `discardStaged` the package is still disabled.
- **A broken `plugins.json`** (does not parse, is not `{ "disabled": string[] }`, or cannot be read) is not fatal: the daemon starts and loads **no** system or user package, so disabled code never runs. Each of them is `disabled`, with a `detail` naming the file. The issue `plugins-json-invalid` is in `main:config` (03 §2.3). A static entry that uses such a package is still fatal (02 §7).

  `enablePackage` and `disablePackage` replace a broken file. The old list is unknown, so the new one starts with every package of the system root, `current`, `next` and `previous`; then the change is applied:

  ```text
  installed: A, B · plugins.json: { "disabled": ["B"      ← does not parse
  enablePackage A  → { "disabled": ["B"] }
  ```

  **Limit:** when the file broke while the daemon runs, and static entries use two of these packages, enabling either one is `in-use` (03 §2.5). The file is then fixed on the machine.
- **`kapsle plugins rollback`** (basics/01 §3.4) stages `previous` as `next` and needs no daemon: stop it, run the command as the daemon's user, start it. Changes made on the machine (a system package, a locked deployment, the CLI) are the admin's responsibility, including keeping the static config in step with them.

### 9.3. Installing

The code that builds and stages a generation is the package `plugin-stage`: the lock file, the `npm` run with its flags and deadline, the checks below, `staged.json`, `plugins.json`, the `next` pointer, and `sync` and `rollback` (§9.5). Three callers use it: the `main` driver (03 §2.5), `kapsle plugins sync` and `kapsle plugins rollback` (both in `main`). The decisions that need the config — `usedBy`, `in-use`, the preview — stay in the `main` driver; promotion of `next` at startup (§9.2) stays in `main`.

```ts
// plugin-stage
function tryLock(pluginsDir: string): { release(): void } | undefined    // undefined: someone else holds it

interface NpmRunner {                                     // the real one spawns `npm`; callers pass it only in tests
  install(spec: string, dir: string, opts: { registry: string; deadlineMs: number }): Promise<{ name: string; version: string; integrity: string; publisher?: string }>
  remove(name: string, dir: string, opts: { registry: string; deadlineMs: number }): Promise<void>   // and the dependencies nobody needs any more
}
```

- **The lock** is an exclusive SQLite transaction (`node:sqlite`, `BEGIN EXCLUSIVE`, no busy timeout) on `<state dir>/plugins/.lock`, held for one whole staging. The OS drops it when its process dies, so a power cut leaves no stale lock. The file stays on disk and is never deleted: its existence means nothing. A caller that waits calls `tryLock` again after a pause, so the event loop is not blocked.

```sh
# run by the main driver in the next generation, as a child process — execFile, never a shell
npm install --omit=dev --ignore-scripts --no-audit --no-fund --no-update-notifier \
    --registry <main.plugins.registry> --cache <state dir>/plugins/.cache -- <spec>
npm uninstall <the same flags> -- <name>                      # remove
npm view <name>@<version> _npmUser.name --json <registry and cache as above>   # publisher, after an install from the registry
```

- **`npm`** is the one that comes with the Node the daemon runs on (basics/01 §3.3.1). The environment is rebuilt: `PATH`, a `HOME` inside the generation, and the user and global `npmrc` files switched off, so a stray `.npmrc` cannot change the registry or add scripts.
- **`<spec>`** is `name@version` from the registry — the exact version the preview showed, checked against its `integrity` (03 §2.5) — an uploaded `.tgz` (03 §2.5), or a `file:` tarball on the PLC (§9.5). A `name` or `version` outside the npm grammar is `bad-source`; the spec always follows `--`.
- **An uploaded `.tgz` is not kept.** It is a file in the `.building-NNNN/` during its own npm run and is deleted after it. Later runs do not need it: the copy of the generation holds the unpacked package in `node_modules`, and its version and `integrity` in the lock.
- **`publisher`** is the npm account that published the version. It is absent for a `.tgz` and when the registry does not name one. A lookup that fails is `npm-failed`, so an absent publisher is never a network error.
- **No install scripts.** Native code comes prebuilt (e.g. `prebuildify`). A package that does not have a build for every machine declares `cpu` and `os` in its `package.json`, and npm refuses it elsewhere. Nothing else looks for a build:

  ```text
  on an arm64 PLC
  "cpu": ["x64"], in the package or in one it depends on   → npm-failed, npm's message names both cpus; nothing staged
  no "cpu", only prebuilds/linux-x64/                      → staged; load-failed where it is used (§7)
  "cpu": ["x64"], in an optional dependency                → left out by npm, staged; load-failed if the plugin cannot load without it
  ```
- **Bounded.** One install at a time (`.lock`, §9.5), at most 5 minutes, then the child is killed and nothing is staged. It runs in the daemon's cgroup (basics/01 §3.5), so its memory counts against `MemoryMax`.
- **The cache** is `<state dir>/plugins/.cache`, emptied after every install, so it never holds flash.
- **No `npm ci`.** A generation is a directory and rollback only moves a pointer, so nothing is installed from a lock again. The lock of a generation is its record (§9.2).
- **No package brings `kapsle` or `@kapsle/*` along.** A plugin uses them for types only (§5.1a), so they are `devDependencies` and never installed. A package is `invalid` when it, or a package it depends on, names one in `dependencies`, `optionalDependencies` or `peerDependencies`. An `@kapsle/*` plugin package installed by name is a package like any other (§4); `kapsle` itself is `invalid`.

  ```text
  install @kapsle/home                                                    → staged
  install @acme/x with "dependencies": { "@kapsle/home": "^1.2" }         → invalid, also when @kapsle/home is installed:
                                                                            npm would keep it after its removal
  install @acme/x with "requires": { "@kapsle/home": ">=1.2 <2" } (§3)    → staged when @kapsle/home is installed
  ```

  A runtime `import` of one that is not installed beside the plugin does not resolve, and the plugin is `load-failed`. One object per plugin is the registry's work, not a shared copy's: a template and the home driver both get a `DeviceType` from `resolve` (09 §3.6).
- **Checked before staging.** After npm, the `main` driver runs assembly (§6.1) over the would-be roots. When the package to install (for `sync`, one of `packages`) would not be `active`, it is refused, and nothing is staged. Another package that drops out with the change does not refuse it by itself (03 §2.5). A package without a `kapsle` key, which assembly does not list, is `invalid` here.
- **The registry** is `main.plugins.registry` (02 §7 step 3), by default `https://registry.npmjs.org`. The `main` driver gets it, `locked`, the roots and the release in `ControlSnapshot.plugins` (03 §2.2). A private registry's credentials: not in v1.

### 9.4. Activation

A staged change takes effect at a daemon restart — the manifest is assembled once, and a loaded module cannot be unloaded. `restartDaemon` (03 §2.4) stops every instance (02 §8) and exits; systemd starts the daemon again (`Restart=always`, basics/01 §3.5), and the SPA reconnects (03 §7).

### 9.5. Provisioned deployments

A fleet set up by automation (Ansible, say) gets a fixed set of user packages, declared in the static config, and the Inspector cannot change it:

```yaml
# /etc/kapsle/config.yaml — written by Ansible
main:
  dynamicConfig: false
  plugins:
    locked: true
    packages:                                                   # npm specs
      '@acme/kapsle-wm3f': 1.4.2
      '@other/solar-profiles': 2.1.0
      '@acme/kapsle-x': file:/opt/pkgs/acme-x-1.0.0.tgz     # offline
```

- **`locked`** freezes the user root and `plugins.json` for the `main` driver: every package write answers `plugins-locked` (03 §2.5). It is independent of `dynamicConfig` — a static config may still leave packages to the Inspector, for home templates and rules, which live in KV, not in config.
- **`packages`** is the user root's whole content. `{}` declares that there are no user packages; only a missing `packages` declares nothing. It needs `locked: true` — without it, the issue `packages-need-lock`, fatal like any static-file issue (02 §7). Exact versions keep every PLC of a fleet identical; a range is allowed.
- **`kapsle plugins sync`** (basics/01 §3.4) builds a generation with exactly `packages` (§9.2, the npm flags and checks of §9.3) and stages it as `next`. It runs as the daemon's user, as every `kapsle` subcommand does; started as root — Ansible's `become` — it switches to that user, so the user root never holds a file the daemon cannot write. The daemon need not run; it never installs anything itself, so a boot never needs the network.
  - It starts from an empty generation, not from a copy. So when one spec changes, another package with a range may get a newer version too.
  - A tarball whose package has another name than its key in `packages` is refused.
  - For `{}` no npm runs; the generation gets the lock npm leaves when the only package is removed (§9.2).
- **Built from `packages`** is one rule, for `sync` and for drift. `sync` writes each spec, as declared, into `staged.json` (§9.2), because npm saves another one (§11); install, update and remove write none:

  ```json
  { "packages": [{ "name": "@acme/kapsle-wm3f", "version": "1.4.2", "integrity": "sha512-…", "spec": "^1.4.0" }] }
  ```

  A generation is built from `packages` when it passes the check of §9.2, has exactly the declared names, each `spec` is the declared text, and the `integrity` of each `file:` package is the sha512 of the file as it is now:

  ```text
  declared                     generation
  ^1.4.2                       spec ^1.4.0, version 1.4.2          → differs
  1.4.2                        version 1.4.2, no spec              → differs: `sync` did not build it
  file:/opt/pkgs/x-1.0.0.tgz   the same spec, but the file has
                               other bytes or cannot be read       → differs
  {}                           no packages, or no generation yet   → the same
  ```
- **`sync` compares with what the daemon will start with**: `next` when one is staged and would be accepted (§9.2), else `current`.

  ```text
  current = A, sync B → staged; sync B again before the restart    → unchanged
  current = A, next = B, the config goes back to A, sync           → staged: A is built again and replaces B
  ```
- **One staging at a time.** `plugins sync`, `plugins rollback` and the `main` driver's package writes and `inspectPackage` (03 §2.5) take the lock (§9.3); a second one waits for it — the `main` driver answers `busy` instead.

```
kapsle plugins sync [--config file] [--update]
  packages read from file — by default the static config
  what the daemon will start with is built from these packages               → prints "unchanged", exit 0
  otherwise → builds and checks a generation, stages it as next              → prints "staged", exit 0
  a package that would not be active, npm fails, `packages` is missing      → the reason, exit 1, nothing staged
  --update: rebuild even when unchanged — picks up newer versions in a range
```

```yaml
# Ansible — packages first, so the config is checked against the plugins it names
- template: { src: config.yaml.j2, dest: /etc/kapsle/config.candidate.yaml }
- command: kapsle plugins sync --config /etc/kapsle/config.candidate.yaml
  register: sync
  changed_when: "'staged' in sync.stdout"
  notify: restart kapsle
- template:
    src: config.yaml.j2
    dest: /etc/kapsle/config.yaml
    validate: kapsle config check %s      # against the staged plugins — basics/01 §3.4
  notify: restart kapsle
```

A config that fails the check is never written, the play fails, and the restart handler does not run: the staged generation waits, unused, for the next run. There `sync` prints `unchanged`, and the restart comes from the task that writes the config.

- **Drift.** At startup, after promotion, a `current` not built from the declared `packages` — a hand change, a sync not run, a tarball that is gone — is the issue `plugins-drift` in `main:config` (03 §2.3), naming the packages that differ; all of them when `staged.json` or the lock cannot be read. Without `packages` there is no drift. It is not fatal; a static entry whose plugin is then missing is (02 §7).

## 10. Security

- **A plugin runs inside the daemon, with its rights.** There is no sandbox and no permission model: installing a package is trusting its author, like installing the daemon itself. This is the design, not a limit of the first release.

  | A plugin can | Because |
  |---|---|
  | read and write every file of the daemon's user, `/var/lib/kapsle` and the secrets file included | same OS user |
  | open any network connection, serve any port | same process rights |
  | send messages to every driver it is linked to, and use any exported function of any loaded package | same process |
  | open a link or a listener the config did not name | nothing stops code in the same process; core itself creates only what the config names (05 §9) |

  Real isolation (an own OS user per instance) is a separate, later decision.
- **Managing packages is `administer` with proof** (03 §2.5, 09 §3.2). A locked deployment (§9.5) leaves it to whoever may write the static config and run `plugins sync` on the PLC.
- **Before an install** the Inspector shows the name, version, publisher and the npm `integrity` (sha512) — `inspectPackage`. Signatures: not in v1.
- **The `@kapsle/` name is trusted, not verified.** An uploaded `.tgz` can claim it, and with it unprefixed and reserved ids (§4). It gains no rights a plugin lacks.
- **Install scripts never run** (§9.3). Plugin text is rendered without raw HTML (06 §4).

## 11. Testing

Tier 1 (unit; `basics/03-Testing.md`) — `module-sdk` and `main`, fixture packages under a fixture root, injected into assembly:

- Shape: a malformed `kapsle` block in a built-in is fatal; in a plugin package, that package is `invalid` and the rest start.
- Namespaces (§4): outside `@kapsle/*`, an unprefixed plugin id and a reserved namespace are `invalid`; a `@kapsle/*` package in a later root is `active` with both, and its other failures do not stop the daemon; two plugin packages with one namespace are both `conflict`; a kind with `namespaceSegment: 2` takes the second segment, and an id with fewer segments is unprefixed.
- Ids: a duplicate within a kind is `conflict`; the same id under two kinds is accepted; the same package in two roots uses the earlier root's, the later copy is `conflict`, and the daemon starts when the earlier one is built in.
- `requires` and cascade: an unmet range is `incompatible`; a disabled owner turns its kind's plugins `unknown-kind` and its dependants `incompatible`.
- Laziness: assembly imports nothing (a fixture's load counter stays 0); `resolve` twice loads once; a failed `resolve` is not retried.
- `resolve` order: a plugin without `meta.label` is rejected; an export whose own id differs from the manifest's is rejected; so is every plugin of a kind whose `keptOutside` differs from its `defines` entry; a file an export names outside its package (absolute, `..`) is rejected by the guard; `locate` gives the package's version and root without importing.
- Kit (§5.1a): a factory gets `CoreKit` plus the owner kit of its own kind and nothing of another kind; it is called once per plugin in a process; an async factory is awaited; factories waiting on each other are `load-failed`; a plugin whose module imports, at runtime, a `@kapsle/*` package not installed beside it is `load-failed`; `createKit` gives a plugin's own tests the same kit, has an empty registry by default, and throws without a required `hostKits` or `definition`.
- `Values.plugin` (§8): any kind builds; resolving a plugin whose `config` refers to a non-nestable or unknown kind is `load-failed`; an unknown `use`, and a nested `config` issue at its prefixed path, are issues of the module's body; nested `declaredLinks` join the module's; a nested ref inside a nested config is checked; `rules` gets each nested plugin of its own config with its path, and none nested deeper.
- Generations (§9.2): a refused `next` (an extra or missing direct dependency, another `version` or `integrity`, no `staged.json` or lock) is removed and deleted, `current` and `previous` stay; a different transitive dependency is accepted, and so is a lock without a root entry when `staged.json` names no package; unused `gen-*` are deleted at every start, with or without a `next`, and kept while the lock is held; a second `tryLock` gets nothing, also from another process, and succeeds once the holder is killed; `plugins rollback` stages `previous` and fails when there is none; a `name` outside the npm grammar is `bad-source`; `next` becomes `current` at start and `previous` is kept; an install never writes into `current`; rollback stages `previous`; an `@kapsle/*` plugin package installed by name is staged; a package that names `kapsle` or `@kapsle/*` in `dependencies` or `peerDependencies`, itself or through a dependency, is `invalid`, also with that package installed; `kapsle`, and a package without a `kapsle` key, are `invalid`; a fixture install script never runs.
- `plugins.json` (§9.2): a missing file disables nothing; a file that does not parse, has another shape or cannot be read loads no system or user package, keeps the built-ins, and gives `plugins-json-invalid`; a write that stops before the rename leaves the old file.
- Provisioned (§9.5), against `FakeNpm` (§11): a `sync` while the `main` driver stages waits for the lock; `plugins sync` stages a generation with exactly `packages`; a second run prints `unchanged` and stages nothing, before and after the restart; a changed spec that the installed version fits, a `file:` tarball with a new sha512, a generation without `spec`, and `--update` stage again; so does a config that goes back to `current` while another generation is staged; with a `next` that would be refused, `current` is compared; `{}` stages a generation without packages that the next start accepts, and is `unchanged` when there is no generation; a missing `packages`, a would-be `conflict` and a tarball with another name than its key exit 1 and stage nothing; `packages` without `locked` is `packages-need-lock`; a `current` that differs from `packages`, by its specs, its lock or a tarball that cannot be read, gives `plugins-drift` and the daemon starts; no `packages` gives no drift.

**Fakes** (`module-sdk/testing`, `basics/03-Testing.md` §1.1.6). `ctx.plugins` for a module under test:

```ts
const plugins = new FakePluginRegistry()
  .add('home-template', 'acme.plug-from-wm', myTemplate)     // the object the factory returns
  .addFailing('device', 'acme.broken', new Error('boom'))    // `resolve` rejects, memoized like the real one
const ctx = fakeContext({ plugins })

await plugins.resolve('home-template', 'acme.plug-from-wm')
expect(plugins.loads).toEqual([['home-template', 'acme.plug-from-wm']])   // loaded once, however often resolved
```

Behavioural, implements `PluginRegistry` (§6.2): `has` and `list` answer from what was added and load nothing; `resolve` is memoized per `(kind, id)`, a failure too; an unknown id rejects; `loads` lists each real load. `describe` and `locate` answer from the optional third argument of `add` (`{ forms, package, version, root }`).

**`FakeNpm`** (`plugin-stage/testing`) stands in for the `npm` run of §9.3 and the registry behind it, for `plugin-stage` itself and for the `main` driver and the CLI that call it.

```ts
class FakeNpm implements NpmRunner {
  publish(pkg: { name: string; version: string; files: Record<string, string>; integrity?: string; publisher?: string }): void   // the registry knows it
  pack(pkg: { name: string; version: string; files: Record<string, string> }): Uint8Array   // a tarball for this fake: upload the bytes, or write them to a file
  fail(kind: 'npm-failed' | 'timeout', times = 1): void                 // the next installs or removals fail so
  readonly runs: readonly { op: 'install' | 'remove'; spec: string; dir: string; registry: string }[]   // `spec` of a removal is the name
}
```

Behavioural. It keeps `dir` as npm does, as far as `plugin-stage` and `main` read it:

```ts
npm.publish({ name: 'crc', version: '4.3.2', files: {} })
npm.publish({ name: '@acme/x', version: '1.4.2', files: { 'package.json': '{ "dependencies": { "crc": "^4" }, "kapsle": { … } }' } })
await npm.install('@acme/x@^1.0.0', dir, opts)
// node_modules/@acme/x/, node_modules/crc/
// package.json       { "dependencies": { "@acme/x": "^1.4.2" } }     what npm saves, not the spec
// package-lock.json  { "packages": {
//   "": { "dependencies": { "@acme/x": "^1.4.2" } },
//   "node_modules/@acme/x": { "version": "1.4.2", "integrity": "sha512-…", "dependencies": { "crc": "^4" } },
//   "node_modules/crc":     { "version": "4.3.2", "integrity": "sha512-…" } } }
```

- **Source:** `name@` with an exact version, a range (the highest published version in it) or `latest` (the last one published); or the path or `file:` of a file with the bytes of `pack`. The `integrity` of such a file is the sha512 of its bytes; it has no `publisher`. Anything else is `npm-failed`.
- **Dependencies** are the three lists of the `package.json` in `files`; the lock holds them too. `dependencies` and `peerDependencies` are installed from what is published, and one that is not there is `npm-failed`; an optional one is then left out. Each dependency is there once, in a version that fits every range: the installed one, else the highest. When none fits, it is `npm-failed`; npm would nest a second copy.
- **A removal** also drops the dependencies nobody needs any more. After the only package, the lock has no root entry (§9.2).
- **Checking `integrity`** against the preview is the caller's job (03 §2.5), not the fake's.

**Contracts**

- `pluginRegistryContract(make)`: the manifest-only reads, memoized `resolve`, memoized failure, unknown id. Runs against `FakePluginRegistry` and against a registry assembled from fixture packages (the cases above). Both Tier 1.
- `npmRunnerContract(make)`: an install by exact version, range, `latest` and tarball; `package.json` and the lock after an install, an update, a removal and the removal of the only package; a shared dependency stays and an unneeded one goes; a missing optional dependency is left out; an unknown package is `npm-failed`. Runs against `FakeNpm` (Tier 1) and against the real `npm` with a registry inside the test (Tier 2).

**Tier 2/3 (E2E)** — cases that join modules or touch a transport:

- Provisioned (§9.5): a `plugins sync` started as root writes files the daemon's user owns.
- `NpmRunner` with the real `npm` (§9.3): a package installed from a `.tgz` that is then deleted stays installed through the install and the removal of another one, each in a copy with an empty cache; a removal also drops the dependencies only that package had.

## 12. Open

- **Generation size and install cost on the PLC** — disk per generation, `npm` memory and time, flash writes — are measured with the hardware baseline (#45). The unit's `MemoryMax` and `MemoryHigh` (basics/01 §3.5) wait for the same numbers.
- **Counting usage outside config** — which devices or rules use a plugin — is not designed. Deferred: the Inspector only warns, by `keptOutside` (34-04-05 §4.2).
