# 17 — System driver

## 1. Scope

`driver-system` — host facts, OS/package versions, live loads, network, running processes, and log
reads, exposed through the same driver-kit contract every other driver uses (09). Its transport is
the filesystem and `/proc`, not a bus — 01 §2 already treats system configuration as a driver for
exactly this reason, the same way 10 treats a KV store as one.

**Sources in v1 are files** — `/proc`, `/sys`, `/etc/os-release`, `/etc/machine-id`, `/var/lib/dpkg/status` and configured plain log files — **and two Node calls** for what no file holds: `fs.statfs` for the size of a filesystem (§4) and `os.networkInterfaces()` for addresses (§5). Neither starts a child process. A systemd journal source needs one and is not part of the first batch.

**Every read is bounded:** at most 1 MB and 2 s. Only `/var/lib/dpkg/status` may have up to 16 MB, because it grows with the number of installed packages. Over a bound a method answers `timeout`, a reading `unreachable` (§2). For a method the 2 s hold for the whole call. A log page has at most 200 lines, from at most 1 MB of the log: at 1 MB the page ends, which is no error (§7).

**No write surface exists here in v1.** No `channel`, no `SET`, no mutating `method` — everything
below is `reading` or a `CALL` with `effect: 'none'`. This driver can see more of the host than any
other; §8 states why that stays one-directional for now.

## 2. Endpoints

| Tail | Shape | Cadence | Notes |
|---|---|---|---|
| `info` | reading | once, at `configure`/`reload` | host + hardware identity, OS/package versions — §3 |
| `load` | reading | at `start`, then every 5 s | CPU, RAM, storage usage and mount layout together — §4 |
| `network` | reading | at `start`, then every 5 s | interfaces and addresses — §5 |
| `processes` | method | on call | live process snapshot — §6 |
| `log` | method | on call | pages of a log source, newest last, filtered by level and instance — §7 |

Five single-`'@'`-field devices (09 §3.4), all bound once at `attach()` (09 §3.10) — the same shape
10 §5 uses for the KV-store driver. The endpoint table never changes after startup: no dynamic
binding, no `generation` bump past the first one. No groups (09 §3.8): five devices, shown as one flat list.

**A source that cannot be read** — missing, malformed or over a bound of §1 — makes its whole reading unreachable: the driver marks the device so (09 §3.15), and its `GET` answers `unreachable`. No old value is served, because these structs have no field that would mark it as old.

```text
/proc/meminfo is good at start   → GET load: the value
malformed 5 s later              → GET load: unreachable · $unreachable: ['load'] · network still answers
good again at the next scan      → GET load: the new value, also emitted · $unreachable: []
```

- `load` and `network` are read again at the next scan, `info` only when it is computed again (§3).
- `configure` and `start` succeed all the same: one odd file must not stop the other endpoints.
- A single mount (§4), interface (§5) or process (§6) that cannot be read is only left out.

**A method answers for its one call** (09 §3.6), and `$unreachable` stays as it is:

```text
log, the file of the source is missing or may not be read → unreachable
log, there is no such source (§7.1)                       → source-not-found
processes, /proc cannot be listed                         → unreachable
either one, not done after 2 s                            → timeout
```

## 3. Host and identity facts — `info`

```ts
const SystemInfo = Values.struct({
  hostname:        Values.string(),
  machineId:        Values.string(),                 // /etc/machine-id, verbatim
  kapsleVersion:  Values.string(),                  // this package's own package.json version
  osVersion:        Values.string(),                  // /etc/os-release, PRETTY_NAME
  packages:         Values.array(Values.struct({ name: Values.string(), version: Values.string() })),  // unipi-* entries, dpkg status db
  hardware:         Values.struct({ model: Values.string(), family: Values.string(), serialNumber: Values.string() }),  // §3.1 — absent when unresolved
  bootTime:         Values.timestamp(),               // /proc/stat btime — the Inspector's "booted 12 d ago" (34-04-01)
});
const Info = device('info', { '@': reading(SystemInfo, { subscribe: false }) });
```

Computed once at `configure()`, recomputed at `reload()` only if config actually changed — never
re-read mid-run, because none of this changes without a restart. `/var/lib/dpkg/status` is parsed
directly for `unipi-*` entries; never `dpkg -l` (§8).

The db also keeps packages that are not on the host. The last word of `Status` is the state; an entry that is `not-installed`, `config-files` or `half-installed` is left out:

```text
install ok installed        → listed
install ok half-configured  → listed: the files are in place. The daemon can start in the middle of an upgrade, and `info` is not read again after it
deinstall ok config-files   → left out: removed, only its configuration is kept
```

