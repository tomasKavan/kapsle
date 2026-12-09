# w1-ui — Inspector UI cluster (34, 34-02-01..03, 34-03-01, 34-04-01..06)

Scope: 34, 34-02-01, 34-02-02, 34-02-03, 34-03-01, 34-04-01 … 34-04-06. HTML kit and wireframes not audited. 34-03-02+ skipped (M5.3). `@kapsle/ui-sdk` package contents are M3.15 (34-02-03 §13), so missing ui-sdk types are listed only where an in-scope doc relies on them.

## Traits

### 34 — Inspector UI (main)

T-34-001 | 34 §1 | ui,api | access,msg | The Inspector is an ordinary WS API client: no private channel, no privileged endpoint | `inspector`
T-34-002 | 34 §1 | ui | home | Not in v1: home devices, remote PLCs, PLC shell, inspecting `kv`, drivers not built on driver-kit | `kv`
T-34-003 | 34 §2 | ui,api,plug | config,lifecycle | SPA is served by WS extension `inspector` (package `ui`), listed after `auth` and `acl` in the api's `extensions` | `{ use: inspector }`
T-34-004 | 34 §2 | ui,api | msg | HTTP routes: `/` → 302 `/ui/`; `/ui/*` SPA, non-file path → `index.html`; `/ui/plugins.json`; `/ui/plugins/<package>@<version>/<path>` | `httpRoutes`, `plugins.json`
T-34-005 | 34 §2 | ui,api | access,sec | No auth on HTTP: SPA and every plugin module load without a session; data and control need one | `/ui/plugins.json`
T-34-006 | 34 §2 | ui,api | persist,res | Hashed assets cached immutable; `index.html` and `plugins.json` not cached; plugin files immutable by version in URL | `immutable`
T-34-007 | 34 §2 | ui,api | config | Without the extension a WS API serves no UI (headless); extension config is empty in v1 | `extensions`
T-34-008 | 34 §2 | ui,plug | access,sec | `inspector` serves only the directories named by a plugin's descriptor `module` and `styles`, found by `locate`; browser module never imported in daemon | `ctx.plugins`, `locate`
T-34-009 | 34 §2,§5 | ui,api | naming | Extension API addresses `$ext.inspector.user.*` and `$ext.inspector.shared.*`, answered by `onApiRequest` from `ctx.kv` | `apiAddresses`, `onApiRequest`
T-34-010 | 34 §3 | ui,api,auth | lifecycle,access | Connect: GET `/ui/` → `plugins.json` → WS `/ws` same origin → hello; cookie → `auth_ok` at once, none → 4401 → `/auth/login` | `4401`, `/auth/login`
T-34-011 | 34 §3 | ui,msg | msg | After the server hello the SPA SUBSCRIBEs `$links`, then `<driver>:$introspect` of each linked driver | `$links`, `$introspect`
T-34-012 | 34 §3 | ui | msg,res | Subscribe only what is on screen; leaving a view unsubscribes; backpressure and coalescing are the server's | `SUBSCRIBE`
T-34-013 | 34 §3 | ui | values | Driver down in `$links` freezes its values (stale style) with a banner; up again, fresh reads replace them | `$links`
T-34-014 | 34 §3 | ui | msg | Introspection changes update an open view in place; a removed device shows as gone, not as an error | `$introspect`
T-34-015 | 34 §3 | ui | time,res | Connection lost: banner, reconnect backoff 1, 2, 5, 10, 30 s, then resubscribe | `backoff`
T-34-016 | 34 §4.1 | ui,plug | config | Four plugin kinds owned by `ui`: `inspector-driver`, `inspector-app`, `inspector-config`, `inspector-extension`; a built-in uses the same contract | `inspector-*`
T-34-017 | 34 §4.1 | ui,plug | config,lifecycle | Two plugins for one target are `conflict`; a plugin that fails to load falls back to the built-in with a notice; a broken built-in is fatal | `conflict`
T-34-018 | 34 §4.1 | ui | config,access | A config plugin never writes: it produces a value, Config sends it through `main:validate` → `apply` | `inspector-config`
T-34-019 | 34 §4.2 | ui,plug | config | An app descriptor carries menu entry, `instances` (`fixed` \| `single` \| `multi`) and, unless `fixed`, the schema of an instance's config | `instances`
T-34-020 | 34 §4.2 | ui | naming | Every app lives under `/ui/apps/<appId>[/<instance>]`; `background` hook is optional | `background`
T-34-021 | 34 §4.2 | ui | persist | Instances of `single` and `multi` apps live in shared data and are edited in Config's Apps tab | `$ext.inspector.shared.apps`
T-34-022 | 34 §4.3 | ui,api,plug | config | `/ui/plugins.json` lists every `inspector-*` plugin of an `active` package that resolves; others are left out and fall back | `plugins.json`
T-34-023 | 34 §4.3 | ui | lifecycle | Load order: extensions before the WS hello; apps with an instance at start; the rest on first use | `inspector-extension`
T-34-024 | 34 §4.3 | ui,plug | config | Vue, vue-router, Nuxt UI, WS client, `@kapsle/ui-sdk` are the host's, shared by import map, never bundled; `requires @kapsle/ui` is the plugin's claim | `importmap`, `@kapsle/ui`
T-34-025 | 34 §4.4 | ui,auth | access | `inspector-extension` is the browser half of a ws-extension: adds hello keys, reacts to control messages and close codes, answers `proof`, draws user item, adds settings items | `proof`, `slots`
T-34-026 | 34 §4.4 | ui,auth | access | No `auth` extension: no login, no user item; no `l10n`: no language choice | `auth`, `l10n`
T-34-027 | 34 §5 | ui,api | persist,naming | `$ext.inspector.user.<key>`: GET, SET, SUBSCRIBE, access `view`; stored as `ext.inspector.user.<realm>:<id>.<key>` in `api.<apiId>` | `session.state.auth`
T-34-028 | 34 §5 | ui,api | persist,access | `$ext.inspector.shared.<key>`: read `view`, write `administer`; stored as `ext.inspector.shared.<key>` | `shared`
T-34-029 | 34 §5 | ui,api | access | `user` needs `session.state.auth`; without an auth extension it answers `{ kind: 'inspector', code: 'no-user' }`; only `shared` is served | `no-user`
T-34-030 | 34 §5 | ui,api | msg | A SET is published to every session subscribed to that address; for user data only that user's sessions | `publish`
T-34-031 | 34 §5 | ui | persist | Gear-menu settings are user data `settings.*` with auth, browser `localStorage` without | `settings.*`
T-34-032 | 34 §5 | ui,api | values,res | A stored value is any `Value`, at most 64 KiB; keys match `[a-z0-9._-]{1,64}` | `64 KiB`
T-34-033 | 34 §6 | ui | access | Access marks decide display: below `read` hidden (acl drops it); below `write`/`call` control disabled and says what it needs | `access`
T-34-034 | 34 §6 | ui | access | Every write is explicit (button, switch, Enter); never on blur, hover or scroll | —
T-34-035 | 34 §6 | ui | access | A method with `effect: 'mutates'` confirms showing address and arguments; a `proof` call goes through the auth extension | `mutates`, `proof`
T-34-036 | 34 §6 | ui | values | Confirm shows the value in the schema's unit; the echo (09 §3.1) replaces the shown value | `echo`
T-34-037 | 34 §7 | ui | config | Markdown binds, HTML wireframe illustrates; on disagreement Markdown wins | —

