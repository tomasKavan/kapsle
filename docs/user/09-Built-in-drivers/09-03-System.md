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

## When a value is missing

If a source of a reading cannot be read, `GET` answers `unreachable`, never an old value. The other readings still work.

```text
GET SYS:info          → unreachable       (for example, no dpkg on this host)
GET SYS:$unreachable  → ["info"]
GET SYS:load          → the value
```

One bad mount or network interface is only left out of the list.

## For plugin developers

`@kapsle/driver-system` exports the value types `SystemInfo`, `SystemLoad` and `SystemNetwork`. To run the driver over your own host access, for example in a test, implement `SystemHost`:

```ts
const plugin = createSystemPlugin({ host: myHost });
```

## Processes and logs

> Not implemented yet.

**Will cover:** running processes, log reads.

**Source:** [17](../../dev/design/kapsle/17-System-driver.md)
