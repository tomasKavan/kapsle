# Repository and packages

Design of this repository, artifacts and toolchain to generate them.

## 1. Repository structure

This is a monolith repository containing all:

- Documentation (development and user),
- Source code,
- Source code to testing tools,
- Tooling scripts and supporting files to create artifacts,
- Testing fixtures,
- Plan and
- Agentic work supporting files.

All documentation is in [`/docs/dev`](/docs/dev/README.md) or [`/docs/user`](/docs/user/README.md). Follow there to learn more.

To organize source code and logic modules npm workspaces are used. All source code is in [`/packages`](/packages) directory. All packages lives under `@kapsle/` namespace and are buildable independedly. 

### 1.1. Package list

All workspace packages are in `/packages`. Some are **published** to npm; the others are private and ship inside one that is (§3.1).

**Published**

| npm package | Holds | Separate because |
|---|---|---|
| **`kapsle`** | the core and the built-ins below | it is the main package: the daemon, the `kapsle` command and the types plugin authors import |
| **`@kapsle/unipi`** | [`unipi`](/packages/unipi): Unipi hardware definitions, their Modbus handshake and binder, and `autogen`; [`driver-onboard`](/packages/driver-onboard) — the controller's own I/O sections, over Modbus TCP ([14](/docs/dev/design/kapsle/14-Onboard-driver.md)) | Unipi only; a plugin package |
| **`@kapsle/home`** | `driver-home` ([19](/docs/dev/design/kapsle/19-Home-driver.md)–[21](/docs/dev/design/kapsle/21-Home-main-devices.md)), the Home API ([35](/docs/dev/design/kapsle/35-Home-API.md)) and the Matter bridge ([37](/docs/dev/design/kapsle/37-Matter-bridge-API.md)) | a plugin package |
| **`@kapsle/driver-almanac`**, `-ism8i`, `-mimb19n`, `-central-heating`, `-rainwater`, `-airgenio` | one driver each ([22](/docs/dev/design/kapsle/22-Almanac-driver.md), [24](/docs/dev/design/kapsle/24-ISM8i-driver.md)–[28](/docs/dev/design/kapsle/28-AirGENIO-driver.md)) | plugin packages |
| **`@kapsle/client`** | the TypeScript client of the WS API and its wire types ([33](/docs/dev/design/kapsle/33-WS-API.md)): connect, reconnect, resubscribe; and the browser-safe data types and `checkValue` that `module-sdk` re-exports ([06 §1](/docs/dev/design/kapsle/06-Values-and-schemas.md)) | it runs in browsers and in scripts and must not pull in the daemon |
| **`@kapsle/ui-sdk`** | the toolkit for Inspector browser plugins ([34-02-03](/docs/dev/design/kapsle/34-Inspector-UI/34-02-Common-concepts/34-02-03-Plugins.md)) | a build-time tool with Vue and Vite behind it |