### 3.1. Hardware identity is borrowed, not detected here

`model`/`family`/`serialNumber` are 14's job (register 1004 and its census fallback) — this driver
never talks to Modbus. They appear only when this driver's own config names a `hardwareDriver` id,
reached through a declared link (01 §7, 02 §6) with one `CALL` against whatever 14 exposes for this.
No configured link, or a link with nothing to report ⇒ `hardware` is absent — 08 §2's "no value yet"
rule, never a guessed default. **Open** — the exact endpoint this calls on `driver-onboard` is 14's to
define; this file only commits to the shape of asking.

## 4. Loads — `load`

```ts
const SystemLoad = Values.struct({
  cpu:     Values.struct({ load1: Values.float32(), load5: Values.float32(), load15: Values.float32() }),   // /proc/loadavg
  ram:     Values.struct({ totalKb: Values.uint32(), usedKb: Values.uint32(), freeKb: Values.uint32() }),   // /proc/meminfo
  storage: Values.array(Values.struct({
    mount: Values.string(), device: Values.string(), fsType: Values.string(),
    totalKb: Values.uint32(), usedKb: Values.uint32(), freeKb: Values.uint32(),
  })),   // one entry per mounted filesystem in /proc/mounts, sizes from fs.statfs — layout and usage travel together, never two endpoints
});
```

| | `totalKb` | `freeKb` | `usedKb` |
|---|---|---|---|
| `ram` | `MemTotal` | `MemAvailable` | total − free |
| `storage`, as `df` | `blocks` | `bavail`, what a normal user can still write | `blocks` − `bfree` |

`statfs` counts blocks of `bsize` bytes: kB = blocks × `bsize` / 1024, rounded down.

```text
MemTotal 1000, MemFree 100, MemAvailable 600   → totalKb 1000, freeKb 600, usedKb 400: the page cache is not used memory
bsize 4096, blocks 1000, bfree 300, bavail 250 → totalKb 4000, freeKb 1000, usedKb 2800: 200 kB are reserved for root
```

A mount whose `statfs` fails or takes over 2 s (§1) is left out of that scan; the others stay.

**A hanging `statfs` is bounded.** The 2 s end the waiting, not the call: it keeps one of the 4 libuv pool threads that all file reads of the process share, also those of other workers. So:

- mounts are asked one after another, in the order of `/proc/mounts`;
- a mount whose earlier call has not returned is not asked again, and is left out until it returns;
- while 2 calls hang, no further mount is asked: that scan keeps the mounts already read, the next ones give an empty `storage`. `cpu` and `ram` are read as always.

`subscribe: true`, refreshed by an ordinary `scheduleRepeating` scan (07 §5.2) every 5 s, `overrunPolicy:
'skip'` — a late CPU/RAM read next tick is harmless, the same reasoning 08 §4 gives for any read-only
scan. The interval is fixed, with no config key. There is no separate "filesystem layout" endpoint: a mount's device/type and its usage numbers
are one array entry, and a mount that disappears between scans simply drops out of the array on the
next one, same as any other topology-shaped reading.

## 5. Network — `network`

```ts
const SystemNetwork = Values.struct({
  interfaces: Values.array(Values.struct({
    name: Values.string(), mac: Values.string(), up: Values.bool(),
    addresses: Values.array(Values.struct({ family: Values.string(), address: Values.string(), prefix: Values.uint8() })),
  })),
});
```

- **Interfaces** are the entries of `/sys/class/net`: `mac` is `address`, `up` is `operstate` `up` or `unknown` — `lo` reports `unknown`.
- **Addresses** are joined by name from `os.networkInterfaces()`: `family` as Node gives it (`IPv4`, `IPv6`), `prefix` from `cidr`. Node lists only running interfaces that have an address, so any other one has `addresses: []`.
- **An interface whose files cannot be read** is left out of that scan, the others stay: it can disappear while it is read.

`subscribe: true`, same scan-loop treatment as `load`. v1 is poll-only: no routes, no DNS
resolvers, no netlink-driven refresh.

## 6. Processes — `processes`

| Method | Effect | Args | Result | Notes |
|---|---|---|---|---|
| `processes` | `none` | *(none)* | `Process[]` | a snapshot, never a subscription |

```ts
type Process = { pid: number; name: string; cpuPct: number; rssKb: number };
```

Read straight from `/proc/<pid>/stat` and `/proc/<pid>/status` for every numeric entry under `/proc`
— never `ps`, never any exec (§8). Deliberately minimal: no cmdline, no uid, no thread count. A
client wanting more is asking for a different tool, not a bigger version of this one — the same
framing 10 §3 gives `get`/`has`.