### 34-02-01 — Layout

T-34-02-01-001 | 34-02-01 §2 | ui | access | Host owns main menu, brand, node, user/gear, host banner, header, bell, toasts; app owns page banner, content, action bar, slideover, modal; app never draws outside | `page.banner`
T-34-02-01-002 | 34-02-01 §3 | ui | res | Breakpoints: phone < 768 (bottom bar), tablet 768–1023 (64 px rail), desktop ≥ 1024 (220 px sidebar) | `768`, `1024`
T-34-02-01-003 | 34-02-01 §4.1 | ui | naming | Fixed menu groups in order: Overview · Drivers / Apps (one item per `multi` instance) / Manage: Config · Plugins / Diagnose: Logs · Console; host decides placement | `menu`
T-34-02-01-004 | 34-02-01 §4.1 | ui,plug | naming | Menu label is `app.menu.label`, else `meta.label`; a `multi` instance shows its own label; `menu.setLabel` changes its own item only | `menu.setLabel`
T-34-02-01-005 | 34-02-01 §4.1 | ui | msg | Menu count = app's open `confirm` and `sticky` notifications, tone of the most severe; `flash` never counts | `confirm`, `sticky`
T-34-02-01-006 | 34-02-01 §4.2 | ui | naming | Phone bar: Overview · Drivers · Config · (Apps if Apps group non-empty, else Logs) · More | `More`
T-34-02-01-007 | 34-02-01 §4.3 | ui | naming | URLs: `/ui/` → Overview; `/ui/apps/<appId>/<path>`; multi `/ui/apps/<appId>/<instance>/<path>`; driver view `/ui/apps/drivers/<driverId>/<path>` | `/ui/apps/`
T-34-02-01-008 | 34-02-01 §4.3 | ui | naming | Every view a user may return to has a URL; mapping URL → open panels is the app's; host guarantees namespace and `nav` | `nav`
T-34-02-01-009 | 34-02-01 §4.4 | ui | naming | Header: `page.title`, `page.crumbs`, `page.actions`; at most one `primary`; phone folds actions into "⋯"; bell counts all open `confirm`+`sticky` | `page.actions`
T-34-02-01-010 | 34-02-01 §4.4,§5 | ui | home | No node switcher, no global search in v1; `/` focuses a list's own filter on desktop | —
T-34-02-01-011 | 34-02-01 §6 | ui | lifecycle | Slideover 460 px, level 2 500 px, at most two levels; modal for confirm, proof, form ≤ 5 fields; longer form is never a modal; a modal never opens a slideover | `slideover`
T-34-02-01-012 | 34-02-01 §6 | ui,auth | access | Confirm and proof are the host's (`confirm`, extension's `proof`); an app does not draw its own | `confirm`
T-34-02-01-013 | 34-02-01 §7 | ui | lifecycle | Banners: one host banner (connection, config apply, api reload) and one page banner; ≤ 1 action each; a banner never becomes a notification | `banner`
T-34-02-01-014 | 34-02-01 §8 | ui | lifecycle,persist | Notification modes `flash` (5 s or click), `confirm`, `sticky`; nothing stored, after reload apps re-raise what holds | `flash`, `sticky`
T-34-02-01-015 | 34-02-01 §8 | ui | values | `progress` (0–1 or `spinner`) allowed on `confirm`/`sticky`, refused on `flash`; handle `update`, `cancel`, picked action | `progress`
T-34-02-01-016 | 34-02-01 §8 | ui | naming | Notification origin = app's menu label (host's) + app's `origin`; click goes to `to` inside the raising app's namespace; toasts max 3 | `origin`, `to`
T-34-02-01-017 | 34-02-01 §8 | ui | naming | Driver plugins raise through the Drivers app: origin = driver id, `to` = that driver's view; counts on Drivers item and row | `DriverHost`
T-34-02-01-018 | 34-02-01 §9 | ui,auth | access | User item and menu belong wholly to the auth extension's `user` slot; gear menu = Theme, About, then every extension's `settings` items | `slots.user`
T-34-02-01-019 | 34-02-01 §9 | ui | persist | Settings kept in `$ext.inspector.user.settings.*` with auth, in `localStorage` without (no request sent) | `localStorage`

### 34-02-02 — Visuals and components

T-34-02-02-001 | 34-02-02 §2 | ui | config | System font stack, no web font, fixed size scale; no other sizes; numbers tabular; address and value mono | `basics/02 §8`
T-34-02-02-002 | 34-02-02 §3.2 | ui | values | Six tones with fixed meanings; colour is never the only signal (badge word, alert icon, field message) | `primary`, `error`
T-34-02-02-003 | 34-02-02 §3.4,§10 | ui | values | WCAG AA contrast table is binding; a script checks every pair when `tokens.mjs` changes | `tokens.mjs`
T-34-02-02-004 | 34-02-02 §4 | ui | config | 4 px grid, radii by size, 1 px borders, shadows only on floating things; one density (compact), touch targets ≥ 44 px on phone | —
T-34-02-02-005 | 34-02-02 §5 | ui,plug | config | One bundled stroke icon set (CSS masks), names are the kit's `src/icons.mjs`; plugin icons are its own SVG | `icons.mjs`
T-34-02-02-006 | 34-02-02 §6 | ui | config | Dark mode = same tokens swapped; Auto follows `prefers-color-scheme`; light/dark chosen in gear menu | `prefers-color-scheme`
T-34-02-02-007 | 34-02-02 §8 | ui | values | One status vocabulary: running, degraded, down, unreachable, stale, missing, disabled, staged, with fixed tones; unknown plugin state = neutral badge | `running`, `degraded`, `down`, `unreachable`, `stale`, `missing`
T-34-02-02-008 | 34-02-02 §9.3 | ui | access | Switch acts at once, checkbox is sent by a Save — a safety rule; forms from a schema use only these controls | `USwitch`
T-34-02-02-009 | 34-02-02 §9.1 | ui | access | A disabled button says why (gating marker or tooltip); a waiting button shows a spinner and "-ing" verb | —
T-34-02-02-010 | 34-02-02 §9.4 | ui | values | Value cell: stale struck through in `text-muted`; unknown shown as "—"; "value 0" and "no value yet" look different; change flashes once | `stale`
T-34-02-02-011 | 34-02-02 §9.7 | ui | lifecycle | Skeleton rows on first load; spinner only in a waiting button or `progress: 'spinner'`; refresh keeps old values on screen | `USkeleton`
T-34-02-02-012 | 34-02-02 §9.6 | ui | msg | Toast is a `flash` notification only, raised through `notify`, never directly | `notify`

### 34-02-03 — Plugins

