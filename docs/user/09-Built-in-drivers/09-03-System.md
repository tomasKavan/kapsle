# 09.03 — Read the state of the host

The `system` driver tells you about the Linux host kapsle runs on. It only reads.

## Using it

```yaml
drivers:
  SYS:
    type: system
```

`GET SYS:load` answers (shortened):

```json
{
  "cpu": { "load1": 0.58, "load5": 0.27, "load15": 0.12 },
  "ram": { "totalKb": 16366596, "usedKb": 1580724, "freeKb": 14785872 },
  "storage": [
    { "mount": "/", "device": "/dev/root", "fsType": "ext4",
      "totalKb": 151361008, "usedKb": 62566036, "freeKb": 88778588 }
  ]
}
```

| Address | Holds | Read |
|---|---|---|
| `SYS:info` | `hostname`, `machineId`, `osVersion`, `kapsleVersion` (version of the driver package), `bootTime`, `packages` (name and version of installed `unipi-*` packages) | at start, and after a reload that changes the driver's config |
| `SYS:load` | `cpu`, `ram`, `storage` | every 5 s, can be subscribed |
| `SYS:network` | `interfaces`: `name`, `mac`, `up`, `addresses` (`family`, `address`, `prefix`) | every 5 s, can be subscribed |

- `storage` has one entry per mount, also `/proc`, `/sys` and the like, many with `totalKb: 0`. `usedKb` and `freeKb` count as `df` does.
- `ram.freeKb` is the available memory, so the page cache does not count as used.
- A filesystem of 4 TiB or more is too large for the `uint32` kB fields.

## List the processes

`CALL SYS:processes` takes about half a second and answers (shortened):

```json
[
  { "pid": 1, "name": "systemd", "cpuPct": 0, "rssKb": 16768 },
  { "pid": 1223, "name": "sshd", "cpuPct": 0, "rssKb": 7744 }
]
```

`cpuPct` is the CPU use during the call: 100 is one full core, a process with several threads can have more. `rssKb` is the memory the process holds in RAM.

## Read the logs

`kapsle` is the log of kapsle itself. It is there when `main.logging.file` is set. Add other log files as sources:

```yaml
main:
  logging:
    file: /var/log/kapsle/kapsle.log
drivers:
  SYS:
    type: system
    log:
      sources:
        - id: unipitcp
          kind: file
          path: /var/log/unipitcp.log
          parse: none     # default; `pino` for lines in the format of the kapsle log
```

`CALL SYS:log` needs `manage` access. With `{ "source": "kapsle", "minLevel": "warn" }` it answers:

```json
{
  "lines": [
    { "time": 1798272005, "level": "warn", "instanceId": "IO",
      "text": "a device is unreachable, still retrying",
      "fields": { "placement": "worker_thread" } }
  ],
  "cursor": "5679:389"
}
```

`time` is in seconds since 1970.

| You want | Send with `source` |
|---|---|
| the last lines | nothing else |
| the new lines | `since`: the `cursor` of your last page |
| the lines before a page | `before`: the `older` of that page; no `older` means this is the start of the file |
| only some lines | `minLevel` (`trace` … `fatal`), `instanceId` |

- `limit` is at most 200 lines, which is also the default.
- One call reads at most 1 MB of the file. A page can have few lines or none: go on with `older`, or with `cursor` when you use `since`.
- Lines of a `parse: none` source have only `text`, so `minLevel` and `instanceId` leave out all of them.
- Lines below `main.logging.level` are never written.

`CALL SYS:$refs` with `{ "type": "system.logSource" }` lists the sources. A caller can name only these, never a path.

| Error | What to do |
|---|---|
| `source-not-found` | use a listed source |
| `cursor-invalid` | the file was rotated or cut, or the cursor is of another source: call again without `since` or `before` |
| `unreachable` | check that the file is there and that kapsle may read it |

## When a value is missing

If a source of a reading cannot be read, `GET` answers `unreachable`, never an old value. The other readings still work.

```text
GET SYS:info          → unreachable       (for example, no dpkg on this host)
GET SYS:$unreachable  → ["info"]
GET SYS:load          → the value
```

One bad mount, network interface or process is only left out of the list.

## For plugin developers

`@kapsle/driver-system` exports the value types `SystemInfo`, `SystemLoad`, `SystemNetwork`, `Process`, `LogQuery` and `LogPage`. To run the driver over your own host access, for example in a test, implement `SystemHost`:

```ts
const plugin = createSystemPlugin({ host: myHost });
```