**Built into `kapsle`**
- **[`main`](/packages/main/)** - the daemon: config, validation, spawn, supervise, reload. Documented in this file, in [01-Architecture](/docs/dev/design/kapsle/01-System-architecture.md) and in [02-Main-and-configuration.md](/docs/dev/design/kapsle/02-Main-and-configuration.md).
- **[`module-sdk`](/packages/module-sdk)** - the module, plugin, messaging and value contracts a driver, api or plugin is written against ([02 §4](/docs/dev/design/kapsle/02-Main-and-configuration.md), [04](/docs/dev/design/kapsle/04-Plugins.md), [05](/docs/dev/design/kapsle/05-Internal-messaging.md), [06](/docs/dev/design/kapsle/06-Values-and-schemas.md)). Its public part is what `kapsle` exports to plugin authors.
- **[`driver-main`](/packages/driver-main)** - the `main` driver: config, instance state, apply, restart. See [03](/docs/dev/design/kapsle/03-Main-driver-and-bootstrap.md).
- **[`plugin-stage`](/packages/plugin-stage)** - builds and stages plugin generations: the `npm` run, its checks and the lock; `sync` and `rollback`. Used by `main` (`kapsle plugins …`) and `driver-main`. See [04 §9.3](/docs/dev/design/kapsle/04-Plugins.md).
- **[`api-bootstrap`](/packages/api-bootstrap)** - sets up the first WS API, then redirects to it. See [03](/docs/dev/design/kapsle/03-Main-driver-and-bootstrap.md).
- **[`driver-kit`](/packages/driver-kit)** - shared driver runtime: scan loop, reading state, handshake, introspection. See [09-Driver-kit.md](/docs/dev/design/kapsle/09-Driver-kit.md).
- **[`line-kit`](/packages/line-kit)** - protocol-agnostic serial/TCP byte transport, shared by `modbus-kit` and `driver-dali`. See [13-Line-kit.md](/docs/dev/design/kapsle/13-Line-kit.md).
- **[`modbus-kit`](/packages/modbus-kit)** - the Modbus transport layer (framing, correlation, timing, circuit breakers; [11](/docs/dev/design/kapsle/11-Modbus-driver.md)) and the binder that turns a hardware definition into bound devices ([12](/docs/dev/design/kapsle/12-Hw-modbus-kit.md)).
- **[`hw-definitions`](/packages/hw-definitions)** - the definition format, its loader and load check ([38](/docs/dev/design/kapsle/38-Hardware-definitions.md)), and the generic definitions (Dallas 1-Wire chips, say). Unipi's are in `unipi`.
- **[`driver-kv-store`](/packages/driver-kv-store)** - the `kv` store ([10](/docs/dev/design/kapsle/10-KV-store-driver.md)).
- **[`driver-modbus-io`](/packages/driver-modbus-io)** - Modbus I/O devices described by definitions, one instance per RS-485/TCP line. For docu see [15-Modbus-IO-driver.md](/docs/dev/design/kapsle/15-Modbus-IO-driver.md).
- **[`driver-onewire`](/packages/driver-onewire)** - 1-Wire over `owserver`. See [16-Onewire-driver.md](/docs/dev/design/kapsle/16-Onewire-driver.md).
- **[`driver-system`](/packages/driver-system)** - host facts, loads, logs. See [17-System-driver.md](/docs/dev/design/kapsle/17-System-driver.md).
- **[`driver-dali`](/packages/driver-dali)** - pluggable DALI controllers (Foxtron ASCII built in), raw bus access, stored gears/groups, commissioning. See [18-DALI-driver.md](/docs/dev/design/kapsle/18-DALI-driver.md).
- **[`driver-auth`](/packages/driver-auth)** - authentication and authorization as one vertical package: the driver, the `auth` and `acl` WS extensions and the Inspector plugins. See [30-Auth-and-ACL.md](/docs/dev/design/kapsle/30-Auth-and-ACL.md).
- **[`ws-kit`](/packages/ws-kit)** - the server side of the WS protocol, the base of the WS API and the Home API. See [29](/docs/dev/design/kapsle/29-APIs.md) and [33](/docs/dev/design/kapsle/33-WS-API.md).
- **[`api-ws`](/packages/api-ws)** - the WS API: every driver over WebSocket, with the `public` extension (33 §7.1) and the `l10n` extension ([32](/docs/dev/design/kapsle/32-Localization.md)). Documented in [33-WS-API.md](/docs/dev/design/kapsle/33-WS-API.md).
- **[`ui`](/packages/ui)** - the Inspector SPA and the `inspector` WS extension that serves it. Described in [34-Inspector-UI.md](/docs/dev/design/kapsle/34-Inspector-UI.md).

Supporting, testing and other:
- **[`simulator`](/packages/simulator)** - Tool to simulate modbus slave based on given static map and configurable event reaction. See [`design/simulator`](/docs/dev/design/simulator/README.md).
- **Fakes** - not a package. A fake lives in the package that owns the interface, in `src/testing/`, exported as `<pkg>/testing`. Not published; only test files import it. See [`03-Testing`](03-Testing.md) §1.1.6.
- **[`rig`](/packages/rig)** - library that drives the wires and the power of the hardware rig. Private; shares no code with the main tool. Documented in [`design/test-rig`](/docs/dev/design/test-rig/README.md).

## 2. Toolchain

Every package is buildable by `tsc -b`. All together are buildable by same command run from the repo root. Cleaning si done by `tsc -b --clean`. NPM shortcuts are `npm run build` and `npm run clean`

Linting is done on the repo root by `eslint .` and `eslint . --fix`. Use NPM shortcuts `npm run lint` and `npm run lint:fix`.

Integrated [dependency cruiser DAG](/.dependency-cruiser.cjs) enforcing proper dependecy imports between packages. Run by `depcruise packages --config .dependency-cruiser.cjs --output-type err-long` or simple by `npm run layering`.

Test bach is performed by `vitest run` (`npm run test`) or interactively by `vitest` (`npm test:watch`). Coverage could be generated and checked by `vitest run --coverage` (`npm run coverage`)

[R ??] **Use NPM shortcuts instead of direct script calls**
When using toolchain it's desired to use shortcuts defined in package.json instead of calling directly. 