T-34-02-03-001 | 34-02-03 §2 | plug | config | A plugin package has two outputs: descriptor `dist/plugin.js` (daemon) and browser files `dist/inspector/*` (SPA); one package may contribute several kinds | `contributes`
T-34-02-03-002 | 34-02-03 §2 | plug | config | `requires @kapsle/ui` is the host API the browser module is built against; not met → `incompatible` | `@kapsle/ui`
T-34-02-03-003 | 34-02-03 §3 | plug | config | Descriptor is Node-safe (no browser globals): `InspectorPluginDescriptor { meta, for?, module, styles? }`; app adds `app { instances, config?, menu { label?, icon } }` | `InspectorPluginDescriptor`
T-34-02-03-004 | 34-02-03 §3 | plug | naming | `for`: `inspector-driver` → a `driverTypeName`; `inspector-config` → module type, app id or ws-extension id; `inspector-extension` → ws-extension id; none on `inspector-app` | `for`
T-34-02-03-005 | 34-02-03 §3 | plug | config | Guard refuses: absolute / `..` / wrong extension in `module` or `styles`; `for` missing or on an app; `app.config` with `fixed` or absent with `single`/`multi` | `KindDefinition`
T-34-02-03-006 | 34-02-03 §3 | ui,api | values | `inspector` checks an instance's config with `checkValue` (06 §5) on SET to shared apps; descriptor carries menu and schema so the menu needs no browser code | `checkValue`
T-34-02-03-007 | 34-02-03 §4 | ui,plug | config | Browser module default-exports one shape per kind, built with a `define*` helper; SPA checks the shape after `import()` | `defineInspectorApp`
T-34-02-03-008 | 34-02-03 §4 | ui,plug | lifecycle | `background(host)` runs at startup (once per driver of its type for driver plugins) and returns a cleanup | `background`
T-34-02-03-009 | 34-02-03 §4 | ui,auth | access | Extension module hooks: `hello(out)`, `onControl`, `onClose(code)`, `proof(req)`, `slots.user`, `slots.settings` (`SettingItem { key, label, type, default, apply }`) | `SettingItem`
T-34-02-03-010 | 34-02-03 §4,§12 | ui | persist | Host keeps each extension setting at `settings.<extId>.<key>`; `apply` runs on change and at startup | `settings.<extId>.<key>`
T-34-02-03-011 | 34-02-03 §5 | ui,plug | access | `InspectorHost`: `client`, `notify`, `confirm`, `can(address, op)`, `data { user, shared }`, `t`; everything host-owned is reached only here | `useInspector`
T-34-02-03-012 | 34-02-03 §5 | ui | lifecycle | `PageHost` exists only in a mounted view; a page banner is gone when the view unmounts | `PageHost`
T-34-02-03-013 | 34-02-03 §5 | ui | lifecycle | `ExtensionHost` before the hello has no `client`; only `notify` and `t` | `ExtensionHost`
T-34-02-03-014 | 34-02-03 §5 | ui | naming | Drivers app wraps `AppHost` per driver: `origin` default = driver id, `to` prefixed with id, `data` prefixed `driver.<pluginId>.<driverId>.`, `nav` inside `/ui/apps/drivers/<driverId>/` | `DriverHost`
T-34-02-03-015 | 34-02-03 §6 | plug | config | Plugin CSS: one file, host Tailwind theme and tokens, no preflight; nothing from the internet (no CDN, font or icon fetch) | `--ui-*`
T-34-02-03-016 | 34-02-03 §6.2 | ui,plug | config | Import map lists `vue`, `vue-router`, `@nuxt/ui`, `@kapsle/ui-sdk`, `@kapsle/client` as hashed host files; a plugin built for another major `@kapsle/ui` is `incompatible` before the browser | `importmap`
T-34-02-03-017 | 34-02-03 §7 | ui,api,plug | lifecycle | `inspector` builds `/ui/plugins.json` at the api's configure: `list` → `resolve` (imports `dist/plugin.js`, guard) → `locate` → serve dirs under `/ui/plugins/<package>@<version>/` | `ctx.plugins.resolve`
T-34-02-03-018 | 34-02-03 §7 | ui,api | values | `plugins.json` entry `{ kind, id, package, version, meta, module, styles, app? }`; `LocalizedText` stays whole (read before a session) | `plugins.json`
T-34-02-03-019 | 34-02-03 §8 | ui | lifecycle | Loading order: plugins.json → extension modules → WS hello → `GET $ext.inspector.shared.apps` → menu → apps with instance + Drivers' driver `background` → rest on first use | `shared.apps`
T-34-02-03-020 | 34-02-03 §9 | ui | naming | Route `/apps/:appId/:rest(.*)*` with `AppLoader`: import module, check routes, add as children of the namespace, `router.replace`; an app navigates only inside its namespace | `AppLoader`
T-34-02-03-021 | 34-02-03 §10 | ui | persist,naming | `host.data` prefix: app `app.<appId>.<instance>.` (`fixed`,`single`: `app.<appId>.`); driver view `driver.<pluginId>.<driverId>.`; config, extension `plugin.<pluginId>.` | `host.data`
T-34-02-03-022 | 34-02-03 §11 | ui,plug | lifecycle | Failures: `plugin.js` throws → left out of plugins.json, built-in used; browser module bad → driver/config falls back with notice, app item stays marked failed; `background` throws → logged + one notification | `load-failed`

### 34-03-01 — Generic driver view

T-34-03-01-001 | 34-03-01 §1 | ui,drv | values | Generic view is built only from `$introspect` and `main` readings; it knows no kind; for driver-kit drivers only | `inspector-driver`
T-34-03-01-002 | 34-03-01 §2 | ui | naming | URLs `/ui/apps/drivers/<driverId>[/endpoints[/<tail>]|/info|/introspection|/logs]`; tabs are path segments so a tail `info` never collides | `endpoints/<tail>`
T-34-03-01-003 | 34-03-01 §3 | ui,core | values | Header badge = status word from `$links` and the driver's `$health`; meta line from `main` `instances` and `plugins` | `$health`
T-34-03-01-004 | 34-03-01 §3 | ui,core | access | Page actions: Configure, Restart (`main:restart`, confirmed), Copy id, Open in Console | `main:restart`
T-34-03-01-005 | 34-03-01 §5.1 | ui,drv | naming | Grouping from 09 §3.8: section = level-1, group row = level-2, row = device; sort by `order` then label; `driver` group last; one-device group is a plain row; no groups → by kind | `groups`, `order`
T-34-03-01-006 | 34-03-01 §5.2 | ui,drv | values | Row columns: Device (tail, label, "+N fields"), Kind, Value (`@` with unit, else readable fields), Control | `@`
T-34-03-01-007 | 34-03-01 §5.3 | ui | values | Filter on tail/label/group; pills All · Changed · Problems; Pause stops repainting, subscriptions stay | `Pause`
T-34-03-01-008 | 34-03-01 §5.4 | ui,msg | msg,res | Only rows in view and the open device's fields are subscribed; stale struck through, unknown "—", unreachable read shows badge and disables the control | `subscribe`
T-34-03-01-009 | 34-03-01 §6 | ui,drv | access,values | Control by shape+schema: reading → value; channel bool → switch (at once); enum → select; number → input+Set (+slider with `min`,`max`); other → Set… form; method none → Call; mutates → Call… confirm | `ChannelType`, `MethodType`
T-34-03-01-010 | 34-03-01 §6 | ui | access | No arming: every control ready when the view opens; protection = explicit write, confirm on mutating call, the grant | —
T-34-03-01-011 | 34-03-01 §6 | ui | values | A failed write shows a toast with the error kind and restores the last known value; the echo replaces the shown value | `kind`
T-34-03-01-012 | 34-03-01 §7 | ui | persist,res | Device slideover keeps "seen since opened" (GETs, SETs, events) in this browser only, last 50; PLC keeps no history | `50`
T-34-03-01-013 | 34-03-01 §9 | ui,plug | config | `GenericEndpoints` ui-sdk component embeds the table in a driver plugin's view, filter by group or kind | `GenericEndpoints`

