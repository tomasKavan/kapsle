# 34-02-03 — Plugins

## 1. Scope

What a plugin author builds against for the four `inspector-*` kinds (34 §4): the descriptor the daemon imports, the browser module the SPA imports, the host context, the build, serving, loading and failures.

It assumes 04 (manifest, `KindDefinition`, `PluginRegistry`) and 34 §2–§5. No wireframe: nothing here is a screen.

The running example is `@acme/kapsle-solar`, an app "Solar board".

## 2. A plugin package

One package, two outputs: a **descriptor** for Node and **browser files**.

```
@acme/kapsle-solar/
  package.json
  src/plugin.ts               → dist/plugin.js          descriptor — imported by the daemon
  src/inspector/entry.ts      → dist/inspector/entry.js browser module — imported by the SPA
  src/inspector/*.vue         → dist/inspector/*-<hash>.js   lazy chunks
                              → dist/inspector/entry.css
  src/inspector/panel.svg     → dist/inspector/panel-<hash>.svg
```

```jsonc
{
  "name": "@acme/kapsle-solar", "version": "1.4.0",
  "devDependencies": { "kapsle": "^1.0", "@kapsle/ui-sdk": "^1.0" },
  "kapsle": {
    "manifest": 2, "namespaces": ["acme"],
    "requires": { "kapsle": ">=1.0 <2", "@kapsle/ui": "^1.0" },
    "contributes": [
      { "kind": "inspector-app", "id": "acme.solar-board", "path": "./dist/plugin.js", "export": "solarBoard" }
    ]
  }
}
```

- `requires @kapsle/ui` is the host API the browser module is built against (§6). Not met → `incompatible` (04 §7).
- A package may contribute plugins of several kinds — a driver and its `inspector-driver`, or `driver-auth`'s driver, ws-extensions and `inspector-extension`.

## 3. Descriptors

Every `inspector-*` plugin resolves to a descriptor. It is safe to import in the daemon (04 §5.1): no browser globals, no Vue, no Nuxt UI. A descriptor is built by a factory (04 §5.1a); the four kinds have no owner kit, so it gets `Values` and `plugins`.

```ts
// @kapsle/ui-sdk/descriptor — Node-safe
interface InspectorPluginDescriptor {
  readonly meta: PluginMeta;                     // 04 §5.1
  readonly for?: string;                         // the target — table below
  readonly module: string;                       // the browser ES module
  readonly styles?: readonly string[];           // CSS files, loaded with the module
}

interface InspectorConfigDescriptor extends InspectorPluginDescriptor {
  readonly forKind: 'driver' | 'api' | 'inspector-app' | 'ws-extension';   // the plugin kind `for` is an id of
}

interface InspectorAppDescriptor extends InspectorPluginDescriptor {
  readonly app: {
    readonly instances: 'fixed' | 'single' | 'multi';
    readonly config?: ValueType;                 // iff not fixed — 06
    readonly menu: {                             // always in the Apps group (34-02-01 §4.1)
      readonly label?: LocalizedText;            // default meta.label; a multi instance shows its own; setLabel at runtime (§5)
      readonly icon: string;                     // a name from the host's icon set (§6.4)
    };
  };
}
```

| Kind | `for` | Descriptor |
|---|---|---|
| `inspector-driver` | a `driverTypeName` (05 §5), or `*` | `InspectorPluginDescriptor` |
| `inspector-app` | — | `InspectorAppDescriptor` |
| `inspector-config` | a module type, an app id or a ws-extension id | `InspectorConfigDescriptor` |
| `inspector-extension` | a ws-extension id | `InspectorPluginDescriptor` |

An id is unique only within its kind (04 §4), so an `inspector-config` names the kind too: `auth` is a driver and a ws-extension, and each may have its own editor.

```ts
{ for: 'auth', forKind: 'driver',       … }      // the entry  drivers.auth = { type: auth }
{ for: 'auth', forKind: 'ws-extension', … }      // the item   extensions: [{ use: auth }]
```

`*` is every driver type without a view of its own. It is the target of the built-in `generic` view, so another plugin with `*` is not used (§7). No driver type is named `*`: a plugin package's ids have a namespace (04 §4).

```ts
{ for: 'dali', … }      // dali1
{ for: '*',    … }      // generic: every driver whose type no used plugin names
```