## 3. Packaging and installation

One code, two routes to a machine: npm, and Debian packages for the Unipi Base OS.

### 3.1. npm

`kapsle` is the main package: the core and the built-ins (§1.1). Its `bin` is the one command `kapsle` (§3.4).

```sh
npm i -g kapsle && kapsle run        # global
npm i kapsle && npx kapsle run       # local, in a deployment directory
```

- **Node ≥ 24** (`engines`). `kapsle run` checks it first and exits with a message that names the version it found.
- **One tarball, many packages.** Each built-in workspace package is in `kapsle`'s `bundleDependencies`, so it keeps its own `package.json` and `kapsle` manifest (04 §3). Plugin assembly reads a built-in as it reads any package; the built-in root is `kapsle`'s own `node_modules` (04 §9.1).
- **Types for plugin authors** come from `kapsle`: `import type { ModuleDescriptor } from 'kapsle'`. It exports the public part of `module-sdk` and of the kit owners it contains. There is no separate types package. A package that owns kinds outside `kapsle`, `@kapsle/home` for one, exports the types of its kinds the same way.
- **Published types compile with plain `strict`**, without `exactOptionalPropertyTypes` and `skipLibCheck`. This holds for every published package. So a type with optional fields and free keys is an intersection: `Record<string, Value> & { run?: Placement }`, not an index signature next to `run?`.
- **Separate packages** (§1.1) are plugin packages. They are installed into the system root (Debian, §3.3) or the user root (04 §9), never into `kapsle`'s own tree.
- **`@kapsle/client` and `@kapsle/ui-sdk`** run in browsers and in build tools. The daemon depends on `client` like on any library; `ui` serves the browser a built copy of both (34-02-03 §6).
- npm delivers **code only**: read-only, replaced on update. Configuration and state live elsewhere (§3.2).

### 3.2. Directories

| | Service (Debian) | User mode |
|---|---|---|
| config: `config.yaml`, `hw_definitions/custom/` | `/etc/kapsle/` | Linux `~/.config/kapsle/` · macOS `~/Library/Application Support/kapsle/config/` |
| state: dynamic config, KV, secrets, `plugins/` (04 §9.2) | `/var/lib/kapsle/` | Linux `~/.local/share/kapsle/` · macOS `~/Library/Application Support/kapsle/state/` |
| runtime: link sockets (05 §11) | `/run/kapsle/` | `/tmp/kapsle-<uid>/` |
| built-in code | `/usr/lib/kapsle/lib/node_modules/kapsle/` | where npm installed `kapsle` |
| system plugins (04 §9.1) | `/usr/lib/kapsle/plugins/node_modules/` | none |

**Which mode.** Service mode when `/etc/kapsle/config.yaml` exists, else user mode. When the user may not look into `/etc/kapsle/`, the file counts as existing. In user mode a missing static file means the same two lines as the conffile.

**Variables** replace a directory of the table and never change the mode. `KAPSLE_CONFIG_DIR` and `KAPSLE_STATE_DIR` name one directory each. `KAPSLE_HOME=<dir>` stands for `<dir>/config` and `<dir>/state`; the specific variable wins. An empty variable counts as not set.

**Runtime directory.** `KAPSLE_RUNTIME_DIR` overrides it in both modes.

- Keep it short: a socket path is limited to about 100 bytes.
- In user mode the daemon creates it with mode `0700`, and does not start when it belongs to another user or is open to others.
- Two daemons of one user (two `KAPSLE_HOME`s, parallel tests) need their own `KAPSLE_RUNTIME_DIR`.

### 3.3. Debian packages