### 34-04-01 — Overview

T-34-04-01-001 | 34-04-01 §2 | ui,core | msg | Overview reads `main:config`, `main:instances`, `main:packages`, `$links`, each driver's `$health`, `<system>:load`, `<system>:info`, `<system>:network`, and CALLs `<system>:log` every 10 s | `<system>`
T-34-04-01-002 | 34-04-01 §2 | ui | lifecycle | `<system>` = relayed driver of type `system`; without one, tiles and This PLC are left out, the rest stays | `system`
T-34-04-01-003 | 34-04-01 §4 | ui | values | "Needs attention" is computed from live state, not a copy of notifications; same after reload; order: tone, then newest | —
T-34-04-01-004 | 34-04-01 §4,§5 | ui | values,res | Thresholds: storage mount ≥ 90 % warning (≥ 95 % error); RAM ≥ 90 % warning; meter warning 90, error 95 | `90`, `95`
T-34-04-01-005 | 34-04-01 §5 | ui | access,res | Recent problems = `log { source: 'kapsle', limit: 5, minLevel: 'warn' }`; absent without `manage`; refreshed every 10 s while visible | `log`
T-34-04-01-006 | 34-04-01 §1 | ui | lifecycle | Overview shows state only; it raises no notifications of its own | —

### 34-04-02 — Drivers

T-34-04-02-001 | 34-04-02 §3.1 | ui,core | naming | List = every instance in `main:instances` + every left-out driver entry in `main:config`; `main` opens Config; non-relayed (`kv`, non-driver-kit) greyed | `main:instances`
T-34-04-02-002 | 34-04-02 §3.2 | ui,core | values | Status: running (state `running`, up, not degraded); degraded (`$health`); down (`failed`/`stopped`/`not-started` or down in `$links`); missing (left-out) | `not-started`
T-34-04-02-003 | 34-04-02 §3.3 | ui | naming | Origin column values `static`, `dynamic`, `builtin`; Configure not for built-in; Restart not for `main` | `builtin`
T-34-04-02-004 | 34-04-02 §4 | ui,plug | lifecycle | View = `inspector-driver` whose `for` = `driverTypeName`, else generic; plugin routes added under `/ui/apps/drivers/<driverId>/` when the driver is first opened | `driverTypeName`
T-34-04-02-005 | 34-04-02 §4 | ui,plug | lifecycle | `background` per relayed driver at startup, once per driver; cleanup when the driver leaves `$links` or its type changes | `background`
T-34-04-02-006 | 34-04-02 §5 | ui | lifecycle | Drivers app raises sticky error "down" and sticky warning "degraded" per driver, cancelled on recovery | `sticky`

### 34-04-03 — Logs

T-34-04-03-001 | 34-04-03 §3 | ui,core,auth | access,sec | `log` needs `manage` (17 §7); without it the app is in the menu with a notice and makes no call | `manage`
T-34-04-03-002 | 34-04-03 §2 | ui | naming | `/ui/apps/logs?source&level&driver&q`, line detail `/ui/apps/logs/<line>`; every filter in the URL; `<line>` = time and position, valid while loaded | `<line>`
T-34-04-03-003 | 34-04-03 §4 | ui,core | values | Sources from `$refs { type: 'system.logSource' }`, `kapsle` first; Level = `minLevel`; Driver = `instanceId` from `main:instances`, `kapsle` source only; Search is browser-side over loaded lines | `system.logSource`
T-34-04-03-004 | 34-04-03 §5 | ui,core | msg,time,res | Open: CALL `log { limit: 200 }`; Load older: `before: older`; Follow: CALL `log { since: cursor }` every 2 s while visible; `cursor-invalid` → reload without `since` | `since`, `before`, `cursor`
T-34-04-03-005 | 34-04-03 §5 | ui | res | At most 2000 lines loaded; following drops the oldest; polls only while on screen | `2000`
T-34-04-03-006 | 34-04-03 §5 | ui,core | values | A Debug view with `main.logging.level` above debug says those lines were never written | `main.logging.level`
T-34-04-03-007 | 34-04-03 §4 | ui | persist | Export saves loaded lines as filtered, NDJSON or text, by the browser | `Export`
T-34-04-03-008 | 34-04-03 §7 | ui | values | Line detail "Same correlation" filters across instances by `correlationId` | `correlationId`

### 34-04-04 — Config

T-34-04-04-001 | 34-04-04 §1 | ui,core | config | Config edits `drivers:` and `apis:` via `main` and plugin-app instances; not `main:` settings, not packages, not nested plugins (edited in the entry) | `main:`
T-34-04-04-002 | 34-04-04 §2 | ui | naming | URLs `/ui/apps/config[/drivers/<id>|/apis/<id>|/apps|/history[/<revision>]]`; new entry `new?type=…` | `new?type=dali`
T-34-04-04-003 | 34-04-04 §3 | ui,core,auth | access | `describe`,`validate`,`revisions`,`revision` need `manage`; `apply`,`rollback`,`restart`,`reload` need `administer`; `apply`,`rollback` also `proof`; static mode = read-only | `administer`
T-34-04-04-004 | 34-04-04 §4.2 | ui,core | values | Entry form rendered from `describe(kind, type).forms.config` by 06 §4 rules; `inspector-config` plugin replaces it by module type | `forms.config`
T-34-04-04-005 | 34-04-04 §4.2 | ui,core | values,sec | `sensitive` member shows "•••• set" + Replace; leaving it alone sends the ref back, typing stages a plain value; never copy button or export | `{ $secret }`
T-34-04-04-006 | 34-04-04 §4.2 | ui,core | naming | New id `^[A-Za-z0-9_-]+$`, not reserved (`main`, `bootstrap`), not in use in either file; an existing id cannot change (rename = remove + add, loses KV namespace) | `^[A-Za-z0-9_-]+$`
T-34-04-04-007 | 34-04-04 §4.3 | ui,core | values | Every edit runs `checkValue(schema, draft, { limits: 'binding' })` in the browser; `validate`/`apply` ask `main`, the full check; local never replaces main | `limits: 'binding'`
T-34-04-04-008 | 34-04-04 §6 | ui | persist,sec | One draft per node `{ baseRevision, set, remove }`; stored in user data `app.config.draft` (auth) or `localStorage`; holds plain new `sensitive` values | `app.config.draft`
T-34-04-04-009 | 34-04-04 §6 | ui,core | lifecycle | Stale draft: `config.revision` ≠ `baseRevision` → page banner, Apply would answer `conflict`; Rebase keeps draft's side of an entry changed in both | `Rebase`
T-34-04-04-010 | 34-04-04 §7 | ui,core | lifecycle | Apply: confirm with `ReloadPlan` in words, warning per stopping driver, drop warning if own api touched (`hello.apiId`), then `main:apply(changeset + baseRevision)` with `proof` | `ReloadPlan`
T-34-04-04-011 | 34-04-04 §7 | ui,core | msg | `apply` answers `invalid` / `conflict` / `busy` / `applied`; progress from `config.reload.phase`; `done` → flash, any `failed` → one sticky naming instances | `config.reload`
T-34-04-04-012 | 34-04-04 §8 | ui,core | persist | History from `revisions`; diff via `revision({ revision })` (refs only); Roll back = revision as whole candidate through `rollback({ revision, baseRevision })`, ignores the draft; no "who" | `rollback`
T-34-04-04-013 | 34-04-04 §9 | ui,api | persist,access | Apps tab writes `$ext.inspector.shared.apps` (needs `administer`; no draft, no revisions, not locked by static mode); removed instance's data stays | `shared.apps`