**`cpuPct`** is the CPU use during the call, as `top` shows it: 100 is one full core, so a process with several threads can pass 100. The driver reads `utime + stime` of every process twice, 500 ms apart on `ctx.clock`, and divides by the time that really passed. A clock tick is 1/100 s (Linux `USER_HZ`).

```text
ticks 1000 → 1050 in 500 ms                      → cpuPct 100
idle for 10 h, one full core for the last minute → cpuPct 100, not the 0.2 of an average since its start
```

- The list is that of the second read. A process that was not in the first one has `cpuPct: 0`; so has a pid that now belongs to another process (its `starttime` differs).
- **`rssKb`** is `VmRSS`; a process without it, such as a kernel thread, has 0.

## 7. Logs — `log`

| Method | Effect | Access | Args | Result | Notes |
|---|---|---|---|---|---|
| `log` | `none` | `call: 'manage'` (09 §3.2) | `LogQuery` | `LogPage` | `errorKinds: ['source-not-found', 'cursor-invalid']` |

```ts
type LogCursor = string;   // opaque per source — "<inode>:<byteOffset>" for a file

interface LogQuery {
  readonly source: string;              // a ref of type system.logSource (09 §3.13)
  readonly since?: LogCursor;           // lines after it — following a source
  readonly before?: LogCursor;          // a page of lines before it — going back
  readonly limit?: number;              // default 200, at most 200
  readonly minLevel?: Level;            // 07 §3.6; a line without a level passes only when minLevel is absent
  readonly instanceId?: string;         // only lines an instance wrote (07 §3.5)
}

interface LogPage {
  readonly lines: readonly LogLine[];   // oldest first
  readonly cursor: LogCursor;           // the newest point the page covers — the next `since`
  readonly older?: LogCursor;           // the oldest point the page covers — the next `before`; absent at the start of what is kept
}

interface LogLine {
  readonly time?: Date;                          // pino's time; absent for a line kept raw
  readonly text: string;                         // a pino line's msg, or the raw line
  readonly level?: Level;                        // pino's level; absent for a plain line
  readonly instanceId?: string;
  readonly correlationId?: string;
  readonly fields?: Readonly<Record<string, Value>>;   // the rest of a pino line — placement, err with its stack, the call's own fields
}
```

- **Without `since` and `before`** the page is the last `limit` lines that pass the filters. **`since`** gives what is new — at most `limit`, and a `cursor` to continue; **`before`** gives the `limit` lines before it.
- **Filters apply in the driver**, before `limit` counts: info lines between two warnings take no place in a page of warnings.
- **A page covers** the log from its starting point until it has `limit` lines or has gone through 1 MB, whichever comes first. So it can have fewer lines than `limit`, or none. The client goes on from `older`, or from `cursor` with `since`; no line is skipped or given twice:

  ```text
  40 MB log, one warning 3.5 MB before its end, minLevel: 'warn'
  log {}                → lines: []             older: A
  log { before: A }     → lines: []             older: B
  log { before: B }     → lines: []             older: C
  log { before: C }     → lines: [the warning] older: D
  ```

- **Only whole lines are read.** A line cut by the 1 MB, or not yet ended by a newline, is left to a later call. A line over 1 MB is given in raw pieces of 1 MB, so that reading always moves on.
- `cursor-invalid` — never a silently empty read — covers a file source that rotated out from under an old offset; the client starts again without `since`. A cursor from one source used with another is `cursor-invalid` too.
- **Levels.** A pino line (§7.1 `parse: pino`) brings its own. A file line with `parse: none` has none.
- Lines with a level below the daemon's `main.logging.level` (07 §3.3) were never written; the Logs app says so rather than showing an empty debug view as "nothing happened".

### 7.1. Sources are configured, never named freely

```yaml
drivers:
  SYS:
    type: system
    log:
      sources:
        - id: unipitcp
          kind: file
          path: /var/log/unipitcp.log    # cursor is "<inode>:<offset>"
          parse: none                    # default for a file — pino for the built-in kapsle source
```

- **`kapsle`** is built in and always first: the daemon's own log (07 §3.3), parsed as pino. Its path is `ctx.daemonLogFile()` (05 §10), asked at every `log` and `$refs` call, so it follows a reload. When `main.logging.file` is not set there is no `kapsle` source: `$refs` does not list it and `log` answers `source-not-found` for it. A configured source may not use the id `kapsle`.
- **`parse`:** `pino` reads each line as 07 §3.5's fields; `none` keeps the raw line as `text`. A line that does not parse as pino is kept raw, never dropped.
- **Sources are a ref type**, `system.logSource` (09 §3.13): `CALL SYS:$refs { type: 'system.logSource' }` lists them for a picker, with their ids as labels.

