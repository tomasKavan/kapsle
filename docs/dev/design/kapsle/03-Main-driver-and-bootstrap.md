# 03 — Main driver and bootstrap

## 1. Scope

The `main` driver is main's face on the bus: it shows the config, the running instances and the plugin packages, validates and applies changes to the dynamic config (02 §4), and installs and removes packages (04 §9). The bootstrap api sets up the first WS API. This file also states the dynamic file's own rules — revisions, secrets, write order, where the files live, backup — and what the inspector SPA does when the api serving it reloads.

It assumes 02 (config, merge §4, startup §7, reload §7.1), 04 (plugins, packages) and 06 (values, `checkValue`, `Issue`). Not here: who may call the `main` driver — that is the api's auth and ACL (29 §5, 30).

## 2. The `main` driver

### 2.1. What it is

- **Reserved id `main`**, type `main`, package `driver-main` (01 §11). One per system, never an entry in either file: `main` always spawns it (02 §7 step 6).
- **A driver like any other** — its own `worker_thread`, built on driver-kit (09). Not code inside `main`: `main` stays off every request path (01 §2), and a plugin that crashes or hangs while `describe` resolves it (§2.5) takes this worker down, not `main`.
- **Reached through an api that names it**: `drivers: ['*', main]`. `'*'` never includes it (05 §9).
- **Read-only in static mode.** With `dynamicConfig` off, every config write answers `static-config`; the readings, `describe`, `restart`, `reload` and `restartDaemon` work.
- **Packages follow `main.plugins.locked`, not the mode** (04 §9.5). Locked, every package write answers `plugins-locked`.

### 2.2. The control channel

```ts
// @kapsle/module-sdk — `ctx.mainControl` (05 §10), set for the main driver only
// main ⇄ the main driver, over its runner's channel (02 §8). Never an envelope, never to anyone else.
interface MainControl {
  snapshot(): ControlSnapshot;                                              // on start; then pushed by onChange
  onChange(cb: (s: ControlSnapshot) => void): void;                         // config, runner states, reload progress, main.plugins
  validate(candidate: DynamicFile): Promise<{ issues: Issue[]; plan: ReloadPlan }>;   // 02 §7 steps 3–5, nothing touched
  apply(candidate: DynamicFile, baseRevision: number): Promise<ApplyResult>;          // §3.1
  restart(key: InstanceKey): Promise<void>;
  reload(): Promise<void>;                                                  // the same as systemctl reload
  restartDaemon(): Promise<void>;                                           // stop every instance and exit — 04 §9.4
}

type ControlSnapshot = {
  config: ConfigReading; instances: readonly InstanceInfo[];   // the readings of §2.3, ready to show: no secret in them (§4)
  plugins: PluginSettings;                                     // what §2.5 works with
  nested: Readonly<Record<InstanceKey, readonly { kind: string; id: string }[]>>;   // the plugins nested in each entry `config` shows (04 §8), at any depth; no key for an entry without one
  unmoved?: readonly number[];                                 // revisions whose copy still holds a plain value of a `sensitive` member (§4)
};
type PluginSettings = {                                        // main.plugins, defaults filled in (02 §7 step 3), and where the packages are
  registry: string;
  locked: boolean;
  packages?: Readonly<Record<string, string>>;
  roots: { builtin: string; system?: string };                 // 04 §9.1; `system` on Debian only. Fixed while the daemon runs; the user root is under `ctx.stateDir`
  kapsleVersion: string;                                       // the release, for `requires.kapsle` (04 §3) — the value `main`'s own assembly used
};
type DynamicFile = { revision: number; drivers: Record<Id, Entry>; apis: Record<Id, Entry> };
type InstanceKey = `drivers.${string}` | `apis.${string}`;   // as in config paths — a driver and an api may share an id (10 §2)
type Entry = Record<string, Value> & { type: string; run?: Placement; drivers?: readonly string[] };   // body & head, 02 §7 step 3; an intersection because of basics/01 §3.1
```

`module-sdk` declares `MainControl` and every type it uses, because `main` and `driver-main` may both import it and neither may import the other. `main` turns its own plan (02 §7.1) into this `ReloadPlan`.

`main` validates, because only `main` sees the whole picture — both files, every module's value type, links, cycles. Before it does, the `main` driver probes each entry the candidate adds or changes (§3.1): it resolves the `type` and every nested plugin (04 §8) in its own worker (04 §6.2). A plugin that throws or hangs on import is an issue there and never reaches `main`. An unchanged entry is not probed: `main` resolved it at the last start, reload or apply, and a process imports a plugin only once (04 §6.2). A hand edit is never probed, also when an apply found it (§5.1): a reload imports it in `main` just the same.

### 2.3. Readings

Declared with `Values` (06); shown as TS for brevity. All four are subscribable.