### 34-04-05 — Plugins

T-34-04-05-001 | 34-04-05 §3 | ui,core | values | List = `main:packages` (three roots); status words from `PackageStatus`; a package with `pending` shows `staged` (info) | `pending`
T-34-04-05-002 | 34-04-05 §3 | ui,core | lifecycle | Action bar shows while `packages.pending`; staging is the server's, no UI draft, a second tab sees the same bar | `packages.pending`
T-34-04-05-003 | 34-04-05 §4.1 | ui,core | access | Source allows: `builtin` nothing; `system` enable/disable; `user` update/remove/enable/disable; all writes off when locked, below `administer`, or `busy` | `source`
T-34-04-05-004 | 34-04-05 §4.2 | ui,core | values | Remove/Disable confirm names `usedBy` entries (each left out after restart); static entry refuses `in-use`; `keptOutside` plugins give a notice, no count | `usedBy`, `keptOutside`
T-34-04-05-005 | 34-04-05 §5 | ui,api,core | msg,sec | Install: Source (npm name+range, or `.tgz` via `$upload` + `/upload`) → Inspect (`inspectPackage`, writes nothing) → Install and stage (`installPackage`, `administer` + `proof`) with the same source/ref | `inspectPackage`, `$upload`
T-34-04-05-006 | 34-04-05 §5 | ui,core | values | Non-`active` report offers no Install; answers `not-active`, `npm-failed`, `busy`, `plugins-locked` (cannot happen) | `not-active`
T-34-04-05-007 | 34-04-05 §6.1 | ui,core | lifecycle | Restart… confirm lists staged changes, says all drivers and apis stop and the connection drops; OK = `restartDaemon` with `proof` | `restartDaemon`
T-34-04-05-008 | 34-04-05 §6.2 | ui,core | lifecycle | Discard = `discardStaged`; Roll back packages = `rollbackPackages`, offered only when `packages.hasPrevious` | `hasPrevious`
T-34-04-05-009 | 34-04-05 §6.3 | ui,core | lifecycle,res | A restart resolves no plugin (lazy): statuses read `unresolved` until Check plugins calls `describe` per plugin, four at a time | `describe`
T-34-04-05-010 | 34-04-05 §7 | ui,core | config | Locked (`packages.locked`): every write disabled; `declared` shown; `plugins-drift` issue as alert; readings, Check plugins and Restart still work | `plugins-drift`

### 34-04-06 — Console

T-34-04-06-001 | 34-04-06 §3 | ui,auth | access | Console needs `manage` on the node; below it the page shows a notice; each send is still decided by acl and access marks | `manage`
T-34-04-06-002 | 34-04-06 §2 | ui | naming,sec | URL `/ui/apps/console?address&method&payload` only fills the composer; a link never sends, even a GET | `address`, `method`, `payload`
T-34-04-06-003 | 34-04-06 §4 | ui,api | msg,time | Composer: Address, Method (GET/SET/CALL/SUBSCRIBE), Payload (JSON), Options (`since`, `returnFields`), Timeout default `limits.defaultTimeoutMs`, max `maxTimeoutMs`; Enter never sends | `defaultTimeoutMs`
T-34-04-06-004 | 34-04-06 §4 | ui | values | Payload check is advisory (`checkValue`); only invalid JSON blocks Send | `checkValue`
T-34-04-06-005 | 34-04-06 §4.1 | ui,auth | access | Send: no access → disabled with reason; `effect: 'mutates'` or SET/CALL on an unlisted address → confirm; field with `proof` → extension's proof; else at once; GET/SUBSCRIBE never confirm | `can`, `proof`
T-34-04-06-006 | 34-04-06 §5 | ui | persist,res | Transcript: 500 lines, oldest dropped, memory only, gone when app left; marks `→` `←` `◇`; Raw wire shows JSON frames | `500`
T-34-04-06-007 | 34-04-06 §5 | ui | values | Errors shown as received (`kind`, `domainErrorKind`, `detail`); `internal-error` shows only its `ref` | `ref`
T-34-04-06-008 | 34-04-06 §5 | ui,msg | msg,time | A CALL over 1 s shows progress read from `$getCallProgress.<id>` | `$getCallProgress`
T-34-04-06-009 | 34-04-06 §6 | ui,api | msg,res | Subscriptions panel with Stop (`UNSUBSCRIBE`); leaving the app stops all; counts toward `maxSubscriptions`; `seq` jumps are not loss | `maxSubscriptions`
T-34-04-06-010 | 34-04-06 §7 | ui | persist,sec | Recent: last 50 sent requests in `localStorage`, never on the server (payload may hold a secret) | `localStorage`

## Coder findings

Tags: [V] stated in a doc, [I] inferred, [GAP] docs silent. Format: id | severity | doc § | kind | what is unclear | what a coder must guess | suggested clarification.

### Access and the session's grants

C-ui-001 | blocker | 34 §6, 34-02-03 §5 (`can`), 34-04-06 §3, 34-04-03 §3, 34-04-04 §3 | hidden-dependency | `can(address, op)` is "access marks and the session's grants" [V 34-02-03 §5], and three apps need "`manage` on this node" [V]. But no wire message gives the SPA its grants: server hello holds `session` (an id) and `limits` [V 33 §2]; `auth_ok` holds `principal, level, exp` [V 30 §9.1]; `acl` `afterIntrospect` drops only fields below `read` [V 30 §5.3]. "On this node" has no address to pass to `can`. [GAP] | Where grants come from; how "manage on this node" is evaluated; what happens on a stale grant (30 §5.3 "grants change … replaced"). Without it the disabled-with-marker rule (34 §6) cannot be built; the fallback is "try and show the refusal", which is a different UX | Decide one source, e.g. `$ext.auth.me` GET/SUBSCRIBE → `{ principal, level, grants: Grant[] }` owned by 30, and `can(address, op)` = the 30 §5.3 formula run in the browser; define `canNode('manage')` = privilege of a `site` or `node:<apiNode>` grant.