```ts
// src/plugin.ts
import type { InspectorAppPlugin } from '@kapsle/ui-sdk/descriptor';   // = Plugin<InspectorAppDescriptor>

export const solarBoard: InspectorAppPlugin = ({ Values }) => ({
  meta: { label: { en: 'Solar board', cs: 'Solární panel' }, description: { en: 'Inverter output and alarms' } },
  module: './dist/inspector/entry.js',
  styles: ['./dist/inspector/entry.css'],
  app: {
    instances: 'multi',
    config: Values.struct({
      inverter: Values.string({ label: 'Inverter driver', hint: 'inv1' }),
      peakKw:   Values.float32({ label: 'Peak power', unit: 'kW', default: 10 }),
    }),
    menu: { label: { en: 'Solar' }, icon: 'sun' },
  },
});
```

Each kind has an alias, `Plugin<descriptor>` (04 §5.1a): `InspectorDriverPlugin`, `InspectorAppPlugin`, `InspectorConfigPlugin`, `InspectorExtensionPlugin`.

**The guard** (`ui`'s `KindDefinition`s) refuses:
- `module` or a `styles` entry absolute, with `..`, or not ending in `.js` / `.css`;
- `module` or a `styles` entry directly in the package root, as `./entry.js`: its whole directory is served (§7);
- `for` missing on a kind that needs it, or present on `inspector-app`;
- `forKind` missing on `inspector-config` or not one of its four values, or present on another kind;
- `app.config` present with `fixed`, or absent with `single` / `multi`.

**Why the descriptor carries the menu and the config schema:** the menu is drawn without importing any browser code; `inspector` checks an instance's config with `checkValue` (06 §5), on SET and on read (§10.1); `describe` (04 §6.2) gives the schema the generic config form renders.

## 4. Browser modules

Each kind's module default-exports one shape, typed with `satisfies` against the interface from `@kapsle/ui-sdk`. The SPA checks the shape after `import()`.

```ts
// @kapsle/ui-sdk
interface InspectorAppModule<C = unknown> {
  readonly routes: readonly AppRoute[];                    // vue-router records, paths relative to the app's namespace (§9)
  background?(host: AppHost<C>): void | (() => void);      // at startup; returns cleanup
}
interface InspectorDriverModule {                          // run by the Drivers app, never by the host directly
  readonly routes: readonly AppRoute[];                    // under /ui/apps/drivers/<driverId>/ — '' is the driver's view
  background?(host: DriverHost): void | (() => void);      // once per driver of its type, at startup
}
interface InspectorConfigModule {
  readonly component: () => Promise<VueComponent>;         // props { value, schema, issues, readOnly }; emits 'update:value'
}
interface InspectorExtensionModule {                       // the browser half of a ws-extension (34 §4.4)
  hello?(out: Record<string, Value>): void;                // l10n adds lang
  onControl?(msg: Control, host: ExtensionHost): void;
  onClose?(code: number, host: ExtensionHost): void;       // auth: 4401 → location.assign('/auth/login')
  proof?(req: ProofRequest, host: ExtensionHost): Promise<Proof>;   // auth: passkey, PIN or password (30 §8.2)
  readonly slots?: {
    readonly user?: () => Promise<VueComponent>;           // auth: the user item and its whole menu (34-02-01 §9)
    readonly settings?: readonly SettingItem[];            // l10n: language — in the gear menu
  };
}

interface SettingItem {
  readonly key: string;
  readonly label: LocalizedText;
  readonly type: ValueSchema;                              // 06 — the host draws the control from it
  readonly default: Value;
  apply(value: Value, host: ExtensionHost): void;          // only while the session is open: at startup (§8) and on a change. l10n: 32 §3a
}
// the host keeps each value at settings.<extId>.<key>: user data with an auth extension, localStorage without one
```

```ts
// src/inspector/entry.ts
import type { InspectorAppModule } from '@kapsle/ui-sdk';

export default {
  routes: [
    { path: '',        component: () => import('./Board.vue') },
    { path: 'history', component: () => import('./History.vue') },
  ],
  background(host) {
    let alarm: NotificationHandle | undefined;
    return host.client.subscribe(`${host.instance.config.inverter}:alarm`, (v) => {
      if (v.active && !alarm) alarm = host.notify({ mode: 'sticky', tone: 'error', title: { en: `Inverter alarm ${v.code}` }, to: '' });
      if (!v.active && alarm) { alarm.cancel(); alarm = undefined; }
    });
  },
} satisfies InspectorAppModule;
```

- **A config module never writes** (34 §4.1): it emits a value; Config validates and applies.
- **A driver module** replaces the generic view for its driver type only; it may embed the generic endpoint table (34-03-01) as a component. The Drivers app runs it — routes, `background` and host (§5).

## 5. Host context

What a module reaches of the Inspector. Everything the host owns — main menu, header, notifications, banners, confirm, proof — is reached only here.

```ts
// @kapsle/ui-sdk — useInspector() returns the one for the calling module
interface InspectorHost {
  readonly client: KapsleClient;                                    // the one session — any relayed driver, $introspect, $refs; a view's subscriptions end when it unmounts
  notify(n: NotificationSpec): NotificationHandle;                  // 34-02-01 §8
  confirm(req: ConfirmRequest): Promise<boolean>;                   // 34 §6
  can(address: string, op: 'read' | 'write' | 'call'): boolean;     // may this session do it, as far as the introspection tells — below
  readonly data: { readonly user: DataScope; readonly shared: DataScope };   // §10
  t(text: LocalizedText): string;                                   // in the languages of the page
  readonly languages: Readonly<Ref<readonly LanguageTag[]>>;        // of the page, most wanted first — for `Intl`, and to know of a change
}

interface NotificationSpec {
  readonly mode: 'flash' | 'confirm' | 'sticky';
  readonly tone: Tone;
  readonly title: LocalizedText;
  readonly body?: LocalizedText;
  readonly origin?: LocalizedText;                                  // shown after the app's label: "Drivers · dali1"
  readonly to?: string;                                             // a path in the app's namespace
  readonly actions?: readonly { readonly id: string; readonly label: LocalizedText; readonly primary?: true }[];   // confirm only
  readonly progress?: number | 'spinner';                           // 0–1 a bar; not on a flash
}
interface NotificationHandle {
  update(patch: Partial<NotificationSpec>): void;                   // mode too: a finished scan becomes a flash
  cancel(): void;
  readonly result: Promise<string | null>;                          // confirm: the picked action id; null when cancelled
}

interface PageHost {                                                // a mounted view only — not in background
  title(text: LocalizedText): void;
  crumbs(items: readonly { readonly label: LocalizedText; readonly to?: string }[]): void;
  actions(items: readonly PageAction[]): void;                      // header slot; on a phone in "⋯" (34-02-01 §4.4)
  banner(b: { readonly tone: Tone; readonly text: LocalizedText; readonly action?: PageAction }): { cancel(): void };   // gone when the view unmounts
}
interface PageAction { readonly id: string; readonly label: LocalizedText; readonly icon?: string; readonly primary?: true; run(): void }

interface AppHost<C = unknown> extends InspectorHost {
  readonly instance: { readonly id: string; readonly label: LocalizedText; readonly config: C };   // checked against `app.config` before the host hands it over
  readonly menu: { setLabel(text: LocalizedText): void };           // its own item
  readonly nav: { to(path: string): void };                         // inside its namespace only
  readonly page?: PageHost;                                         // present in a mounted view
}

interface DriverHost extends InspectorHost {                        // built by the Drivers app from its own AppHost
  readonly driverId: DriverId;
  readonly introspection: Ref<DriverKitIntrospection>;              // the Drivers app's subscription, shared — 09 §6
  readonly nav: { to(path: string): void };                         // inside /ui/apps/drivers/<driverId>/
  readonly page?: PageHost;
}

interface ExtensionHost {                                           // before the hello there is no session
  readonly client?: KapsleClient;
  notify: InspectorHost['notify'];
  t: InspectorHost['t'];
  setLanguages(langs: readonly LanguageTag[]): void;                // of the page — below
  askProof(req: ProofRequest): Promise<ProofEntry | null>;          // the host's prompt (34 §6): the address, the method, one way per kind in `req.kinds`; null when cancelled
}
```

- **`can`** answers from the introspection of the address's driver, and a view follows it when that changes:

  | Case | `can` |
  |---|---|
  | the introspection lists the address | the field's mark, or its default (09 §3.2), against the device's `privilege` (30 §5.3); `true` when the device has none (no `acl`) |
  | the introspection does not list it | `false`: `acl` left it out, or it does not exist |
  | the introspection has not come yet | `false`; the view shows that it loads, not that access is missing |
  | the driver is not in `$links`, or the address is the api's (`$ext.…`) or a reserved tail (`$health`) | `true`: the UI cannot know. The server decides, and the UI shows its `forbidden` |

  ```ts
  // a session with only `zone:flat3`: `acl` left every device of `main` out
  host.can('main:validate', 'call')   // false → "You need manage on this node to use the Console."
  ```
- **A wrong argument throws.** The host checks the whole argument of `notify` and its handle's `update`, `confirm`, `menu.setLabel` and the calls of `page` against the types here; a `LocalizedText` record needs `en` (07 §7). Nothing of a wrong call is taken over, and the error names the call and the member. `confirm` rejects with it.
  - Also refused: `progress` on a `flash`, and `actions` on anything but a `confirm`. An `update` that changes the `mode` drops the one the new mode may not have.
  - An optional member that is `undefined` counts as absent. In an `update` every member is optional.

  ```ts
  host.menu.setLabel({ cs: 'Střecha' })                // throws; the item keeps its label
  host.page?.actions([{ id: 'add', run: add }])        // throws: no `label`; the actions stay as they were
  ```
- **`t` throws** on a text without `en` only when it has none of the user's languages.
- **A callback that throws** is logged, and nothing else stops: the view stays, and the other subscribers of the same event still get it. A callback is what runs after the setup and outside a render: of a subscription or `onState`, `run` of an action, an event handler, a watcher, a lifecycle hook.
- **`client.reconnect()` and `client.send()` do nothing** in an app or a driver view. When to connect is the host's: Retry on its banner (34-02-01 §7). Control messages are the extensions'.
- **The languages of the page** are the browser's (`navigator.languages`) until an extension calls `setLanguages`. An empty list, or a tag that is not BCP 47, throws. After a call that changes the list, nothing is reloaded or mounted again:

  | What | How it changes |
  |---|---|
  | what the host draws — menu, header, banners, notifications | at once |
  | `t` and `languages` in a render or a `computed` | it runs again, as with `can` |
  | subscriptions of every module and of the host | while the session is open, the host ends each and subscribes again: a handler gets the current value, as after a reconnect |
  | `introspection` of a `DriverHost` | the Drivers app starts `followIntrospection` (09 §6) again, from a full answer: the generation does not change with the language |
  | what a module got by a `get` or a `call`, or keeps as a string | the module watches `languages`, if it needs to |
- **`askProof` only asks.** The extension makes the `Proof` from the answer. The host does not store or log what the user entered.

```ts
// the auth extension
async proof(req, host) {
  const entry = await host.askProof(req);
  if (entry === null) throw new Error('cancelled');                 // the request rejects with `proofNeeded` (33 §3.1)
  return entry.kind === 'uv' ? signWithPasskey(req) : { nonce: req.nonce, ...entry };
}
```

An app that sets `app.config: ValueType<C>` in its descriptor types its module `satisfies InspectorAppModule<C>`: `host.instance.config` is a `C`, with no cast, because the host runs `checkValue` first (06 §5).

```ts
// @kapsle/ui-sdk — the types the interfaces above use
type Tone = 'primary' | 'success' | 'warning' | 'error' | 'info' | 'neutral';        // 34-02-02 §3.2
type VueComponent = import('vue').Component;

interface AppRoute {                                               // the subset of vue-router's RouteRecordRaw a plugin may use
  readonly path: string;                                           // relative to the app's namespace (§9)
  readonly name?: string;
  readonly component: () => Promise<VueComponent>;                 // lazy — a chunk
  readonly children?: readonly AppRoute[];
}

interface ConfirmRequest {                                         // 34 §6; the host draws it
  readonly title: LocalizedText;
  readonly body?: LocalizedText;
  readonly details?: readonly { readonly label: LocalizedText; readonly value: string }[];   // address, arguments
  readonly tone?: Tone;                                            // 'error' for a destructive action
  readonly confirmLabel?: LocalizedText;
}

type ProofRequest = ProofNeed;                                     // @kapsle/client (33 §3.1)
type Proof = WireProof;                                            // @kapsle/client (33 §3)
type ProofEntry =                                                  // what the user picked and entered
  | { readonly kind: 'uv' | 'ack' }
  | { readonly kind: 'pin'; readonly pin: string }
  | { readonly kind: 'password'; readonly password: string };
type Control = import('@kapsle/client').Control;

interface DataScope {                                              // §10: keys are relative, the host adds the prefix
  get(key: string): Promise<Value | undefined>;
  set(key: string, value: Value): Promise<void>;
  remove(key: string): Promise<void>;
  list(prefix?: string): Promise<readonly string[]>;
}
```

**The Drivers app wraps its host for driver plugins.** A driver plugin talks to its driver through `client` like any module; what the Drivers app changes is where its notifications, data and navigation go:

```ts
// inside the Drivers app, for driver `id` whose type has plugin `pluginId`
const host: DriverHost = {
  ...appHost, driverId: id, introspection: introspectionOf(id),
  notify: (n) => appHost.notify({ ...n, origin: n.origin ?? id, to: `${id}/${n.to ?? ''}` }),
  data:   prefixed(appHost.data, `driver.${pluginId}.${id}.`),
  nav:    { to: (p) => appHost.nav.to(`${id}/${p}`) },
};
```

So a driver plugin's notification counts on the Drivers item and on that driver's row, shows "Drivers · dali1", and a click opens `/ui/apps/drivers/dali1/…`.

## 6. Build and shared libraries

### 6.1. The preset

`@kapsle/ui-sdk/vite` builds `src/inspector/` as an ES library into `dist/inspector/`. `dist/plugin.js` is an ordinary Node build of the factory; its `@kapsle/*` imports are types, erased.

### 6.2. Shared libraries

Never bundled into a plugin; the host provides them through an import map in `index.html`:

```html
<script type="importmap">{ "imports": {
  "vue": "/ui/assets/vue-<hash>.js", "vue-router": "/ui/assets/vue-router-<hash>.js",
  "@nuxt/ui": "/ui/assets/nuxt-ui-<hash>.js",
  "@kapsle/ui-sdk": "/ui/assets/ui-sdk-<hash>.js", "@kapsle/client": "/ui/assets/client-<hash>.js" } }</script>
```

The map is an inline script, so the content security policy names its hash (§7).

One Vue, one router, one WS session. `@kapsle/ui`'s version is the contract: the host serves the libraries of its own release, and a plugin built for another major is `incompatible` before it reaches the browser.

### 6.3. Code and styles

- **Chunks.** `entry.js` stays small; every `import()` is a hashed chunk, loaded when needed.
- **Components** are Nuxt UI's and the kit's (34-02-02). A plugin does not restyle them.
- **CSS.** One file per plugin, built with the host's Tailwind theme and tokens (`--ui-*`, 34-02-02), no preflight, generated from the plugin's own sources only. Dark mode comes with the tokens.

### 6.4. Assets and icons

- Files the module uses are referenced relative to it — `new URL('./panel.svg', import.meta.url)` — and emitted hashed.
- `menu.icon` and icons in components are names from the host's bundled set. A plugin's own icons are its own SVG files.
- **Nothing from the internet** (basics/02 §8): no CDN, no font or icon fetch at runtime.

### 6.5. The package

```
@kapsle/ui-sdk
  /descriptor   Node-safe, no browser global: InspectorAppPlugin, InspectorDriverPlugin,
                InspectorConfigPlugin, InspectorExtensionPlugin and the descriptor types (§3)
  .             browser: the module types (§4), useInspector() and the host types (§5) with
                their supporting types, GenericEndpoints (34-03-01), the kit components (34-02-02),
                and from @kapsle/client: KapsleClient, Value, ValueSchema, LocalizedText, LanguageTag, checkValue, Issue
  /vite         the preset (§6.1)
  /testing      a fake host and a mount function for a module's own tests (§12)
```

- **No `ValueType`, `Values` or `Codec`.** A browser module checks data against a `ValueSchema` it received; building codecs is Node code (06 §1).
- **`/descriptor` runs in the daemon** (`kapsle` imports it for the guards of §3), so it holds types and pure functions only.
- **Vue, Vue Router and Nuxt UI** are peer dependencies; the host provides them (§6.2).

## 7. Serving

`inspector` builds `/ui/plugins.json` in its `configure` (33 §7), so it is ready before the api listens:

```
for kind of inspector-driver | -app | -config | -extension
  for id of ctx.plugins.list(kind)                      04 §6.2 — manifest only
    d   = await ctx.plugins.resolve(kind, id)           import dist/plugin.js → guard → meta.label
    loc = ctx.plugins.locate(kind, id)                  { package, version, root }
    serve the directories of d.module and d.styles under /ui/plugins/<package>@<version>-<key>/
an inspector-extension with `for` not in ctx.api.extensions → left out
two plugins for one target → `conflicts`                 below
```

```jsonc
// GET /ui/plugins.json
{ "build": "c41b09d2e7f3",
  "plugins": [
    { "kind": "inspector-app", "id": "acme.solar-board", "package": "@acme/kapsle-solar", "version": "1.4.0",
      "meta":   { "label": { "en": "Solar board", "cs": "Solární panel" }, "description": { "en": "…" } },
      "module": "/ui/plugins/@acme/kapsle-solar@1.4.0-9f2c61ab03de/dist/inspector/entry.js",
      "styles": ["/ui/plugins/@acme/kapsle-solar@1.4.0-9f2c61ab03de/dist/inspector/entry.css"],
      "app":    { "instances": "multi", "config": { /* ValueSchema — 06 */ },
                  "menu": { "label": { "en": "Solar" }, "icon": "sun" } } }],
  "conflicts": [                                         // left out: another plugin has the same target
    { "kind": "inspector-driver", "for": "dali", "id": "acme.dali-view", "package": "@acme/kapsle-dali-view" }] }
```

- **The target** is in the entry as in the descriptor: `for`, and `forKind` of an `inspector-config`.
- **An `inspector-extension` needs its ws-extension** in the api's list (33 §7). Without it the plugin is in neither `plugins` nor `conflicts`, and that is no failure. An `inspector-config` for a ws-extension stays: Config edits an entry before the api has it.

  ```text
  extensions: [public, inspector]        → no l10n and no auth in plugins.json: no Language, no user item
  extensions: [public, l10n, inspector]  → l10n; `build` differs, so an open page reloads (34 §3)
  ```
- **Two plugins for one target** have the same kind, `for` and `forKind`. Only plugins that resolve and are not left out count:

  | Plugins with one target | Used |
  |---|---|
  | one of a built-in package, any number of others | the built-in package's |
  | two or more, none of a built-in package | none |
  | two of built-in packages | our bug (04 §7): `configure` rejects, naming both, and the api's fails with it |

  What is not used is in `conflicts`, and the log names the target and every plugin for it. The status of the packages does not change, so a driver in the same package still runs. A package is built in when its `root` is in the same `node_modules` as the one of `@kapsle/ui`.
- **Only the directories of `module` and `styles`** are served, never the rest of the package root. The guard keeps them below the root (§3).
- **Built-in plugins are plugins.** The Overview, Drivers, Logs, Config, Plugins and Console apps, the `generic` driver view and the `l10n` extension are listed in `plugins.json` and served under `/ui/plugins/@kapsle/ui@<version>-<key>/` like any other; the SPA has no second path for them. Only the shared libraries of §6.2 are `/ui/assets`.
- **The version and a content key are in the URL,** so every plugin file is cached as immutable and a changed package never serves old files; `plugins.json` is not cached. The key is a hash of the package's served files, their paths and contents, so it works for a package from any root (04 §9.1). A path under `/ui/plugins/` that is no served file, an old key included, → 404.
- **`build`** is a hash of `plugins` and `conflicts`. The keys are in it, so it changes when a plugin is added or removed, and when a used one changes. The page compares it with the one sent on each connection (34 §3).
- **Strict content security policy** on every `/ui/*` answer. A plugin runs in the page with the page's rights (04 §10).

  ```
  default-src 'self'; script-src 'self' 'sha256-<hash of the import map>'; style-src 'self' 'unsafe-inline';
  object-src 'none'; frame-ancestors 'none'
  ```

  - **Scripts:** the import map (§6.2) is the only inline one. The build of `ui` computes its hash.
  - **Styles** may be inline: Nuxt UI adds `<style>` elements at runtime, its colours among them.
- **`LocalizedText` stays whole** in `plugins.json`: it is read before a session, so the SPA resolves it itself.
- **History routing:** every other `/ui/*` path that is not a file answers `index.html`.

## 8. Loading order

```
1. GET /ui/plugins.json
2. import every inspector-extension module and its styles      — needed for the hello
3. WS hello (extensions' hello()) → auth_ok → inspector { build }, another one than in 1: reload → server hello
4. GET $ext.inspector.shared.apps                               → { roof: { app: 'acme.solar-board', label: 'Roof', config: {…} } }, or null: no instances
   read the settings (34-02-01 §9), then apply() of each extension's items
5. menu from plugins.json and the instances                     — no app module imported
6. each app with an instance without `issues` (§10.1): import module and styles; run background(host) if present
   the Drivers app (built-in): for each relayed driver whose type has an inspector-driver with
   background — import it and run background(host) with that driver's DriverHost
7. the rest on first use: an app on navigation, an inspector-driver when its driver opens,
   an inspector-config when its entry opens
```

## 9. Routing

```
/ui/apps/<appId>/<path>                  fixed, single
/ui/apps/<appId>/<instance>/<path>       multi          /ui/apps/acme.solar-board/roof/history
```

```ts
router.addRoute({ path: '/apps/:appId/:rest(.*)*', component: AppLoader });
// AppLoader: module not imported → import, check routes, add them as children of the namespace,
// router.replace(to.fullPath)
```

- An app navigates only inside its namespace, with `host.nav.to('history')`.
- Built-in apps live under the same scheme (`/ui/apps/overview`, `/ui/apps/logs`). A driver view lives under the Drivers app: `/ui/apps/drivers/<driverId>/<path>`, its routes added there by the Drivers app.
- What the URL opens — a tab, a slideover, its second level — is the module's mapping (34-02-01 §4.3).

## 10. Data

`host.data` is `$ext.inspector.user` / `.shared` (34 §5) with a prefix the host adds:

| Module | Prefix |
|---|---|
| app | `app.<appId>.<instance>.` (`fixed`, `single`: `app.<appId>.`) |
| driver view | `driver.<pluginId>.<driverId>.` |
| config, extension | `plugin.<pluginId>.` |

```ts
host.data.user.set('range', '7d')     // SET $ext.inspector.user.app.acme.solar-board.roof.range
host.data.user.get('range')           // GET; the null of a missing key → undefined
host.data.user.remove('range')        // SET null
host.data.user.list()                 // GET $ext.inspector.user → ['range']: the module's own keys, without the prefix
```

### 10.1. App instances

The value of `$ext.inspector.shared.apps` (34 §5), by instance id:

```ts
type AppInstances = Readonly<Record<string, AppInstance>>;   // an id matches ^[A-Za-z0-9_-]+$, as a driver's: it is in the URL (§9) and in data keys

interface AppInstance {
  readonly app: string;                                      // the id of an `inspector-app`
  readonly label: LocalizedText;
  readonly config: Value;
  readonly issues?: readonly Issue[];                        // 06 §5 — added by `inspector` on read, never stored; absent when there are none
}
```

`inspector` checks an instance in one way. An issue's `path` starts at the instance:

| Check | Issue |
|---|---|
| the id, and the shape above | `checkValue`'s, binding (06 §5.1) |
| `app` is in `plugins` of `plugins.json` (§7) | `rule: 'unknown-app'` at `['app']`; without a schema, `config` is not checked |
| the app is not `fixed` | `rule: 'fixed-app'` at `['app']` |
| a `single` app has no other instance | `rule: 'single-app'` at `['app']` |
| `config` passes `app.config` | `checkValue`'s, binding, under `['config']` |

- **On read** every instance is checked, and one with issues carries them: in a GET, in the answer to a SET and in an event.
- **On SET** `inspector` first drops every `issues`, because a client writes back what it read. Then it checks only the instances that are new or differ from the stored ones; an unchanged one is kept as it is. So a broken instance never blocks the others, as in 03 §2.4. One issue refuses the whole SET and nothing is written. A value that is not an object is refused the same way.

```jsonc
// stored: roof, whose updated plugin now requires `inverter` · yard, whose package was removed
← { "re": "4", "ok": true, "body": {
    "roof": { "app": "acme.solar-board", "label": "Roof", "config": {},
              "issues": [{ "path": ["config", "inverter"], "code": "required", "message": { "en": "…" } }] },
    "yard": { "app": "acme.gone", "label": "Yard", "config": { "x": 1 },
              "issues": [{ "path": ["app"], "code": "rule", "rule": "unknown-app", "message": { "en": "…" } }] } } }

// SET: roof fixed, yard as it was      → ok, yard keeps its issue
// SET: roof with { "inverter": 5 }     → refused
← { "re": "5", "ok": false, "error": { "kind": "inspector", "code": "invalid-instance", "detail": "roof: config.inverter: …" } }
```

## 11. Failures

| Problem | Seen | Result |
|---|---|---|
| `requires @kapsle/ui` not met | install, start (04 §7) | package `incompatible`; nothing resolves |
| `plugin.js` throws on import, or fails the guard | daemon, at `resolve` | not in `plugins.json`; Plugins shows `load-failed`; the target falls back to the built-in (34 §4.1) |
| two plugins for one target | `inspector`, when it builds `plugins.json` (§7) | the built-in package's is used; without one none is: a driver or config target falls back to the built-in, and for a ws-extension the hello goes on without one. The SPA shows one notice per target, naming what is not used |
| the browser module fails to import, or its export has the wrong shape | SPA | a driver or config target falls back to the built-in, with a notice; an app's menu item stays, marked failed, and shows the error and the package |
| an inspector-extension fails, or its export has the wrong shape, such as a `settings[].label` without `en` | SPA, before the hello | a notice; the hello goes on without it, and its ws-extension may refuse the session |
| `background` throws | SPA | logged, one notification; the app or driver view still opens |
| a view of an app or a driver throws in its setup or in a render | SPA | logged; the error and the package are shown in its place, and the frame stays. The view ends as when it unmounts: its subscriptions, title, crumbs, actions and banner go. The next navigation mounts it again. A driver does not fall back to the generic view: the other views of the plugin still work |
| an instance's config no longer passes `app.config` | `inspector`, on read: `issues` (§10.1) | its `background` does not run; the instance opens on its config form |
| an instance's app is gone, is now `fixed`, or is now `single` and has two | the same | its `background` does not run; Config lists the instance with the issue, and it can be removed (34-04-04 §9) |

## 12. Testing

Tier 1 (basics/03), logic only — no DOM, no HTTP server:

- **Guards:** each refusal of §3; a descriptor that imports a browser global fails at `resolve`, not later.
- **SPA,** with fixture plugin modules: `background` cleanup runs when its instance is removed; `host.client.reconnect()` and `host.client.send()` do not reach the session; `host.data` writes under the §10 prefix only; its `get` of a missing key is `undefined`, `remove` sends `null`, `list` gives only the module's own keys, without the prefix; a `build` other than the one of `plugins.json` reloads the page, on the first connection too.
- **`inspector`,** with a `FakeKv`: a SET of `null` removes the key, and a GET of it answers `null`; a GET of `$ext.inspector.user` lists only the caller's keys, also when another user's id starts with theirs and a dot (`jan`, `jan.novak`); a key with the driver id `PLC` is accepted; `user:x` and `client:x` each have their own data.
- **App instances** (§10.1), with a `FakeKv` and a `FakePluginRegistry`: each row of the table refuses a SET with `invalid-instance`, naming the instance, and nothing is written; a SET that fixes one broken instance and leaves another as it was is accepted; a GET, the answer to a SET and an event carry `issues`, but the stored value never does, also after a SET of what was read; an instance that passes has no `issues`. The SPA runs no `background` for an instance with `issues`.
- **Content key and `build`,** with fixture packages in a temp directory: a changed file at the same version changes both; the same files give the same ones.
- **Two plugins for one target** (§7), with a `FakePluginRegistry`: two `inspector-driver`s for `dali` are both in `conflicts`, not in `plugins`, and the log names both; with a third one of a built-in package only that one is in `plugins`; one that does not resolve does not count; two of built-in packages fail `configure`, naming both; an `inspector-config` for the driver `auth` and one for the ws-extension `auth` are both in `plugins`; a plugin added to `conflicts` changes `build`. The SPA shows one notice per target.
- **An extension without its ws-extension** (§7): an `inspector-extension` for `l10n` is in `plugins` when `ctx.api.extensions` has `l10n`; without it, it is in neither list, also when there are two; an `inspector-config` for the ws-extension `l10n` is in `plugins` both times.
- **Languages** (§5): before any call the page has those of the browser; `setLanguages` changes the menu, the header, an open notification, `t` and `languages`; each open subscription, of an app, of a driver view and of the host, gets its current value once more, and an equal list changes nothing and sends nothing; a call before the server hello sends nothing; an empty list and `*` throw, and the languages stay. The `introspection` of a driver has the new labels at the same generation.
- **Drivers app wrapping:** a driver plugin's notification carries its driver id as origin and a `to` under `/ui/apps/drivers/<driverId>/`; its `background` runs once per driver of its type.
- **Wrong arguments** (§5): each checked call throws, and `confirm` rejects, on a text without `en` and on a missing member, and what was shown before stays; a `background` that calls `menu.setLabel` with such a text gives one notification, and the item keeps its label; an `update` to a `flash` drops `progress`, and one that brings both throws; an optional member that is `undefined` is accepted.
- **Callbacks:** a subscriber that throws is logged, and another one of the same address gets the event.
- **`can`:** each row of §5's table; a default mark above the `privilege` gives `false` like a declared one; the answer changes when the introspection comes.
- **Proof:** `askProof` offers only the kinds of the request and resolves with what was entered; a cancelled one is `null`, and the request rejects with `proofNeeded`.
- **Settings items:** an extension's item is drawn from its `type`, stored under `settings.<extId>.<key>` (user data or `localStorage`, 34-02-01 §9) and `apply` runs on change and at startup, never before the server hello.

**Tier 2/3 (E2E)** — rendering, routing and DOM behaviour in a browser:

- **Serving:** a file outside the directories of `module` and `styles` → 404; a plugin that does not resolve is absent from `plugins.json`; the URL changes with the package version; a URL with an old key → 404; any other non-file `/ui/*` path answers `index.html`.
- **Content security policy:** a fixture plugin imports `vue` through the import map, the colours of Nuxt UI are applied, and the page reports no violation; another inline script does not run.
- **SPA,** with fixture plugin modules: a deep link into an app not yet imported lands on its route; a module with a wrong export falls back or is marked failed as §11; a view that throws in its setup, and one that throws in a later render, show the error and the package, and the menu still opens another app; a view whose event handler throws stays.

## 13. Open

None.
