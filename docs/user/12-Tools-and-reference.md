# 12 — Tools and reference

> Not implemented yet, except `kapsle run` in section 1.

**Will cover:** the `kapsle` command and its subcommands, config keys, ports, issue codes. Config keys and issue codes are generated from the schemas.

**Source:** [basics/01 §3](../dev/design/basics/01-Package.md), [06](../dev/design/kapsle/06-Values-and-schemas.md)

## 1. Run the daemon

```sh
kapsle run
```

It needs Node 24 or newer and runs in the foreground. On a first start you need no config file: open the [setup page](02-Getting-started.md#1-create-the-first-ws-api).

| To | Send |
|---|---|
| reload the configuration | `SIGHUP`: `kill -HUP <pid>` |
| stop | `SIGTERM` or `SIGINT` (Ctrl-C); the exit code is `0` |

### 1.1. Where the files are

`kapsle` runs in **service mode** (the Debian package) when `/etc/kapsle/config.yaml` exists, or when you may not look into `/etc/kapsle/`. Else it runs in **user mode**.

| Directory | Holds | Service mode | User mode, Linux | User mode, macOS |
|---|---|---|---|---|
| config | `config.yaml`, `hw_definitions/custom/` | `/etc/kapsle/` | `~/.config/kapsle/` | `~/Library/Application Support/kapsle/config/` |
| state | dynamic config, stored data, secrets, plugins | `/var/lib/kapsle/` | `~/.local/share/kapsle/` | `~/Library/Application Support/kapsle/state/` |
| runtime | internal sockets | `/run/kapsle/` | `/tmp/kapsle-<uid>/` | `/tmp/kapsle-<uid>/` |

Variables move a directory. They do not change the mode.

```sh
KAPSLE_HOME=~/kapsle-test kapsle run    # ~/kapsle-test/config and ~/kapsle-test/state
```

| Variable | Replaces |
|---|---|
| `KAPSLE_HOME=<dir>` | config with `<dir>/config`, state with `<dir>/state` |
| `KAPSLE_CONFIG_DIR`, `KAPSLE_STATE_DIR` | one directory; wins over `KAPSLE_HOME` |
| `KAPSLE_RUNTIME_DIR` | the runtime directory. Keep the path short: a socket path is limited to about 100 bytes |

In user mode the daemon does not start when the runtime directory belongs to another user or is open to others. Two daemons of one user each need their own `KAPSLE_RUNTIME_DIR`.

### 1.2. Which user it runs as

- **User mode:** the user who starts it.
- **Service mode:** the owner of the state directory. Started as `root`, it switches to that user. Started by any other user, or with no state directory, it exits with code `1`.