### Proof and confirm

C-ui-002 | major | 34-03-01 §6, 34-04-04 §7, 34-04-06 §4.1, 34 §4.4, 34-02-03 §4 (`proof`) | ordering | Docs say proof comes "before the request" / "before the send" [V]. In 30 §8.2 the nonce is issued by the server in a `proofNeeded` answer to a first attempt, and a proof is bound to address, method and args [V]. So the UI cannot prove first. `ProofRequest`, `Proof` are not defined; who retries and with which `id` is not said. [GAP] | Whether `host.client.call` hides the round trip (send → `proofNeeded` → `ext.proof(req)` → resend), and whether the confirm dialog comes before or after the proof prompt (34-04-04 §7 says "the confirm's OK goes through proof") | One rule: the client wrapper sends without proof, on `{kind:'auth',code:'proofNeeded'}` calls `ext.proof(req)` and resends; confirm first, then proof, one retry only. State `ProofRequest = { kinds, nonce, exp, address, method }`.

C-ui-003 | major | 34-04-06 §4.1, 34 §6, 09 §4 | ambiguous-term | Console confirms when "`effect: 'mutates'`, or SET or CALL on an address no introspection lists" [V]. `FieldEntry.effect` exists for methods only; a channel's SET is mutating by shape and has no `effect` [V 09 §4, §3.1]. Read literally, a SET on a listed channel (the §2 example `ONB:2.unipi.ro.04`, a relay) is sent at once. | Whether a Console SET on a listed channel confirms (34 §6 says only methods confirm, and generic switches act at once) | Say it: "SET on a listed channel never confirms, like the switch in 34-03-01; CALL with `effect: 'mutates'` and anything unlisted does".

### Stored client data

C-ui-004 | major | 34 §5, 34-02-03 §10, 34-04-04 §4.2 | inconsistent-inside-doc | Keys must match `[a-z0-9._-]{1,64}` [V 34 §5]. The driver prefix is `driver.<pluginId>.<driverId>.` [V 34-02-03 §10], and driver ids may be upper case — `ONB`, `EXT` in the examples, `^[A-Za-z0-9_-]+$` in 34-04-04 §4.2 [V]. A driver `ONB` makes an illegal key. Also unclear: does the 64 count the prefix? (`driver.acme.heatpump.dali1.` + key). Instance id grammar and who makes the id are not defined (`roof` in 34-02-03 §8). | Key escaping (lower-case, encode, or hash), whether 64 includes the prefix, how an instance id is made | Make the grammar `[A-Za-z0-9._-]{1,64}` for the key and say "prefix included"; or fix the prefix as `driver.<pluginId>.<lowercased id>`; define instance id = slug of label, unique in the app, `[a-z0-9-]{1,32}`.

C-ui-005 | major | 34-04-04 §6, 34 §5, 10 §7 | hidden-dependency | The draft is "user data `app.config.draft`" and "holds new plain values of `sensitive` members" [V]. User data goes to `ctx.kv` → `api.<apiId>` in the normal KV file; only a `set` with `sensitive: true` goes to the `0600` secrets file and stays out of backups [V 10 §7]. 34 §5 never uses `sensitive`. So plaintext secrets land in the normal database and backups. Also the draft can pass the 64 KiB value limit (several whole entries); the error path is not designed. [GAP] | Whether the extension marks the draft key `sensitive`; what happens at 64 KiB; how often the draft is written (each edit? debounce?) | State: the key `app.config.draft` is stored with `sensitive: true`; the draft is written on Validate/Apply-open or after a debounce of N s; above 64 KiB the app keeps it in memory and shows a banner "draft not saved".

C-ui-006 | major | 34-04-04 §9, 34 §5, 34-02-03 §10 | missing-example | All app instances are ONE key, `$ext.inspector.shared.apps`, written whole by Save [V]. Two admins editing = last write wins; no revision or compare-and-set. "Its `app.<appId>.<instance>.*` data stays until cleaned (34-02-03 §10)" — §10 has no cleaning rule. Value is ≤ 64 KiB for all instances together. [GAP] | Conflict handling, who cleans, the size ceiling | Either per-instance keys (`shared.apps.<instance>`) or a `rev` field checked on SET; say "orphan data is never cleaned in v1".

C-ui-007 | minor | 34 §5 | unbounded | No limit on the number of user keys, nor on SUBSCRIBEs a tab holds per key. KV is fully memory resident [V 10 §8]. | Whether a plugin may write many keys (`host.data` is open to every plugin) | Cap keys per user (e.g. 256) and name the error code.

### Live values and the generic view

C-ui-008 | major | 34-03-01 §5.1, §5.3 vs §5.4 | inconsistent-inside-doc | "Only what is on screen is subscribed: the rows in view" [V §5.4]. But a section shows "a status badge when its devices' reads answer `unreachable` or are stale" [V §5.1] and the pills Changed / Problems filter all rows [V §5.3]. Off-screen and collapsed rows have no values. "In view" is not defined (virtualised rows? debounce on scroll? many SUBSCRIBE/UNSUBSCRIBE per scroll?). Fields with `subscribe: false` (e.g. `debounce`, `directSwitch` in 09 §4) can never be subscribed: when are they GET? | Which rows are subscribed, how fast the set changes, how non-subscribable fields are read and refreshed | Rule: a driver with ≤ N rows (say 200) subscribes all; above, subscribe the viewport ± 1 page with 250 ms debounce and the section badge uses only subscribed rows (say so); fields with `subscribe: false` are GET once when the row/device opens and after each SET echo.

C-ui-009 | major | 34-03-01 §5.4, §5.2, 34-02-02 §9.4 | undefined-type | "Stale" and "unknown" come from where? 08 §2 makes staleness a driver's choice; the only convention is hw-modbus-kit's `polled: { readAt, stale }` member [V 12 §3], and 09 §3.1's `DI` example puts `stale` in the struct. The generic view "knows no kind" [V 34-03-01 §1]. How "no value yet" arrives on the wire (absent? `null`? error?) is not said in 34. And a Value column for a struct `@` such as `{ value, counter, polled }` is undefined ("`@`'s value with its unit"). [GAP] | Which member names the generic view recognises, how a struct is shown in one cell, what "unknown" is on the wire | Rule: the generic view treats a member named `polled` of shape `{ readAt, stale }` as the liveness of its parent; a struct `@` shows its first member named `value` (else `JSON` one line); unknown = GET answers `ok` with `null` / no value — cite the 08 §2 representation.

C-ui-010 | minor | 34 §3 vs 34-04-01 §2 | inconsistent-inside-doc | "Subscribe what is on screen" [V 34 §3] but the connect sequence subscribes `$introspect` of EVERY linked driver at once; Overview adds `$health` of every driver, three `main:*` readings and the `<system>` readings [V]. After a `setLang` all introspections are fetched again [V 32 §3 — not mentioned in 34]. | Whether the first set is eager (all drivers) or lazy | Say "introspection of all linked drivers is held from connect; values only for screens open" and give the lang-change refetch rule (see C-ui-013).

