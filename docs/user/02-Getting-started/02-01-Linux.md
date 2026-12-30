# 02.01 — Linux

> Not implemented yet, except the Debian package in sections 1 to 4.

**Will cover:** install from npm, install from the kapsle apt repository.

**Source:** [basics/01 §3](../../dev/design/basics/01-Package.md)

## 1. Install the Debian package

For Debian 12 and 13. The package cannot be installed together with `evok`.

**Build it** in a checkout of this repository, on a Debian or Ubuntu computer with Node 24:

```sh
npm ci
npm run pack:debian        # writes dist/kapsle_<version>_all.deb and dist/kapsle-unipi_<version>_all.deb
```

The same files fit every CPU. Copy `kapsle_…` to the device. `kapsle-unipi_…` is only for [Unipi controllers](02-03-Unipi.md).

**Add the NodeSource repository** on the device, once. kapsle needs Node 24, and Debian has an older one:

```sh
sudo apt-get update && sudo apt-get install ca-certificates curl
sudo curl -fsSLo /etc/apt/keyrings/nodesource.asc https://deb.nodesource.com/gpgkey/nodesource.gpg.key
echo "deb [signed-by=/etc/apt/keyrings/nodesource.asc] https://deb.nodesource.com/node_24.x nodistro main" \
  | sudo tee /etc/apt/sources.list.d/nodesource.list
sudo apt-get update
```

**Install:**

```sh
sudo apt-get install ./kapsle_*_all.deb
```

The service starts at once and at every boot. **Its setup page has no login:** install only on a network you trust, then [create the first WS API](../02-Getting-started.md#1-create-the-first-ws-api) at `http://<device>:8088/`.

If apt says `kapsle : Depends: nodejs (>= 24)`, the NodeSource repository is missing.

To update, install the newer file the same way. Your configuration stays.

## 2. Control the service

```sh
systemctl status kapsle
sudo systemctl reload kapsle        # after you change the configuration
sudo systemctl restart kapsle       # or stop, start
sudo journalctl -u kapsle -o cat    # the log
```

After five failed starts in five minutes the service stays down. Read the log, fix the cause, then:

```sh
sudo systemctl reset-failed kapsle && sudo systemctl start kapsle
```

The daemon runs as the user `kapsle`, not as root. Its files are listed in [12 §1.1](../12-Tools-and-reference.md#11-where-the-files-are), service mode.

## 3. Log to a file

In `/etc/kapsle/config.yaml`, then reload:

```yaml
main:
  dynamicConfig: true
  bootstrap: { enabled: auto }
  logging: { file: /var/log/kapsle/kapsle.log }
```

If `logrotate` is installed, it starts a new file every week, or earlier when the file passes 20 MB, and keeps four old ones. Other directories are not writable for the service, except `/var/lib/kapsle/`.

## 4. Remove it

```sh
sudo apt-get remove kapsle     # keeps the configuration
sudo apt-get purge kapsle      # also deletes /etc/kapsle/config.yaml
```

Both keep `/var/lib/kapsle/`, the logs and the user `kapsle`. The state directory holds your dynamic configuration and passwords; delete it by hand if you don't need it.