A caller names a `source` id declared here; there is no path or unit a `CALL` can supply itself. This
is the direct fix for the `modbus_slave.set(print_log=N)` shell-out research/01 §3 flags — no
endpoint on this driver ever takes a filesystem path from a client.

## 8. Permissions — the security surface

This driver reads more of the host than any other, and calls no hardware at all, so its whole risk is
host-level, not bus-level:

- **No exec.** Every fact above comes from a file this driver parses itself (`/proc`, `/sys`, `/etc/os-release`,
  `/etc/machine-id`, `/var/lib/dpkg/status`), the two Node calls of §1 or a configured log source — never a
  spawned child process. `basics/02-Coding.md` §5's "prefer a maintained library" applies to the parsing, not to
  reaching for a shell instead of writing the parser.
- **No arbitrary file access.** Log sources are a closed, admin-configured allowlist (§7.1); nothing
  else on this driver accepts a path, a unit name, or a PID filter from a caller.
- **Read-only.** No `channel`, no `SET`, no mutating `method` exists here in v1 (§1). Anything beyond
  the five reads above answers `unknown-address` (05 §8), same as any other endpoint that doesn't
  exist.

Any future write — restart the daemon, reboot the host — is a new `method`, `effect: 'mutates'`,
reviewed on its own terms against this section; it is not implied by anything already here.

## 9. Placement

`worker_thread` (default). Nothing here is native code or CPU-heavy — a handful of `/proc` reads and
a config-sized set of log sources — so 01 §8's `child_process` case for native-crash isolation doesn't
apply, the same reasoning 10 §11 gives for the KV-store driver.

## 10. Testing

Tier 1 (unit; `basics/03-Testing.md`) only — no simulator, no hardware rig, this driver never touches
a bus:

- `info`/`load`/`network` parse fixed-format fixtures (a captured `/proc/meminfo`, `/etc/os-release`,
  a dpkg status db) into the exact struct shapes above. `fs.statfs` and `os.networkInterfaces()` are
  injected and faked (basics/03 §1.1.6).
- A missing, malformed, too long or too slow source (§2): `GET` of its reading answers `unreachable` and
  `$unreachable` lists it, the other readings still answer, `configure` and `start` succeed. `load` and
  `network` have a value again after the next good scan.
- `info`: a dpkg status db over 1 MB is read, one over 16 MB is not; `packages` leaves out the three
  states of §3 and lists the others.
- `load`: used and free of RAM and storage as in the examples of §4; a mount whose `statfs` fails or
  hangs is left out, the others stay. Over several scans a hanging mount is asked once, and again after
  its call returns; with 2 hanging no further mount is asked, and `cpu` and `ram` still update.
- `network`: an interface that is down is listed with `up: false` and no addresses; `lo` is up;
  one whose files cannot be read is left out, the others stay.
- `load` and `network` have a value after `start` without waiting for a tick, then are read every 5 s.
- `processes` against a fixture `/proc`-shaped directory tree — never the real one: `cpuPct` from two
  reads on a `FakeClock`, over 100 for several threads, 0 for a new process and for a reused pid; `rssKb` 0
  without `VmRSS`; a process that disappears is left out; `unreachable` when `/proc` cannot be listed,
  `timeout` after 2 s.
- `log`: additive read-then-resume against a fixture file, including the
  rotated-file case answering `cursor-invalid`; a `source` not in config answers `source-not-found`;
  without `since`/`before` the last `limit` lines; `before` pages back to the start, where `older` is
  absent; `minLevel` and `instanceId` filter before `limit` counts; a pino line yields level, instance,
  correlation and fields, a malformed one stays raw, without `time`; a missing file answers `unreachable`, a
  read over 2 s `timeout`; a page ends at 1 MB, also without a line, and `older` or `cursor` leads to every
  line exactly once; an unfinished last line comes once it has its newline; a line over 1 MB does not stop the
  reading; `kapsle` exists
  without config of this driver while `ctx.daemonLogFile()` gives a path, follows a changed path, is
  `source-not-found` without one, and cannot be redefined; `system.logSource` lists every source.
- Permissions: assert no test double for `child_process.exec`/`spawn` is ever invoked by this
  package — a standing guard, not a one-off assertion.

## 11. Open

- Hardware identity link to `driver-onboard` (§3.1) — the concrete endpoint is added when 14 defines it.