C-ui-011 | minor | 34-03-01 §5.1 | ambiguous-term | "`driver` is always the last section" and "a group with one device is a plain row" [V]. A `driver` group with a single method (`rescan`) is both; and `driver` is a convention of 09 §3.8, not a reserved id. | Order and shape of a one-method `driver` group | "The group with id `driver` is always a section, even with one device, and last."

C-ui-012 | minor | 34-03-01 §3 | undefined-type | Meta line is read "from the `main` driver's `instances` and `plugins` (03 §2.3)" [V]; 03 §2.3 declares `config`, `instances`, `packages` (and says "all four are subscribable"). There is no `plugins` reading. | Whether `plugins` means `packages[].plugins` | Cite `packages` and its `list[].plugins`.

### Health and status

C-ui-013 | major | 34-04-01 §4, 34-04-02 §3.2, 34-03-01 §3 | undefined-type | The UI reads "a driver's `$health` degraded" and a "health detail" [V]. 05 §3 says the `$health` value's "shape and meaning are that driver's own business" [V]. In practice 11 has `state: 'unknown'|'probing'|'online'|'degraded'|'offline'`, 16 says "reports `degraded` with a one-line diagnostic", 18 aggregates. No common shape, and no defined first value when a driver never emitted (the api's read after SUBSCRIBE). [V 05 §3; GAP] | The shape to test for "degraded"; the text for the detail; what a driver that never emits looks like (running?) | Define `Health = { state: 'online'|'degraded'|'offline'|'unknown', detail?: LocalizedText }` in 05 or 09, and say a driver that never emits is `online`. (Owner: 05/09, not 34.)

C-ui-014 | minor | 34-04-02 §3.2, 34-04-01 §4 | inconsistent-inside-doc | Drivers maps `failed`, `stopped`, `not-started` to down; Overview lists only `failed` or `stopped`. Instance state `stopping` (03 §2.3) is mapped by neither. A `running` driver that is not in `$links` because it is not driver-kit has no status. | A coder picks different words in the two apps | One shared table `statusOf(instance, links, health)` in 34-02-02 §8.

C-ui-015 | minor | 34-04-01 §4, §5 | inconsistent-inside-doc | Storage row: tone column says warning, text says "(≥ 95 % error)". RAM row: only warning at 90 although the RAM meter turns error at 95. | Tone of storage ≥ 95 % and RAM ≥ 95 % | One line: "warning ≥ 90, error ≥ 95 for both".

C-ui-016 | minor | 34-04-01 §2, §3, §5 | inconsistent-inside-doc | `<system>:info` is "GET once, SUBSCRIBE" [V], but 17 §3 declares it `subscribe: false` [V]. `hardware` (model, serial) is absent when 17 §3.1 has no hardware link, but the header line and This PLC always show "Unipi Patron M207". "Address (the first non-loopback IPv4)" uses `family: string` whose values 17 §5 does not list. | How to render an absent model; the family literal | GET once; "model: —" when absent; compare `family === 'IPv4'` only after 17 fixes the literal.

### Logs

C-ui-017 | major | 34-04-03 §5 | hidden-dependency | Logs says "while `main.logging.level` is `info` — the list says such lines were not written, with the level shown" [V]. `main:` settings are static-file only and "not in the `config` reading (03 §2.3)" [V 34-04-04 §1, 02 §4]. No endpoint gives the level. [GAP] | Where the SPA reads the level | Add `logging.level` to `<system>:info` or `main:config`, or drop the sentence and say "a Debug view with no lines may be empty because the daemon level is higher".

C-ui-018 | major | 34-04-03 §4, §6, §7 | ambiguous-term | The line's instance is "as it wrote it (`main`, `api ws`, `dali1`)" [V]; the log field is `instanceId`, "the driver/api id from config", absent for `main` [V 07 §3.5]. A driver and an api may share an id (03 §2.2). So `api ws` cannot be built from a log line; the Driver filter (`instanceId`) cannot separate `drivers.x` from `apis.x`; `main` lines cannot be filtered; Config's "Logs" action for an api has the same problem. `<line>` in the URL ("time and position") has no format; the cursor is opaque (17 §7). | What text the instance column shows; how an api is filtered; the `<line>` token | Show `instanceId` as is; the Driver filter lists ids from `main:instances` and sends `instanceId`; state "id clash shows both"; define `<line>` = the line's `cursor`-free key `<epoch-ms>.<index>`.

C-ui-019 | minor | 34-04-03 §4 | undefined-default | Level control offers Error·Warn·Info·Debug [V]; 07 §3.6 has six levels (`trace`, `fatal` too). `fatal` lines pass `Error` but the tone of `fatal`/`trace` is not set. | Tone and filter for `fatal`, `trace` | Table: fatal and error → error tone; trace → neutral; add Trace to the control only if the daemon level allows.

C-ui-020 | minor | 34-04-03 §5, 34-04-01 §2 | unbounded | Follow polls "every 2 s while visible" and Overview every 10 s; no deadline per call and no rule against overlap if one `log` call takes more than the interval (journal read). Several tabs multiply it. | Timeout and overlap | "One call in flight per poller; the next starts `interval` after the last answer; deadline = `defaultTimeoutMs`."

### Config and apply

C-ui-021 | major | 34-04-04 §6, §7 vs 03 §2.4 | undefined-type | `Draft.set: Record<InstanceKey, Entry>` is called "a Changeset's `set`" [V], but `Changeset` is `{ baseRevision, drivers?: { set?, remove? }, apis?: {…} }` keyed by `Id` [V 03 §2.4]; `InstanceKey` is `drivers.<id>`. `ReloadPlan` values are `start|stop|change|links` and unchanged instances are absent [V 03 §2.4]; the confirm shows "Restart · Start · Stop · Relink · Not touched" and "a warning for each driver that stops" [V 34-04-04 §7]. | The key conversion, `change` → Restart (does it stop? yes, but is it `stop`?), where "Not touched" comes from (instances minus plan) | Add `toChangeset(draft)` and a table: `start`→Start, `stop`→Stop, `change`→Restart (stops, warn), `links`→Relink, absent→Not touched.

C-ui-022 | minor | 34-04-04 §7 | not-testable | `ReloadProgress.phase` also has `rejected` (03 §3.2) — a `reload` rejected after a hand edit. The banner text lists "prepare · commit" and `done`; `rejected` has no UI. | Banner for `rejected` | "rejected → error banner with the issues from `config.issues`".

C-ui-023 | minor | 34-04-04 §6 | ambiguous-term | Rebase: "an entry changed in both stays the draft's and is marked" [V]. What the mark is; and a kept `{ $secret: ref }` in the draft may point to a ref the other tab replaced (03 §4: a ref is kept only while a revision uses it). | Mark; ref behaviour | "marked `changed elsewhere` (warning dot); a kept ref no longer valid shows the member as empty".