The tool is installed with Debian packages onto [Unipi Base OS](https://kb.unipi.technology/en:files:software:os-images:00-start) (Debian arm Linux). Supported versions are Debian 12 and Debian 13. There are two packages, `kapsle` and `kapsle-unipi`. Neither calls npm.

#### 3.3.1. `kapsle`

Package lives in [`/packages/main`](/packages/main/README.md). It contains:
- the npm package `kapsle`, installed at build time from the tarball of the same version, the one that is then published to npm, under `/usr/lib/kapsle/lib/node_modules/kapsle/`, with `/usr/bin/kapsle` pointing to its `bin`;
- the systemd service, the `kapsle` user and the directories (§3.5);
- `/etc/kapsle/config.yaml` as a conffile — dpkg keeps what the admin changed — holding what a first start needs:
  ```yaml
  main:
    dynamicConfig: true
    bootstrap: { enabled: auto }     # /setup until the dynamic config has a WS API (03 §6)
  ```
  `kapsle-unipi` adds `autogen-onboard.yaml` and `autogen-onewire.yaml` beside it (§3.3.2).

The service responds to `start`, `stop`, `restart` and `reload`. Reload is described in [02-Main-and-configuration](/docs/dev/design/kapsle/02-Main-and-configuration.md). Package does not recommend `nginx` or any other web server; configuring it is the admin's.

Notes:
- `Depends: nodejs (>= 24)`. Debian 12 and 13 ship older Node, so the admin adds the NodeSource apt repository once. Its `nodejs` includes npm, which the daemon needs to install plugin packages (04 §9.3). Without the repository apt refuses and names the version it found.
- `Recommends: kapsle-unipi`
- `Conflicts: evok`

```sh
# once: add the NodeSource repository for Node 24 and the kapsle repository (08 §6), then
apt install kapsle kapsle-unipi
```

#### 3.3.2. `kapsle-unipi`

Package lives in [`/packages/unipi`](/packages/unipi/README.md). It contains the npm package `@kapsle/unipi`, extracted into the system root: `/usr/lib/kapsle/plugins/node_modules/@kapsle/unipi/` (04 §9.1). In it:
- `driver-onboard`;
- the `unipi.handshake` Modbus handshake and the `unipi.sectionWatchdog` binder ([12 §8, §10](/docs/dev/design/kapsle/12-Hw-modbus-kit.md));
- the hardware definitions of Unipi devices and their extensions, as `hw-definition` plugins ([11](/docs/dev/design/kapsle/11-Modbus-driver.md)). They are read-only, so there are no conffiles. An operator's own definitions go to `hw_definitions/custom/` in the config directory ([15 §8](/docs/dev/design/kapsle/15-Modbus-IO-driver.md));
- the [`autogen`](/packages/unipi) program, in TypeScript, plugged into `unipi-os-configurator`. It is called after installation and when any HW changes, and creates `autogen-onboard.yaml` and `autogen-onewire.yaml` in `/etc/kapsle/`. It can be used to configure the `kapsle` daemon. See [`02-Main-and-configuration.md`](/docs/dev/design/kapsle/02-Main-and-configuration.md) and the "configuration" sections of [14-Onboard-driver.md](/docs/dev/design/kapsle/14-Onboard-driver.md) and [16-Onewire-driver.md](/docs/dev/design/kapsle/16-Onewire-driver.md).

Its `run.d` script is installed to `/opt/unipi/os-configurator/run.d/61-kapsle-autogen.sh`. To run autogen after installation `postinst` contains
```
dpkg-trigger os-configurator-force
```
in the configure case. When autogen has written new files it runs `systemctl try-restart kapsle`, so a daemon that is already running starts with them.

Script greatly inspired by [autogen script](https://github.com/UnipiTechnology/evok-unipi-data/blob/main/evok-autogen.py) in `evok-unipi-data` package.

The package also sets up `owserver` for the 1-Wire chip of the controller, with files of its own; `/etc/owfs.conf` is neither changed nor used:

```ini
# /etc/kapsle/owserver.conf — conffile; the admin adds another adapter here
server: port = localhost:4304
server: w1

# /usr/lib/systemd/system/owserver.service.d/kapsle.conf
[Service]
ExecStart=
ExecStart=/usr/bin/owserver -c /etc/kapsle/owserver.conf --foreground

# /usr/lib/systemd/system/owserver.socket.d/kapsle.conf
[Socket]
ListenStream=
ListenStream=127.0.0.1:4304
```

- **`w1`, not `device = /dev/i2c-N`:** the overlays of Unipi OS give the chip to the kernel driver `ds2482`, and `w1` reads through it. A direct line conflicts with that driver, and its bus number differs by family. So one file fits every controller and `autogen` has no part in it.
- **The socket has its own drop-in:** when systemd passes the socket, `owserver` ignores `port`, and the original one listens on all interfaces.
- `postinst`, and `postrm` on removal, run `systemctl daemon-reload`, then restart `owserver.socket` and `owserver.service` where they were running. The service stops first: systemd does not start a socket while its service runs.

Notes:
- `Depends: kapsle (>= <the same release>)`
- `Recommends: unipi-os-configurator, owserver`

The same `@kapsle/unipi` installs on any system as a user package (04 §9). `autogen` is for Unipi OS only.

### 3.4. The `kapsle` command

`/usr/bin/kapsle` — the `bin` of `kapsle`. One executable, so the daemon and its tools share config parsing, plugin assembly and generations.

| Subcommand | Does | Exit |
|---|---|---|
| `run` | the daemon — the unit's `ExecStart` | — |
| `config check [file]` | [02 §7](/docs/dev/design/kapsle/02-Main-and-configuration.md) steps 1–5, read-only: no generation swap, nothing spawned. `file` stands in for the static config; the dynamic file is the current one. Plugins come from `next` when one is staged and would be accepted (04 §9.2), else `current` — what the daemon will start with. | 0; 1 with the issues |
| `plugins rollback` | [04 §9.2](/docs/dev/design/kapsle/04-Plugins.md) — stages `previous` as `next`; needs no daemon | 0 with `staged`; 1 with the reason (no `previous`) |
| `plugins sync [--config file] [--update]` | [04 §9.5](/docs/dev/design/kapsle/04-Plugins.md) — `main.plugins.packages` from `file`, by default the static config | 0 with `unchanged` or `staged`; 1 with the reason |
| `auth reset-admin [--user id]` | [30 §13](/docs/dev/design/kapsle/30-Auth-and-ACL.md) — a new password for an admin, `local` mode | 0; 1 with the reason |
| `auth recovery-code` | [30 §7.7](/docs/dev/design/kapsle/30-Auth-and-ACL.md) — prints a one-time code for an admin session, both modes | 0 with the code; 1 with the reason |

- **The user it runs as.** In service mode it runs as the owner of the state directory in use (§3.2, §3.5): started as root, it switches to that user before reading anything; started as another user, or when the directory is missing, it exits 1. `config check` imports plugins (04 §6.2), so this holds for it too. In user mode it runs as whoever started it.
- **Output** is for people on stdout; `--json` prints the same result as JSON, for automation.

### 3.5. Service and user

The daemon runs as the system user **`kapsle`**, never as root by default: a plugin runs with the daemon's rights (04 §10). `postinst` of `kapsle` creates the user and group.

```ini
# kapsle.service — sketch
[Unit]
After=network-online.target
Wants=network-online.target

[Service]
Type=simple                                 # readiness is the WS API answering (33 §8), not sd_notify
User=kapsle
Group=kapsle
SupplementaryGroups=dialout systemd-journal # serial lines, RS-485; the system driver reads the journal (17)
AmbientCapabilities=CAP_NET_BIND_SERVICE    # an api on a port below 1024 (29 §9)
ExecStart=/usr/bin/kapsle run
ExecReload=/bin/kill -HUP $MAINPID          # 02 §7.1
Restart=always                              # restartDaemon exits — 04 §9.4
RestartSec=5
StartLimitIntervalSec=300
StartLimitBurst=5                           # five failed starts in five minutes: it stays down
TimeoutStopSec=30                           # the outer net of 02 §8's per-instance stop budget
MemoryHigh=70%
MemoryMax=80%                               # [I] a leak ends the daemon, not sshd; values wait for the hardware baseline (#45)
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/kapsle
LogsDirectory=kapsle                        # the file sink of 07 §3
RuntimeDirectory=kapsle                     # /run/kapsle, the link sockets (§3.2)
RuntimeDirectoryMode=0750
PrivateTmp=yes
ProtectHome=yes
```

- **No `PrivateDevices`:** the daemon opens serial and i2c devices.
- **`npm` runs in the unit's cgroup** (04 §9.3), so an install counts against `MemoryMax`.
- **`/etc/logrotate.d/kapsle`** ships with the package: weekly, four rotations, compressed, at most 20 MB a file. A journal cap is the admin's: a drop-in would change the whole system.

| Path | Owner | Mode |
|---|---|---|
| `/etc/kapsle/` | `root:kapsle` | `0750`, files `0640` — the static config belongs to whoever may write `/etc` |
| `/var/lib/kapsle/` | `kapsle:kapsle` | `0750`; secrets `0600` (03 §5.1) |

**Running as root** stays possible, for hardware that turns out to need it: a systemd drop-in with `User=root`, and `chown -R root: /var/lib/kapsle`. The command follows the owner of the state directory (§3.4), so nothing else changes. The daemon logs a warning at startup when it runs as root.

### 3.6. Replacing classic evok

`evok` and `kapsle` are in conflict. Can't be installed on one system at the same time. (Occupying same port and openning same serial files). `evok-unipi-data` and `kapsle-unipi` is ok to have on one system simultaneously.

EVOK configuration is not migrated. To replace `evok`:
1. Uninstall or purge `evok`.
2. Install `kapsle` and `kapsle-unipi`. Autogen creates the hardware configuration (§3.3.2); the rest is configured again.
