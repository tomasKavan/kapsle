# 34 — Inspector UI

## 1. Scope

The Inspector is the SPA that makes a running node observable, testable and configurable — in that order of confidence. The other end of its controls is plant equipment, so nothing writes by accident (§6).

It is a client of the WS API (33) and speaks only what any client may: no private channel, no privileged endpoint. It is served and stored by its own WS extension, `inspector` (§2).

This file holds what every part of the Inspector shares. The UI itself — layout, visuals, components, driver views and apps — is designed in the folder [`34-Inspector-UI/`](34-Inspector-UI/), indexed in §7.

**Users**

| User | Typical moment | Top tasks |
|---|---|---|
| Installer | commissioning a new PLC | add drivers, commission DALI, test I/O, install plugins |
| Maintainer | "something stopped working" | what is down, logs, last change, roll back |
| Driver developer | building a driver | introspection, call any endpoint, watch values |
| Power user | a rare change | one setting, one value |

**Journeys** — every screen serves at least one.

| # | User | Journey |
|---|---|---|
| J1 | Installer | First start: bootstrap form → Inspector → add a driver in Config → validate → apply → it runs |
| J2 | Installer | Install a plugin: Plugins → npm or `.tgz` → inspect → stage → restart → its driver type is offered |
| J3 | Installer | Commission DALI with its driver view: scan → assign addresses → identify → groups → test |
| J4 | Installer | Test wiring: a driver's endpoint table → switch a relay → watch an input change |
| J5 | Maintainer | "Hall lights don't work", on a phone: Overview → dali1 → logs → revision diff → roll back |
| J6 | Maintainer | Update a plugin, see the driver fail, roll the packages back |
| J7 | Developer | Debug a driver: introspection → Console: SUBSCRIBE, CALL with args, see the messages |
| J8 | Power user | Change a driver's setting; own preferences in the user menu |
| J9 | Installer | Set up logins: Access → first admin → log in → add users and roles |