C-ui-024 | minor | 34-04-04 §4.2 | ambiguous-term | Remove "names what links to it, from `instances[].links`" [V]. `links` is the resolved list with `'*'` expanded, so removing any driver "is linked" by every `drivers: ['*']` api. | Noise | Name only apis/drivers whose config names the id explicitly, or collapse `*`.

C-ui-025 | minor | 34 §3, 34-04-04 §7, 03 §7 | inconsistent-inside-doc | Reconnect backoff is 1, 2, 5, 10, 30 s (34 §3). 03 §7 step 4 shows an "api unreachable" page after 30 s. A restart of the whole daemon (Plugins) can take longer than 30 s. Does the SPA keep trying after that page? | Behaviour after the page | "The page stays and the reconnect loop continues at 30 s."

### Plugins and loading

C-ui-026 | major | 34-04-05 §5, §10, 33 §2 (Limits), 33 §9 | hidden-dependency | "up to `upload.maxBytes`" and test "a `.tgz` above `upload.maxBytes` is refused before upload" [V]. The server hello `limits` has four fields; `upload.maxBytes` is not one [V 33 §2]. Also the ref lives 10 min [V 33 §9]; Inspect → read report → Install can take longer, then `upload-unknown`. | Where the SPA learns the max; what to do on an expired ref | Add `upload: { maxBytes, maxRefs }` to `Limits`; on `upload-unknown` Install silently re-requests and re-uploads, or the report says "valid until HH:MM".

C-ui-027 | major | 34 §4.3, 34-02-03 §7, §8, 34-04-05 §6.1 | lifecycle | `plugins.json` is fetched once at start (§8 step 1) and plugin modules are imported once. After `restartDaemon` the SPA "reconnects" [V 03 §7] but nothing says it re-fetches `plugins.json` or reloads the page. A plugin updated from 1.4.0 to 1.4.2 would keep running the old module and the old menu until a manual reload; the new `index.html`/import map (daemon upgrade) could point to vanished hashed files. | Reload rule after reconnect | "On a reconnect whose server hello differs (`kapsleVersion`, or `plugins.json` ETag), `location.reload()`." State the check.

C-ui-028 | major | 34-02-03 §3, 34-04-04 §4.2 | ambiguous-term | `inspector-config` has `for` = "a module type, an app id or a ws-extension id" [V] — three namespaces in one field. `auth` is both a driver type (`driver-auth`) and a ws-extension id [V 34-02-03 §2 "`@kapsle/auth`'s driver, ws-extensions"]; the plugin cannot say which. 34-04-04 §4.2 resolves by position, so one plugin would replace both forms. | Which `for` wins; can one plugin serve two | Add `forKind: 'driver' | 'api' | 'ws-extension' | 'app'` or prefix (`ws-extension:auth`).

C-ui-029 | minor | 34-02-03 §11 vs 34-04-05 §6.3 | inconsistent-inside-doc | §11: `plugin.js` throws at `resolve` → "Plugins shows `load-failed`". 34-04-05 §6.3: statuses read `unresolved` until `describe`; `PluginStatus` is "as the main driver last resolved it" (04 §7) — the api worker's `resolve` (inspector extension) is another process and reports nowhere. | Whether the api's failure reaches Plugins | "Plugins shows `load-failed` only after Check plugins; the api's own failure is logged and the plugin is absent from `plugins.json`".

C-ui-030 | minor | 34-02-03 §8, §4 | ambiguous-term | "apps with an instance at start" [V]: is a `fixed` plugin app an app with an instance? `AppHost.instance` for it has no id or config. | `instance.id` of a fixed app; start-up import | "A fixed app has one implicit instance with id = appId".

C-ui-031 | minor | 34-02-03 §9, §11, 34-02-01 §4.3 | undefined-error | A deep link to an app id or an instance id that does not exist (package removed, instance deleted) is not in the failure table. | Page shown | "Not found" page with link to Overview, host banner none.

C-ui-032 | minor | 34-02-03 §5 | undefined-type | `AppHost.instance.config: unknown // config already checked` forces a cast (basics/02 §1.2 bans `as`); `ConfirmRequest`, `DataScope`, `ProofRequest`, `Tone`, `AppRoute`, `KapsleClient` signatures are not defined. Package is M3.15 (34-02-03 §13), so only the cast rule is in scope. | How a plugin gets typed config | `defineInspectorApp<C>({ config: ValueType<C>, … })` gives `host.instance.config: C`. (Rest → M3.15.)

C-ui-033 | minor | 34-04-05 §2 | ambiguous-term | `/ui/apps/plugins/install` and `/ui/apps/plugins/<package>`: an npm package literally named `install` collides; scoped names contain `/`. | Route order | Reserve: packages are always `…/package/<name>`, or `install` becomes a query.

C-ui-034 | minor | 34-02-03 §7, §2 | hidden-dependency | `/ui/plugins/<package>@<version>/…` is cached as immutable [V]. Reinstalling the same version with changed files (developer loop, `.tgz` upload of the same version) serves stale code. | Cache rule for a rebuilt same version | "Version in URL = `version` + 8 chars of the `integrity`".

### Language and settings

C-ui-035 | major | 34-02-03 §4, §8, 32 §2–3 | ordering | The language setting is user data (`settings.l10n.lang`) with auth [V], but user data is readable only after `auth_ok` / server hello; `lang` must be in the hello [V]. 32 §2 gives a fallback (Accept-Language). After `setLang` the client "fetches introspection again … and every value it shows" [V 32 §3]; 34 never says so. Theme has the same flash (wrong theme until user data arrives). | First hello has no `lang`; when `apply` runs; who refetches | "At startup `apply` runs after the user data read; l10n's `apply` sends `setLang`; the SPA refetches every held `$introspect` and re-reads open values on `lang`."

C-ui-036 | minor | 34-02-01 §8 | not-testable | `Time: now (< 1 min)` and "Yesterday 11:40" need an injected clock and the session's language list (`host.t` takes only `LocalizedText`). basics/02 §4.2 | Where "now" comes from | "Formatting takes `(Date, langs, now)` with `now` from a monotonic-based clock injected".

### Console

C-ui-037 | minor | 34-04-06 §5 | unbounded | "Limit: 500 lines" but one line can hold an introspection payload (no server limit: "an introspection can be larger" [V 33 §3]); Pause holds events "up to the limit" — which limit and what drops. Export "NDJSON of the raw frames" while the transcript holds summaries. | Memory bound and overflow | "Also 8 MiB total; Pause holds ≤ 500 events then drops the oldest and shows a count; Export = frames kept for the loaded lines."

C-ui-038 | minor | 34-04-06 §5 | undefined-error | `$getCallProgress.<id>` exists only while the call runs [V 05 §7.2]; a read that races the response answers `unknown-address`. The line "updates and ends with the response" — is that error shown? | Error vs ignore | "`unknown-address` on a progress read is ignored; the shape is `{ progress, description? }`."

C-ui-039 | minor | 34-04-06 §4 | undefined-default | "Timeout: ms, default `limits.defaultTimeoutMs`, at most `maxTimeoutMs`": above max is clamped silently by the server [V 33 §5] but the field says "at most". | Clamp or refuse | "The field refuses above max (inline error)".