```ts
config: {                                             // the type `ConfigReading`
  mode: 'static' | 'dynamic';
  revision: number;                                   // the dynamic file's; 0 without one
  drivers: Record<Id, EntryView>;
  apis:    Record<Id, EntryView>;
  issues:  readonly Issue[];                          // paths start at ['drivers' | 'apis', id] or ['main', …]; ['static'] or ['dynamic'] for a file that does not parse
  reload?: ReloadProgress;                            // the last or the running apply or reload — §3.2
}
type EntryView = {
  source: 'static' | 'dynamic';
  state: 'active' | 'left-out';                       // left-out: not in the running config — 02 §7, and below
  entry: Entry;                                       // as in the file; every sensitive value as a ref, a value no schema describes as `hidden` — §4
};

instances: readonly InstanceInfo[];
type InstanceInfo = {
  key: InstanceKey; id: Id; kind: 'driver' | 'api'; type: string;
  source: 'static' | 'dynamic' | 'builtin';           // builtin: main, bootstrap, and kv when no file has it (02 §5)
  placement: Placement;
  state: 'not-started' | 'running' | 'stopping' | 'stopped' | 'failed';   // the runner's own (02 §8)
  pid?: number; threadId?: number;
  since: Date;                                        // the last state change
  lastError?: string;                                 // e.g. 'start: EADDRINUSE 0.0.0.0:443'
  links: readonly DriverId[];                         // resolved, '*' expanded
};

packages: {                                           // 04 §6.1, §9 — nothing imported
  pending: boolean;                                   // staged changes wait for a restart
  hasPrevious: boolean;                               // a previous generation exists — rollbackPackages (04 §9.2)
  locked: boolean;                                    // main.plugins.locked — 04 §9.5
  declared?: Readonly<Record<string, string>>;        // main.plugins.packages, when set
  list: readonly PackageInfo[];
}
type PackageInfo = {
  name: string; version: string; source: 'builtin' | 'system' | 'user';
  status: PackageStatus; detail?: string;             // 04 §7
  pending?: 'install' | 'update' | 'remove' | 'enable' | 'disable';
  next?: string;                                      // the staged version — pending 'install' or 'update'
  requires: Readonly<Record<string, string>>;
  defines: readonly { kind: string; label?: LocalizedText }[];
  usedBy: readonly InstanceKey[];                     // config entries whose type or nested plugin (04 §8) is in this package
  plugins: readonly { kind: string; id: string; label?: LocalizedText;   // label once described
                      status: PluginStatus; detail?: string;
                      keptOutside?: true }[];           // its kind's `defines` entry says so — 04 §3
};
```

**`config` shows both files as `main` last read them; `instances` shows what runs.** They differ after a rejected reload, and after an apply that found a hand edit (§5.1), until a reload succeeds:

```yaml
# running, revision 1:  A { port: 1 }, B
# hand edit:            A { port: 2 }, BAD (invalid), no B. The reload is rejected
config.revision  → 2
config.drivers   → A: active, { port: 2 } · BAD: left-out
config.issues    → [ { path: ['drivers', 'BAD', …], … } ]
instances        → drivers.A, drivers.B, as before
```

So a tab sees the edit before it replaces it, and can fix or remove `BAD`.

- **`active`**: the running config has this entry, from the same file, maybe with an older body.
- **`left-out`**: the running config does not have it. One that the last start or successful reload left out has an issue (02 §7). One that a hand edit added or changed since then has an issue only when a check found one; without an issue it is just not loaded yet.
- **A dynamic file that does not parse** gives `revision: 0` and its issue. The entries stay those last read; after a start there are none.
- **A static file that does not parse** gives only its issue: the dynamic file is not read either, so entries and `revision` stay.

### 2.4. Methods

| Method | Effect | Args | Result | `errorKinds` |
|---|---|---|---|---|
| `describe` | `none` | `{ kind, id }` | `PluginDescription` (04 §6.2) | `unknown-plugin`, `load-failed` |
| `validate` | `none` | `Changeset` | `{ issues, plan }` | `static-config` |
| `apply` | `mutates` | `Changeset` | `ApplyResult` | `static-config`, `conflict`, `busy` |
| `revisions` | `none` | — | `{ revision, at: Date, changed: InstanceKey[] }[]`, newest first | `static-config` |
| `revision` | `none` | `{ revision }` | `DynamicFile` of that revision — refs and `hidden` (§4), never a secret | `static-config`, `unknown-revision` |
| `rollback` | `mutates` | `{ revision, baseRevision }` | `ApplyResult` | `unknown-revision`, and `apply`'s |
| `restart` | `mutates` | `{ key }` | void | `unknown-instance` |
| `reload` | `mutates` | — | void | `busy` |
| `inspectPackage` | `none` | `{ source }` | `PackageReport` | `bad-source`, `npm-failed`, `busy` |
| `installPackage` | `mutates` | `{ source }` | `PackageReport` | `plugins-locked`, `bad-source`, `not-active`, `in-use`, `integrity-mismatch`, `npm-failed`, `busy` |
| `removePackage` | `mutates` | `{ name }` | `StagedChanges` | `plugins-locked`, `unknown-package`, `builtin`, `system`, `in-use`, `npm-failed`, `busy` |
| `enablePackage`, `disablePackage` | `mutates` | `{ name }` | void | `plugins-locked`, `unknown-package`, `builtin`, `in-use`, `busy` |
| `discardStaged` | `mutates` | — | void | `plugins-locked`, `busy` |
| `rollbackPackages` | `mutates` | — | `StagedChanges` | `plugins-locked`, `no-previous`, `in-use`, `busy` |
| `restartDaemon` | `mutates` | — | void | — |

```ts
type Changeset = {
  baseRevision: number;
  drivers?: { set?: Record<Id, Entry>; remove?: readonly Id[] };
  apis?:    { set?: Record<Id, Entry>; remove?: readonly Id[] };
};
type ReloadPlan  = Record<InstanceKey, 'start' | 'stop' | 'change' | 'links'>;   // 02 §7.1's buckets, a replaced instance as 'change'; unchanged instances absent
type ApplyResult =
  | { outcome: 'applied'; revision: number; plan: ReloadPlan }
  | { outcome: 'invalid'; issues: readonly Issue[] };                  // nothing written, nothing touched
```