**Not in v1:** home devices (Home UI, #39; an Inspector view may reuse it later) · remote PLCs from one Inspector (needs 30's multi-node model) · a PLC shell (M5 or later) · inspecting `kv` (not relayed, 29 §6) · drivers not built on driver-kit (the WS API ignores them, 33 §5).

## 2. The `inspector` extension

The SPA, its plugins and its data come from one WS extension (33 §7), package `ui`, plugin id `inspector`.

```yaml
apis:
  ws:
    type: ws
    drivers: ['*', main]
    publicUrl: https://byt3.t86.cz:8401
    extensions:
      - { use: auth, config: { idp: auth } }
      - { use: acl,  config: { idp: auth } }
      - { use: inspector }                       # after auth and acl
```

| Hook | Does |
|---|---|
| `configure` | builds the list of the browser plugins (34-02-03 §7) |
| `httpRoutes` | `/` → 302 `/ui/` · `/ui/*` the SPA, any other path `index.html` · `/ui/plugins.json` the browser plugins (§4.3) · `/ui/plugins/<package>@<version>-<key>/<path>` their files |
| `onConnection` | sends `{ type: 'inspector', build }` (§3) |
| `apiAddresses` | `$ext.inspector.user`, `$ext.inspector.shared` and the keys under them (§5) |
| `onApiRequest` | answers them from `ctx.kv` (33 §7) |

- **No auth on HTTP.** The SPA and every plugin module load without a session; data and control need one. Hashed assets are cached as immutable, `index.html` and `plugins.json` are not.
- **Without the extension** a WS API serves no UI — a provisioned node may run headless.
- **Plugin files.** `inspector` resolves each `inspector-*` plugin through `ctx.plugins` to its descriptor (§4.3) and serves only the directories its `module` and `styles` name, found by `locate` (04 §6.2). The version and the content key in the URL let every plugin file be cached as immutable. The browser module itself is never imported in the daemon (34-02-03 §7).
- **Config** is empty in v1. What an admin sets once may move here from shared data (§5) when the screens show it.

## 3. Connection and session

```
GET /ui/                 SPA, then GET /ui/plugins.json
WS  /ws                  same origin as the page — 30 §9.1
→ hello { v: 1, client: 'inspector/<version>', …keys from inspector-extensions, e.g. lang }
   auth: a cookie → auth_ok at once; none → 4401 → the auth inspector-extension sends the browser to /auth/login (30 §7.2, §7.3)
← inspector { build }                                      // id of the running plugin set, from the `inspector` extension
← hello { apiId, kapsleVersion, session, limits }
→ SUBSCRIBE $links, then <driver>:$introspect of each linked driver (05 §5)
```

- **Subscribe what is on screen.** Leaving a view unsubscribes it. Backpressure and coalescing are the server's (33 §6.3).
- **A driver down in `$links`** freezes its values on screen (stale style) and shows a banner; up again, the fresh reads (33 §6.2) replace them.
- **A device in `$unreachable`** (09 §3.15; subscribed with `$introspect`) shows an unreachable badge, its values in stale style.
- **Introspection changes** (09 §6) update an open view in place; a removed device shows as gone, not as an error.
- **Connection lost:** a "disconnected" banner, every control disabled, reconnect with `reconnect: { minMs: 1000, maxMs: 30000 }` of `createClient` (33 §3.1), which also resubscribes. A config apply that touches the SPA's own api follows 03 §7.
- **After a restart the page reloads itself** when the `build` it is sent differs from the one in the `plugins.json` it loaded, so it never runs old plugin files (34-02-03 §7). The first connection is checked too: the daemon may restart after it served the file.
- **No optimistic state.** The UI shows only values the server sent. A control that sends a write shows it as pending; a failed `SET` shows its error kind (`unreachable`, `forbidden`, `timeout`…); an unknown outcome shows "not confirmed" and reads the value once (05 §8).
- **Session renewal** belongs to the auth inspector-extension (30 §9.1): the lifetime comes from the auth config, the extension renews silently at half of it. When renewal fails the browser goes to the login **page** `/auth/login` (30 §7.2, §7.3) — not an overlay — and an unsaved config draft is kept for after the login. The close codes are 33 §2's one list.

## 4. Modules

### 4.1. Kinds

Everything the Inspector shows is a module of one of four plugin kinds, owned by `ui` (04 §5.2). A built-in module is the same contract, shipped inside `ui`.

| Kind | Built-in | Chosen by | Shown |
|---|---|---|---|
| `inspector-driver` | `generic`, for every driver without a view of its own | the driver's `driverTypeName` | in the Drivers app, for that driver |
| `inspector-app` | Overview, Drivers, Logs, Config, Plugins, Console; Access (ships with `driver-auth`) | the user | in the main menu |
| `inspector-config` | no plugin: the generic form, drawn from the schema (06 §4), is a part of the Config app | module type, app id or ws-extension id | in Config, for that entry |
| `inspector-extension` | `l10n` (32 §3a); `auth` (ships with `driver-auth`) | a ws-extension id in the api's list | no screen of its own: hooks and slots (§4.4) |

- **Two plugins for one target** (two `inspector-driver`s for `dali`): the one of a built-in package is used; without one, none is, and the target falls back as below. The Inspector shows a notice, and the packages stay `active` (34-02-03 §7).
- **A plugin that fails to load** falls back to the built-in for its target, with a notice. The built-ins are fatal if broken, as every built-in (04 §7).
- **A config plugin never writes.** It produces a value; Config sends it through `main`'s `validate` → `apply` (03 §3).

### 4.2. Apps

An app's descriptor carries its menu entry, its `instances` and, unless `fixed`, the schema of an instance's config — so the menu and the config forms need no browser code. Its browser module brings routes under the app's namespace `/ui/apps/<appId>[/<instance>]` and an optional `background` hook for badges and notifications (34-02-03 §3, §4, §9).

| `instances` | Means |
|---|---|
| `fixed` | one, no config |
| `single` | one, configurable |
| `multi` | many, each with its own label and config |

| App | `instances` | Journeys |
|---|---|---|
| Overview | fixed | J1, J5 |
| Drivers | fixed — hosts the `inspector-driver`s | J3, J4, J5, J8 |
| Logs | fixed | J5 |
| Config | fixed — hosts the `inspector-config`s | J1, J5 |
| Plugins | fixed | J2, J6 |
| Console | fixed — raw GET, SET, CALL, SUBSCRIBE on any address the session sees | J7 |
| Access | fixed — auth setup, users, roles, clients, sessions; ships with `driver-auth` | J9 |

App instances (`single`, `multi`) live in shared data (§5) and are edited in Config's Apps tab (34-04-04 §9).

### 4.3. Loading

A plugin of each `inspector-*` kind has two parts (34-02-03 §2):

| Part | Imported by | Holds |
|---|---|---|
| descriptor — the manifest's export | the daemon (04 §5.1) | `meta`, the target (`for`), the browser `module` and `styles`; an app's menu, `instances` and config schema |
| browser module | the SPA | the code: an app's routes, a view's or a config editor's component, an extension's hooks |

- `/ui/plugins.json` lists every `inspector-*` plugin of an `active` package (04 §7) that resolves; one that does not is left out and its target falls back to the built-in (§4.1). So is one that is not used because another has the same target, and an `inspector-extension` whose ws-extension is not in the api's list (34-02-03 §7).
- **Order:** extensions before the WS hello; apps with an instance at start; the rest on first use (34-02-03 §8).
- **Host libraries** — Vue, vue-router, Nuxt UI, the WS client, `@kapsle/ui-sdk` — are the host's, shared through an import map and never bundled into a plugin. `requires @kapsle/ui` in the manifest is the plugin's claim on that API (34-02-03 §6).
- **The host's parts** — menu, header, notifications, banners, confirm, proof — are reached only through the host context (34-02-03 §5).

### 4.4. Extensions

The browser half of a ws-extension; auth and l10n are the v1 ones. It may add keys to the hello (l10n's `lang`), react to its ws-extension's control messages and close codes (auth: 4401 → `/auth/login`), answer a `proof` before a call (auth: passkey, PIN or password, 30 §8.2), draw the user item (auth) and add items to the settings menu (l10n: language) — 34-02-03 §4.

The user item and its menu are wholly the auth extension's; the gear beside it opens the settings menu — theme and about built in, then the extensions' items (34-02-01 §9). With neither extension there is no login and no language choice: the page is in the language of the browser.

## 5. Client data

The Inspector's own data — not config, not readings — through the `inspector` extension into the api's `kv` namespace (33 §7):

| Address | Methods | Access | Stored as (in `api.<apiId>`) |
|---|---|---|---|
| `$ext.inspector.user.<key>` | GET, SET, SUBSCRIBE | `self` (33 §7) | `ext.inspector.user.<principal>/<key>` |
| `$ext.inspector.shared.<key>` | GET, SET, SUBSCRIBE | read `view`, write `administer` | `ext.inspector.shared.<key>` |
| `$ext.inspector.user` | GET | `self` | the names of the user's keys |
| `$ext.inspector.shared` | GET | read `view` | the names of the shared keys |

```jsonc
→ { "id": "4", "address": "$ext.inspector.user.menu", "method": "SET", "payload": { "pinned": ["dali1", "ext1"] } }
← { "re": "4", "ok": true, "body": { "pinned": ["dali1", "ext1"] } }
→ { "id": "5", "address": "$ext.inspector.user", "method": "GET" }
← { "re": "5", "ok": true, "body": ["menu", "settings.l10n.lang"] }
→ { "id": "6", "address": "$ext.inspector.user.menu", "method": "SET", "payload": null }     // removes the key
← { "re": "6", "ok": true, "body": null }                                                    // a GET answers null too
```

- **`null` means no value.** A SET with `null` removes the key, and a missing key reads as `null`. So `null` itself cannot be stored; inside a value it can.
- **The `/` in the stored key** ends the principal, which may contain dots: `user:jan` with the key `novak.menu` is not `user:jan.novak` with `menu`.
- **user** is the session's principal, `session.state.auth.principal` (30 §9.1), of any kind: `user:u-42` is stored under `ext.inspector.user.user:u-42/menu`, and a kiosk, `client:wall`, has its own data too. With `public` (33 §7.1) there is none and it is refused: `{ kind: 'inspector', code: 'no-user' }`. Only shared is served. The code has no other meaning, because it raises the no-auth banner (34-02-01 §7).
- **`$ext.inspector.shared.apps`** holds the app instances. It is the one key whose value `inspector` checks: a wrong instance is refused with `{ kind: 'inspector', code: 'invalid-instance' }` (34-02-03 §10.1).
- **SUBSCRIBE** keeps two tabs in step: a SET is published to every session subscribed to that address — for user data, only that user's sessions.
- **Settings** from the gear menu are user data under `settings.*` when the session has a principal, and stay in the browser's `localStorage` when the api is `public` (34-02-01 §9).
- A value is any `Value`, at most 64 KiB; keys match `[A-Za-z0-9._-]{1,128}`, upper case because a key may hold a driver id (34-02-03 §10); one user has at most 64 keys and 256 KiB in total. The extension checks these limits before it writes (10 §3); a SET over one is refused with `{ kind: 'inspector', code: 'limit-exceeded' }`. User data and config drafts (34-04-04) live in this namespace and are in the backup (03 §5.3).

## 6. Safety

- **The UI computes no grants.** It shows what its filtered introspection contains (30 §5.3); a call the server refuses answers `forbidden` and the UI shows that. Where a field's `write` or `call` mark is above the `privilege` the introspection carries for its device (30 §5.3), the control is disabled and says what it needs; so is a control for a method the introspection leaves out (`can`, 34-02-03 §5). Without `acl` there is no `privilege` and nothing is left out, so no control is disabled for access.
- **Every write is explicit** — a button, a switch, Enter. Never on blur, hover or scroll.
- **A method with `effect: 'mutates'` confirms**, showing the address and the arguments. A `proof` call goes through the auth extension's `proof` (§4.4); the prompt for it is a host component the Inspector draws itself, never one a plugin supplies; the extension opens it with `askProof` (34-02-03 §5).
- **A `SET` of a channel does not confirm**, although it mutates too (09 §3.1): the control itself is the explicit act. Only Console confirms a `SET`, on an address no introspection lists (34-04-06 §4.1).
- **What is sent is what is shown:** the confirm shows the value in the unit of the schema, and the echo (09 §3.1) replaces the shown value.
- **A `sensitive` argument** (06 §4) is shown as "••••" — in the confirm, the transcript, Recent and exports — and never stored.

## 7. The folder `34-Inspector-UI/`

Each design is a pair: a Markdown file that binds, and an HTML wireframe that illustrates it. When they disagree, the Markdown wins. The wireframes are static HTML from one component kit, built by `34-01-Design-system/build.mjs` (no runtime JS; the output is committed). Look at them in a browser; `34-01-01-Preview.html` shows each screen at desktop and phone width.

| Folder | Holds |
|---|---|
| `34-01-Design-system/` | the kit: tokens, icons, CSS, partials, page sources, `build.mjs` |
| `34-02-Common-concepts/` | what every screen shares |
| `34-03-Inspector-drivers/` | `inspector-driver` modules |
| `34-04-Inspector-apps/` | `inspector-app` modules |
| `34-05-Inspector-configs/` | `inspector-config` modules |

| Doc | Subject | Wireframe |
|---|---|---|
| [34-02-01 Layout](34-Inspector-UI/34-02-Common-concepts/34-02-01-Layout.md) | the frame, navigation, URLs, header, content patterns, banners, notifications, user and settings | [mocks A–F](34-Inspector-UI/34-02-Common-concepts/34-02-01-Layout.html) |
| [34-02-02 Visuals and components](34-Inspector-UI/34-02-Common-concepts/34-02-02-Visuals-and-components.md) | type, colour and its meaning, contrast, spacing, icons, dark mode, density, status words; the components and when to use each | [kit](34-Inspector-UI/34-02-Common-concepts/34-02-02-Visuals-and-components.html) |
| [34-02-03 Plugins](34-Inspector-UI/34-02-Common-concepts/34-02-03-Plugins.md) | descriptors, browser modules, host context, build, serving, loading, routing, data, failures | — |
| [34-03-01 Generic](34-Inspector-UI/34-03-Inspector-drivers/34-03-01-Generic.md) | the built-in driver view: URLs, tabs, grouping, controls by shape, live values, the device | [driver](34-Inspector-UI/34-03-Inspector-drivers/34-03-01-Generic.html), [device](34-Inspector-UI/34-03-Inspector-drivers/34-03-01-Generic-device.html) |
| [34-04-01 Overview](34-Inspector-UI/34-04-Inspector-apps/34-04-01-Overview.md) | the landing page: what needs attention now, tiles, this PLC | [screen](34-Inspector-UI/34-04-Inspector-apps/34-04-01-Overview.html) |
| [34-04-02 Drivers](34-Inspector-UI/34-04-Inspector-apps/34-04-02-Drivers.md) | every driver, its status, and the host of the driver views | [screen](34-Inspector-UI/34-04-Inspector-apps/34-04-02-Drivers.html) |
| [34-04-03 Logs](34-Inspector-UI/34-04-Inspector-apps/34-04-03-Logs.md) | the PLC's logs: sources, level and driver filters, follow, line detail | [list](34-Inspector-UI/34-04-Inspector-apps/34-04-03-Logs.html), [line](34-Inspector-UI/34-04-Inspector-apps/34-04-03-Logs-detail.html) |
| [34-04-04 Config](34-Inspector-UI/34-04-Inspector-apps/34-04-04-Config.md) | driver and api entries, the draft, validate and apply, history and rollback, app instances | [entries](34-Inspector-UI/34-04-Inspector-apps/34-04-04-Config.html), [apply](34-Inspector-UI/34-04-Inspector-apps/34-04-04-Config-apply.html), [driver](34-Inspector-UI/34-04-Inspector-apps/34-04-04-Config-entry.html), [api](34-Inspector-UI/34-04-Inspector-apps/34-04-04-Config-entry-api.html), [apps](34-Inspector-UI/34-04-Inspector-apps/34-04-04-Config-apps.html), [history](34-Inspector-UI/34-04-Inspector-apps/34-04-04-Config-history.html) |
| [34-04-05 Plugins](34-Inspector-UI/34-04-Inspector-apps/34-04-05-Plugins.md) | plugin packages: list, a package, install and update, restart, roll back, locked mode | [packages](34-Inspector-UI/34-04-Inspector-apps/34-04-05-Plugins.html), [package](34-Inspector-UI/34-04-Inspector-apps/34-04-05-Plugins-package.html), [install](34-Inspector-UI/34-04-Inspector-apps/34-04-05-Plugins-install.html), [restart](34-Inspector-UI/34-04-Inspector-apps/34-04-05-Plugins-restart.html) |
| [34-04-06 Console](34-Inspector-UI/34-04-Inspector-apps/34-04-06-Console.md) | raw GET, SET, CALL and SUBSCRIBE: composer, transcript, subscriptions, recent | [Console](34-Inspector-UI/34-04-Inspector-apps/34-04-06-Console.html), [confirm](34-Inspector-UI/34-04-Inspector-apps/34-04-06-Console-confirm.html) |
| [34-04-07 Access](34-Inspector-UI/34-04-Inspector-apps/34-04-07-Access.md) | auth setup, users, roles, clients, sessions, the login page | [users](34-Inspector-UI/34-04-Inspector-apps/34-04-07-Access.html), [roles](34-Inspector-UI/34-04-Inspector-apps/34-04-07-Access-roles.html), [setup](34-Inspector-UI/34-04-Inspector-apps/34-04-07-Access-setup.html), [login](34-Inspector-UI/34-04-Inspector-apps/34-04-07-Access-login.html) |

## 8. Open

None.