- **Access** (09 §3.2): `describe`, `validate`, `revisions` and `revision` need `manage`; `apply`, `rollback`, `restart` and `reload` need `administer`, and `apply` and `rollback` also `proof`. The readings keep the default `view`: they hold refs and `hidden` (§4), never a secret.
- `set` replaces a whole entry, never merges into it (02 §4). A static id in `set` or `remove` is an issue.
- Every entry the changeset adds or changes must be valid, and so must the cross-instance checks. An entry that the last start or successful reload left out, and that neither a hand edit nor the changeset has touched since, stays left out (02 §7.1).
- For these checks and the `plan`, `main` compares with the running config, not with the reading. So an entry that a hand edit added or changed and no reload has accepted (§2.3) must be valid or removed before an apply succeeds, and is then in the `plan`.
- `revisions` reads the revision copies (§5.1). `at` is the copy's modification time. `changed` holds the entries added, changed or removed since the next older kept copy; without an older one it is `[]`, but revision 1 lists all its entries. A copy in the snapshot's `unmoved` counts as not kept (§4).
- `restartDaemon` answers its caller first, then stops every instance (02 §8's stop order) and exits.
- `restart` is 02 §7.1's explicit restart: the runner stops and starts the instance. `drivers.main` cannot be restarted this way (`unknown-instance`).
- `reload` answers before it runs, like `apply` (§3.1). A rejected reload shows as `phase: 'rejected'`, its issues in `config.issues`.
- `main`'s own cross-instance checks report `code: 'rule'` with these ids: `static-entry`, `reserved-id`, `reserved-type`, `id-collision`, `unknown-type`, `load-failed`, `unknown-link`, `cycle`, `serial-needs-process` (02 §9), `bootstrap-needs-dynamic`, `restart-needed` (a changed `dynamicConfig`, 02 §7.1), `packages-need-lock` and `plugins-drift` (04 §9.5), `plugins-json-invalid` (04 §9.2). Two more, `busy` and `conflict`, only pass from `main` to the `main` driver (§3.1).

### 2.5. Packages

**Settings come from the snapshot** (§2.2): `locked` and `declared` of the reading, `--registry` of npm, and the roots and the release of the assembly check (04 §9.3). A reload that changes `main.plugins` reaches the driver through `onChange`, so the next call already follows it.

`packages` imports nothing. `usedBy` comes from each entry's `type` and the snapshot's `nested`: `main` walks every entry it shows by its schema anyway (§4), a hand edit too. `keptOutside` comes from the manifest (04 §3).

```yaml
# config
drivers: { DALI1: { type: dali, ctrl: { use: acme.dali-usb } } }
# snapshot.nested → { drivers.DALI1: [{ kind: dali-controller, id: acme.dali-usb }] }
# usedBy          → drivers.DALI1, in the package of `dali` and in that of `acme.dali-usb`
```

`describe` resolves one plugin in this worker, on demand, so a picker ("add a driver") gets labels and a form only for what it shows. A plugin that fails answers `load-failed`, and its status in `packages` turns `load-failed`.

Install, update and remove never change the running daemon. They stage the next generation (04 §9.2); a restart activates it:

```
inspectPackage({ source })      → PackageReport      a generation built and checked like an install, then deleted; nothing staged
installPackage({ source })      → PackageReport      next generation built and checked (04 §9.3), then staged; also an update
removePackage({ name })         → StagedChanges      staged
enablePackage / disablePackage  → plugins.json       at the next start
discardStaged()                                      next removed
rollbackPackages()              → StagedChanges      previous staged as next
restartDaemon()                                      04 §9.4
```

```ts
type PackageSource =
  | { npm: { name: string; version?: string; integrity?: string } }   // version: an exact version or a range; omitted ⇒ latest. `integrity`: the sha512 the preview showed
  | { tarball: Uint8Array };                       // an uploaded .tgz — format bytes

type PackageReport = {
  name: string; version: string;
  publisher?: string;                              // the npm account that published this version — 04 §9.3; absent for a .tgz
  integrity: string;                               // sha512, from npm — 04 §10. `installPackage` after `inspectPackage` passes the exact `version` and this `integrity`; the registry's bytes must match (`integrity-mismatch`), so what is installed is what was previewed — even when a newer version was published in between
  requires: Readonly<Record<string, { range: string; met: boolean }>>;
  status: PackageStatus; detail?: string;          // as it would be after the restart, and why it is not `active` — 04 §7
  plugins: readonly { kind: string; id: string; status: PluginStatus; detail?: string }[];
  changes: readonly { name: string; from?: string; to?: string }[];   // every package the restart adds, changes or removes — dependencies too
  usedBy: readonly InstanceKey[];                  // entries whose type or nested plugin (04 §8) is in this package, or is lost with the change (below)
};

type StagedChanges = {                             // a removal has no package left to report, a rollback may change several
  changes: PackageReport['changes'];
  usedBy: readonly InstanceKey[];                  // entries whose type or nested plugin is in one of `changes`, as it runs now or as staged, or is lost with the change (below)
};
```

```
installPackage({ npm: { name: '@acme/kapsle-wm3f', version: '1.4.2', integrity: 'sha512-…' } })   // as inspectPackage showed it
  → { name: '@acme/kapsle-wm3f', version: '1.4.2', status: 'active', integrity: 'sha512-…',
      plugins: [ { kind: 'driver', id: 'acme.wm3f', status: 'unresolved' }, … ],
      changes: [ { name: '@acme/kapsle-wm3f', to: '1.4.2' }, { name: 'crc', to: '4.3.2' } ], usedBy: [] }
packages.pending → true

// running: A 2.0, B 1.0, used by drivers.B1 · previous: A 1.0
rollbackPackages()
  → { changes: [ { name: 'A', from: '2.0.0', to: '1.0.0' }, { name: 'B', from: '1.0.0' } ], usedBy: ['drivers.B1'] }
```

- **Refused, nothing changed:**
  - `not-active`: the package to install would not be `active`. The `PackageReport` is the error's `info` (05 §2).
  - `in-use`: a plugin a static entry uses would be lost, by an install, a removal, a rollback, a disable or an enable (the check is only that the static entries' `type`s still resolve, not the full config check).
- **A plugin is lost** when it is there now and not after the restart. Its package may be another one than the changed: one that `requires` it turns `incompatible` (04 §7). When only dynamic entries use the plugin, or none, the change is allowed: the entries will be left out (02 §7), and `usedBy` says which.

  ```ts
  // @acme/x requires { "@acme/owner": ">=1 <2" } · dynamic: drivers.X1 { type: acme.x }
  removePackage({ name: '@acme/owner' })
    → { changes: [ { name: '@acme/owner', from: '1.0.0' } ], usedBy: ['drivers.X1'] }    // X1 static → in-use
  // after the restart: @acme/x is installed and incompatible, X1 is left out
  ```
- **Enable and disable** change one name in `plugins.json` (04 §9.2). `in-use` is checked with `next` and with `current`, because a `discardStaged` brings `current` back:

  ```text
  running: A 1.0, which requires B · static: drivers.S, a plugin of A · next: A 2.0, which does not require B
  disablePackage B  → in-use: after a discardStaged, S would lose its plugin. After the restart it is allowed
  ```
- **`enablePackage` also takes a name that is in no root**, when `plugins.json` holds it, or is broken and may hold it. Any other name in no root is `unknown-package`, for `disablePackage` always. So a package removed while disabled can come back:

  ```text
  A is disabled · removePackage A · restart
  installPackage A  → not-active, `disabled`
  enablePackage A   → taken out of plugins.json
  installPackage A  → staged
  ```
- **A built-in** is never removed or disabled (`builtin`); **a system package** only enabled or disabled (`system`).
- **A user copy of a built-in or system package** (`conflict`, 04 §7) can be removed: `removePackage` answers `builtin` or `system` only when there is no user copy. `plugins.json` holds names, not copies, so enabling or disabling the name of a built-in is always `builtin`.
- **One staging at a time** (`busy`), shared with `kapsle plugins sync` through a lock file (04 §9.5). Enable and disable take the lock too, so the packages they are checked with do not change meanwhile. npm runs with a deadline; its failure answers `npm-failed` with npm's own message.
- **Access:** every package write is `administer` with `proof`; `inspectPackage` is `administer` (09 §3.2).
- **Locked** (04 §9.5): the readings, `describe`, `inspectPackage` and `restartDaemon` work; the user root changes only through `kapsle plugins sync`.

## 3. Apply

### 3.1. The flow

```
apply(cs)
 1. another apply or a reload is running          → busy
 2. cs.baseRevision ≠ revision                    → conflict — two tabs, or a hand edit
 3. candidate = dynamic + cs; types of added and changed entries resolved in this worker (§2.2)
 4. main: 1 and 2 again, for 2 it reads the dynamic file again (§5.1);
    then 02 §7 steps 3–5 on static ∪ candidate   → issues ⇒ { outcome: 'invalid' }, nothing touched
 5. main writes the files (§5.2)
 6. main answers { outcome: 'applied', revision, plan }
 7. main runs 02 §7.1's prepare and commit; progress in config.reload
```

**The candidate** starts from the entries with `source: 'dynamic'` in the `config` reading; the driver never reads the dynamic file, which may hold plain values (§4). An entry is **changed** when it differs from the one in the reading. The reading does not show all the file has, so `main` completes the candidate from the file as it last read it:

| In the file | In the candidate | Written |
|---|---|---|
| an entry | the same as in the reading | the file's entry, untouched |
| an entry the reading does not show as dynamic: the static file has its id too, or it is no valid `Entry` (§2.2) | absent | the file's entry, untouched — only a hand edit removes it |
| does not parse, and no earlier content was read | — | the candidate alone |

```yaml
# static: drivers.PLC    dynamic: drivers.PLC (left out, id-collision), drivers.EXT
# apply { apis: { set: { mqtt: … } } }: the driver sends EXT and mqtt, main writes PLC, EXT and mqtt
```

**A file that does not parse can be replaced**, because the UI has to be able to fix it (02 §7). Its reading has `revision: 0` (§2.3). When it broke while the daemon runs, `main` completes the candidate from the content it read before, so an apply keeps the other entries. After a start there is none; the last good entries are in the newest revision copy, so `rollback` brings them back. A new revision is always above the file's and every kept copy's.

**`main` repeats checks 1 and 2**, because a `systemctl reload` or a hand edit may come before the driver knows. `ApplyResult` has no arm for them, so `main` answers `invalid` with the one issue `{ path: [], code: 'rule', rule: 'busy' }`, or `'conflict'`. The driver answers its caller with the error of that name (§2.4), never with the issue.

**`apply` answers before the reload runs**, for two reasons:

- An apply relayed by an api the reload stops would never be answered: drain waits for the call in flight, the call waits for the reload, until drain gives up (29 §3) and the connection closes.
- The result survives a reconnect: progress lives in `config.reload` and `instances`, not in a response that may never arrive.

```
apply(cs)                  → { outcome: 'applied', revision: 43, plan: { 'apis.ws': 'change', 'drivers.EXT': 'change', 'apis.mqtt': 'start' } }
config.reload              → { revision: 43, phase: 'done', results: { 'apis.ws': 'ok', 'drivers.EXT': 'ok', 'apis.mqtt': 'failed' } }
instances['apis.mqtt']     → { state: 'failed', lastError: 'start: ECONNREFUSED nas:1883', … }
```

### 3.2. Progress

```ts
type ReloadProgress = {
  revision: number;
  phase: 'prepare' | 'commit' | 'done' | 'rejected';   // rejected: 02 §7 steps 2–5 failed, nothing touched
  results: Record<InstanceKey, 'ok' | 'failed'>;       // per instance in the plan; 'failed' ⇒ its lastError
};
```

A `start()` that fails in commit is accepted, not retried (02 §7.1): the revision is current, the instance shows `failed`.

### 3.3. Rollback

`rollback` applies a kept revision's `drivers:` and `apis:` as the whole candidate, through §3.1. An entry whose id the static file has now, or that is no valid `Entry`, is left out of the candidate, so it cannot block the rollback. A rollback makes a new revision; history is never rewritten, except that a newly `sensitive` value moves out of it (§4). Its secret refs still resolve: a secret is kept while any kept revision refers to it (§5.2). A `hidden` in it takes the value the file has now (§4); where the file has none, the outcome is `invalid`.

## 4. Secrets

A member marked `sensitive` (06 §4) is never read back.

```yaml
# what the config reading and the dynamic file show
password: { $secret: k7f3q2mxa9 }

# in a changeset
password: { $secret: k7f3q2mxa9 }   # keep — the ref as read
password: n3w-pa55                  # a new value — main stores it under a new ref
                                    # left out — removed (only if the member is optional)
```

- **Storage.** Values live in the secrets file (§5.1), keyed by a random ref, each with the entry it belongs to. The dynamic file and every revision hold refs only; the exceptions are below.

  ```yaml
  # /var/lib/kapsle/config.secrets.yaml — mode 0600
  k7f3q2mxa9: { owner: apis.mqtt, value: n3w-pa55 }
  ```

- **A ref is valid only in its `owner` entry.** Anywhere else, or unknown, it is `sensitive-missing` (06 §5).
- **Resolved late.** `main` puts the stored value in place of a ref only when it checks a body and hands `Config` to an instance (02 §7 step 4). The `main` driver never holds a stored value; a new one passes through it once, on its way to `main`.
- **Static entries.** The human writes a value in the static file; the `config` reading shows `{ $secret: static }` instead.
- **No schema, no value.** `main` cannot tell a password from a host name when no schema describes the member. In a dynamic entry it then shows `{ $secret: hidden }`, in the readings and in the revision copy; the file keeps what it has.

  ```yaml
  # the file: the plugin is not installed, the password was typed by hand
  { type: acme.wm3f, host: 10.0.0.7, password: n3w-pa55 }
  # the reading and the revision copy
  { type: acme.wm3f, host: { $secret: hidden }, password: { $secret: hidden } }
  ```

  | Not described | Hidden |
  |---|---|
  | the entry's `type` does not resolve | every member of the body; the head stays |
  | a nested plugin (04 §8) does not resolve | its `config` |
  | an unknown field | that field |

  - Each is hidden whole, as one `hidden`. A ref stays a ref.
  - **In an entry equal to the one in the newest revision copy, such values are shown**: `main` wrote it, so its secrets are refs already. Removing a plugin therefore hides nothing. This is only about values no schema describes: a plain value of a `sensitive` member is never shown.
  - **Sent back, `hidden` keeps what the file has**, so an apply of another entry changes nothing here. `main` puts the value in place before it checks. It is valid only at the same place of the same entry, with the same `type` (in a nested config, the same `use`); anywhere else, or where the file has no value, it is `sensitive-missing`.
  - **Limit:** such a password stays in plain text in the dynamic file until the plugin is back — then it moves to the secrets file (§5.1) — or the entry is removed.
- **A member newly marked `sensitive`** by a plugin upgrade: its plain value moves to the secrets file, out of the dynamic file and out of every kept revision copy.

  ```yaml
  # v1 of the plugin: the file and the copies
  { type: acme.cloud, apiKey: abc }
  # after the first start with v2: the file, the copies and the reading
  { type: acme.cloud, apiKey: { $secret: k7f3q2mxa9 } }
  ```

  - **When:** before the comparison of §5.1, so before anything is spawned. A new plugin version is loaded only at a start (04 §9.4); a reload only repeats a move that failed.
  - **No new revision**, and none is dropped or renumbered. A copy keeps its modification time, the `at` of `revisions` (§2.4).
  - **One ref for the same value of the same member**: a copy takes the ref the member has in the file or in another copy, when the stored value is the same. So `changed` (§2.4) stays right.
  - **A value that cannot be stored** — a number where the schema now wants a string — stays in the file, with its issue. The reading and the copies show `hidden`.
  - **If the move fails** (disk full), the start goes on and `main` logs an error. The value is still never shown: the reading shows `hidden`, and `main` names the copies that still hold it in `unmoved` (§2.2). Until a later start or reload finishes the move, the `main` driver treats these copies as not kept: `revisions` leaves them out, `revision` and `rollback` answer `unknown-revision`.

    ```yaml
    # the disk is full at the first start with v2; copies 6 and 7 hold `apiKey: abc`
    config reading    → { type: acme.cloud, apiKey: { $secret: hidden } }
    snapshot.unmoved  → [6, 7]
    revision(7)       → unknown-revision      # after a reload with free space: the copy, with a ref
    ```
  - **Limit:** back on the old plugin version (`rollbackPackages`), the entry is left out: a ref in a member that is not `sensitive` is a `type` issue (06 §5). The admin types the value again.
  - **For the user docs:** the move does not undo earlier reads. Whoever had `view` may know the value, so the admin should change it.
- **Never logged** — not by `main`, not by the `main` driver, not in an issue's message.

## 5. Files

### 5.1. Layout

```
/etc/kapsle/config.yaml                       static — by hand; the daemon never writes it
/var/lib/kapsle/config.dynamic.yaml           dynamic — the current revision; refs only, with the exceptions of §4
/var/lib/kapsle/config/revisions/000043.yaml  the last keepRevisions revisions; refs and `hidden`, never a secret, unless a move failed (§4)
/var/lib/kapsle/config.secrets.yaml           secrets, mode 0600
```

- The dynamic file stores entries as the user set them — no filled-in defaults — so a changed default in a newer plugin version takes effect.
- A hand edit is allowed. On the next start or reload, also one that is then rejected, `main` compares the file with the newest revision copy, both with newly `sensitive` values moved out, and with `hidden` for a value that no schema describes or that cannot be stored (§4). If they differ, it gives the file a new revision and writes it back in §5.2's order — a plain value typed into a `sensitive` member moves to the secrets file on the way. A tab still holding the old `baseRevision` gets `conflict`.
- **An apply finds a hand edit that no reload has read**, because `main` reads the dynamic file again (§3.1 step 4). If its content is not what `main` last read or wrote, `main` takes it in as above, but reloads nothing: the reading shows the edit (§2.3), and the apply is `conflict`. The next apply or reload checks the edit and makes it run.

  ```yaml
  # the reading: revision 5, A. The file, edited by hand: A, HAND
  apply(baseRevision: 5)  → conflict                # the reading: revision 6, A, and HAND left-out
  apply(baseRevision: 6)  → applied, revision 7     # its plan has drivers.HAND: start
  ```

  - A file that did not parse and still does not is no new edit, so an apply can replace it.
  - **Limit:** an edit saved after this check, while the apply still runs, is lost.
- The dynamic file starts with a comment saying it is written by kapsle and edited through the inspector.

### 5.2. Write order

```
1. add new secrets                      config.secrets.yaml — tmp + fsync + rename
2. the dynamic file                     tmp + fsync + rename
3. the revision copy                    revisions/<n>.yaml — with `hidden` values (§4)
4. drop revisions beyond keepRevisions, then secrets that neither the dynamic file nor a kept revision refers to
```

Each step is atomic by itself, so a copy taken between any two is consistent: every ref in the dynamic file exists in the secrets file — at worst there is one secret too many, or the newest revision copy is missing. After a crash between 2 and 3, `main` writes the missing copy at startup.

Moving newly `sensitive` values (§4) keeps this order; its step 3 rewrites every copy that holds one, each with tmp + fsync + rename. After a crash the next start moves what is left.

### 5.3. Backup — for the user docs

An admin procedure, not an api: the user docs are written from this.

- **Config:** the four paths of §5.1. A live copy is safe (§5.2).
- **The whole box:** also the KV store, `/var/lib/kapsle/kv/*.db` and `*.secrets.db`, and every other `kv-store`'s `path` (10) — stop the daemon, or copy each with `sqlite3 <db> ".backup <file>"`.
- **Not needed:** `/etc/kapsle/autogen*.yaml` (regenerated) and the hardware definitions (from the package).

```sh
systemctl stop kapsle
tar czf kapsle-$(date +%F).tgz /etc/kapsle/config.yaml /var/lib/kapsle
systemctl start kapsle
# restore: stop, untar to /, start
```

- The archive holds secrets in plain text — protect it.
- Never restore one backup onto two boxes running at the same time: KV holds protocol identity (29 §4), e.g. Matter fabrics, and `/var/lib/kapsle/tls/` the node key (33 §10.1).

## 6. The bootstrap api

### 6.1. What it is

- **Reserved id `bootstrap`**, type `bootstrap`, package `api-bootstrap` (01 §11). At most one; never an entry in either file. `main` spawns it when `main.bootstrap.enabled` is not `off` (02 §7 step 6), which needs `dynamicConfig: true` (`bootstrap-needs-dynamic`, §2.4).
- **Its only job is to create the first WS API** linked to `main`, then send the browser there.
- **Plain `node:http`** — no ws-kit, no WS extensions, no auth. Linked to `main` only. It serves its own one-form page, not the inspector.
- **Its config** is `main.bootstrap`, `enabled` included (02 §7 step 3). With `off` there is no instance, so `off` is not in it:

```ts
const BootstrapConfig = Values.struct({
  enabled: Values.string({ enumValues: ['auto', 'always'] }),   // §6.2
  listen: Values.struct({
    host: Values.string({ default: '0.0.0.0' }),
    port: Values.uint16({ min: 1, default: 8088 }),
  }, { label: 'Listen', default: {} }),                         // may be left out: `{ enabled: auto }` is a whole config
});
```

### 6.2. When it listens

It follows `main:config` and `main:instances` itself; `main` knows nothing about ws apis.

```ts
const inConfig = (c: ConfigReading) =>
  Object.values(c.apis).some(v => v.entry.type === 'ws' && (v.entry.drivers ?? []).includes('main'));
const wsSeesMain = (c: ConfigReading, instances: readonly InstanceInfo[]) =>
  inConfig(c) || instances.some(i => i.kind === 'api' && i.type === 'ws' && i.links.includes('main'));

onChange((c, instances) => {
  if (enabled === 'auto') wsSeesMain(c, instances) ? closeListener() : openListener();
  // 'always': the listener stays open; GET / redirects while inConfig(c)
});
```

**Configured, not running.** A ws api counts in either file, left out or not (02 §7). One that fails to start therefore never reopens a bootstrap. One that a hand edit took out of the file counts until a reload has removed its instance (§2.3): the edit alone never opens `/setup`. **The ws api that `/setup` creates has the `public` extension (33 §7.1): everything is open until auth is set up in the Inspector (30 §3.4)** — the setup page says so before the form, and the Inspector shows a banner while it is. `/setup` runs on plain `http`; the auth setup refuses to run over it (30 §3.4). Bootstrap is setup, not lockout recovery — recovery is a static ws api (02 §4), a rollback over SSH (copy a revision over the dynamic file and `systemctl reload`), or `kapsle auth reset-admin` for a lost admin password (30 §13).

### 6.3. HTTP

```
GET  /        → the setup page; 302 to the ws api's URL (§7) once inConfig (§6.2)
POST /setup   { host?, port, tls?, publicUrl? }
              // `tls` is written as { source: 'files', certFile, keyFile } — 33 §10.1
              → main:apply({ baseRevision, apis: { set: { ws: { type: 'ws', drivers: ['*', 'main'], listen: { host, port, tls }, publicUrl, extensions: [{ use: 'public' }, { use: 'inspector' }] } } } })
              → 201 { url } | 409 { error: 'ws-exists' | 'conflict' | 'busy' } | 422 { issues }
```

`ws-exists`: a ws api already sees `main`. `conflict` and `busy` are `apply`'s own (§2.4), passed on and not retried: the page asks the user to try again. Any other error of the call is mapped as in 29 §8.

`listen` (with `tls` inside, 29 §9) and `publicUrl` are api-ws's own keys (33); bootstrap knows them because it creates that api. The `inspector` extension serves the SPA (34 §2); without it the 302 would lead nowhere. Bootstrap answers the POST first, and only then does a reload close its listener in `auto` mode (§3.1's reason).

**The warning** on the page: "Anyone on your network, and any website they open, can control this node. Set up a login in the Inspector." The form takes no secret, because it is sent over plain `http`: `tls` holds paths of files on the node, and there is no password field.

## 7. The SPA and the api serving it

When a changeset touches the api the inspector (34 §3) is connected to:

1. **Before.** `validate`'s plan names the SPA's own api — the hello carries `apiId` (33). The SPA says the connection will drop for a moment. If the change touches `listen` or `publicUrl`, it also says how to get back in if the api does not come back (§6.2).
2. **After the answer.** Redirect only when the URL changes:

   ```ts
   // e: the ws api's entry with its schema's defaults filled in (describe, 06 §4) — the file stores none (§5.1)
   const urlOf = (e: WsEntry) => e.publicUrl
     ?? `${e.listen.tls ? 'https' : 'http'}://${isWildcard(e.listen.host) ? location.hostname : e.listen.host}:${e.listen.port}/`;

   if (urlOf(next) !== urlOf(prev)) location.assign(urlOf(next));   // otherwise reconnect in place
   ```

   With `publicUrl` set and unchanged there is no redirect, even when the port changes — a reverse proxy in front is the admin's.
3. **Reconnect** with backoff to the same URL; once connected, read `config.reload`.
4. **No connection within 30 s** → an "api unreachable" page: what was changed, and how to get back in (§6.2).

## 8. Testing

Tier 1 (unit; `basics/03-Testing.md`), against a `FakeMainControl` (§8.1), `FakeNpm` (04 §11) and a temp directory for the files:

- Readings follow `snapshot`/`onChange`; a left-out entry shows `state: 'left-out'` with its issues.
- `apply`: a stale `baseRevision` is `conflict`; a second apply while one runs is `busy`; `invalid` writes nothing; the answer precedes the first prepare. An `invalid` of `main` with the rule `busy` or `conflict` is that error for the caller.
- The probe (§2.2): a left-out entry whose plugin throws, not changed, is in the candidate `main` gets and does not stop the apply; the same entry changed is an issue, and `main` is not asked. A rollback probes only what differs from the reading.
- The candidate (§3.1): a dynamic entry whose id the static file also has, and one with no `type`, stay in the file after an apply of another entry; a file that does not parse is replaced by an apply and by a rollback, with a revision above the newest copy. A rollback to a revision with an id the static file has now sends no entry for that id.
- A rejected reload of a hand edit that changes A, removes B and adds an invalid BAD (§2.3): `config` shows the edited A `active`, BAD `left-out` with its issue and no B; `instances` is as before. An apply of another entry is `invalid` with BAD's issue. With BAD removed it is applied, and its `plan` has A and B. A valid entry the same edit adds is `left-out` without an issue. A rollback to the revision before the edit is applied. The same edit with a static file that fails step 3 of 02 §7 gets a new revision too.
- A dynamic file that stops parsing (§2.3, §3.1), then a rejected reload: `revision` is 0 and the entries stay. An apply of another entry writes them with the content read before; a value the reading shows as `hidden` (§4) is written as its real value. A static file that does not parse: entries and `revision` stay.
- A hand edit no reload has read (§5.1): an apply is `conflict`, the edit has its own revision and copy, the reading shows it, and no runner is called. The next apply on that revision is applied, with the edit in its `plan`. An edit that does not parse: `conflict` and `revision: 0`, then an apply replaces it. A change of comments only is no edit.
- A fixture plugin that throws on import: `describe` answers `load-failed`, its status in `packages` turns `load-failed`, and `FakeMainControl` never resolves it.
- `usedBy` in `packages` follows the config: a dynamic entry's type puts its key in the package's list, a plugin in the snapshot's `nested` too, and no fixture plugin is loaded; `keptOutside` follows the kind's `defines` entry; `hasPrevious` is false until a generation was replaced.
- Packages (§2.5), against `FakeNpm` (04 §11): `installPackage` stages `next` and never writes `current`; a would-be `conflict` answers `not-active`, with the report and its `detail` in `info`, and stages nothing; removing a package a static entry uses is `in-use`, and so is a rollback that drops it; one a dynamic entry uses is staged with `usedBy`; a rollback that changes one package and drops another names both in `changes`; a removal, an update and a rollback after which another package's `requires` is not met are staged, with the entries of that package in `usedBy`, and are `in-use` when a static entry uses it; so is disabling a package it `requires`, and enabling one that conflicts with it; a built-in is `builtin`; a second install while one runs is `busy`; `discardStaged` and `rollbackPackages` move only `next`; `inspectPackage` leaves no `next` and no `.building-*`, and is `busy` while the lock is held; a `name` outside the npm grammar is `bad-source` for both, and npm is not run; a removal that npm fails is `npm-failed` and stages nothing; `publisher` is the registry's, and absent when it gives none.
- Enable and disable (§2.5): both are `busy` while the lock is held; a disable after which a static entry has its plugin with `next`, but not with `current`, is `in-use`, and so is the reverse; a package removed while disabled is `not-active`, and is staged after `enablePackage`; a name in no root and not in `plugins.json` is `unknown-package`. With a broken `plugins.json` (04 §9.2): enabling one package leaves every other one of the system root, `current`, `next` and `previous` disabled; a disable writes the file too; `enablePackage` takes a name in no root.
- A name in two roots (§2.5): `removePackage` stages the removal of the user copy of a built-in and of a system package; without a user copy it is `builtin` or `system`; enabling or disabling the name of a built-in is `builtin`, also with a user copy.
- `nested` in the snapshot of `main` (§2.2): an entry with a nested plugin, one nested in that one, and an unread hand edit are all there; an entry whose `type` does not resolve has no key.
- Package settings (§2.5): `packages.locked` and `declared` follow the snapshot; after an `onChange` with `locked: true` the next package write is `plugins-locked`; an install runs with the snapshot's `registry`, also after it changed; a package whose `requires.kapsle` does not hold for the snapshot's `kapsleVersion` answers `not-active`; a package that conflicts with one in the built-in or system root answers `not-active`.
- Write order (§5.2): stopped after each step, the files on disk read back consistent; the missing revision copy is written at startup.
- Revisions: `revision` returns a kept revision's file with refs only and `unknown-revision` for a pruned one; `revisions` is newest first, with the copy's modification time as `at`; `changed` lists the entries added, changed and removed since the next older kept copy, `[]` for the oldest once older ones are pruned, all entries for revision 1; pruning beyond `keepRevisions`; a secret survives while a kept revision refers to it; `rollback` makes a new revision.
- Secrets (§4): a ref keeps the value, a plain value gets a new ref, a left-out optional member is removed; a ref from another entry is `sensitive-missing`; no reading, issue or log line ever holds a stored value.
- Values without a schema (§4): with an unknown `type`, a hand-edited entry shows its head and `hidden` members, a number too; in an entry equal to the newest revision copy they are shown; a missing nested plugin hides only its `config`, an unknown field only itself. No reading, revision copy, issue or log line holds the value.
- `hidden` sent back (§4): an apply of another entry leaves the value in the file; under another entry, another `type` or at a place the file has no value for, it is `sensitive-missing`; a rollback to a revision with `hidden` takes the file's value. Once the plugin is back, the password moves to the secrets file and the reading shows its ref.
- A start with an unchanged file, also one with `hidden` values, makes no new revision (§5.1).
- A newly `sensitive` member (§4), its plain value in the file and in the kept copies: after a start the file, the copies and the reading hold one ref, in a nested config too; no new revision; `at` and `changed` of `revisions` are as before. A copy with another value gets another ref; an entry only an old copy has is moved too; a rollback to an old copy gives the instance that copy's value.
- That move (§4, §5.2) stopped after each step, and between two copies: the next start finishes it, with no new revision. A hand edit in the same file: one new revision. A number where a string is wanted: `hidden` in the reading and the copies, and a second start makes no new revision.
- A write of that move that fails (§4): the daemon starts, the reading shows `hidden`, and `unmoved` names exactly the copies that still hold the value. With `unmoved: [7]`, `revisions` has no 7, and `revision` and `rollback` of 7 are `unknown-revision`. A reload that can write finishes the move, and `unmoved` is gone.
- Static mode: every config write is `static-config`; readings, `describe`, `restart`, `reload` and `restartDaemon` work; package writes work unless locked.
- Locked: every package write is `plugins-locked`, in static and dynamic mode alike; `inspectPackage` and `restartDaemon` work.
- Bootstrap config (§6.1): `{ enabled: 'auto' }` alone passes the check and decodes to `listen` `0.0.0.0`, `8088`.
- Bootstrap: `auto` opens and closes as `wsSeesMain` changes; `always` stays open. A ws api gone from `config` but still in `instances`: `auto` stays closed, with `always` a `POST /setup` is `ws-exists`; once it is gone from both, `auto` opens. `POST /setup` when `apply` is `conflict` or `busy`: 409 with that `error`, and `apply` is called once.
- `urlOf` (§7): `publicUrl` unchanged with a new port → no redirect; no `publicUrl` and a new port or host → redirect; a wildcard host keeps the browser's hostname.

**Tier 2/3 (E2E)** — cases that join modules or touch a transport:

- Bootstrap, over plain HTTP: `always` redirects; POST answers 409 `ws-exists` when a ws api sees `main`, 422 with issues, 201 with the url.

### 8.1. Fakes

In `driver-main/testing` (`basics/03-Testing.md` §1.1.6).

**`FakeMainControl`** implements `MainControl` (§2.2). The `main` driver is an adapter over it, so a test says what `main` answers and checks what the driver asked.

```ts
class FakeMainControl implements MainControl {
  constructor(initial?: Partial<ControlSnapshot>)
  set(patch: Partial<ControlSnapshot>): void                  // the world changes: config, runner states, reload progress, main.plugins; `onChange` fires
  onValidate(reply: { issues: Issue[]; plan: ReloadPlan } | ((c: DynamicFile) => { issues: Issue[]; plan: ReloadPlan })): void
  onApply(reply: ApplyResult | ((c: DynamicFile, baseRevision: number) => ApplyResult | Promise<ApplyResult>)): void   // a promise left pending is an apply that is running
  readonly calls: readonly { method: 'validate' | 'apply' | 'restart' | 'reload' | 'restartDaemon'; args: readonly Value[] }[]
}
```

`restart`, `reload` and `restartDaemon` resolve and are logged in `calls`. `validate` and `apply` with no reply set throw in the test.

Scripted, so no contract suite: `MainControl` has one implementation, in `main`, and `main`'s own tests meet the real one.

The package operations of §2.5 run in `plugin-stage` (04 §9.3), which `driver-main` calls; its tests use `FakeNpm` from `plugin-stage/testing` (04 §11).

## 9. Open

None. Package bootstrapping and plugin usage outside config are 04 §12's.
