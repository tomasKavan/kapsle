# 02.03 — Install on a Unipi controller

> Not implemented yet, except the Debian packages in sections 1 to 5.

**Will cover:** install from the kapsle apt repository.

**Source:** [basics/01 §3](../../dev/design/basics/01-Package.md), [14 Onboard driver](../../dev/design/kapsle/14-Onboard-driver.md)

## 1. Install

For a Unipi controller with Unipi OS (Debian 12 or 13):

| Family | Supported models |
|---|---|
| Patron | all except M537 |
| Neuron | S103 (also S103_E, S103_G, S103_I), M203, M523, L203, L523, L533 |
| Gate | all |

You need two packages: `kapsle`, and `kapsle-unipi` for the controller's own hardware.

1. [Build the packages and add the NodeSource repository](02-01-Linux.md#1-install-the-debian-package). Copy both `.deb` files to the controller.
2. If `evok` is installed, remove it. It cannot run beside kapsle, and its configuration is not taken over:

   ```sh
   sudo apt-get remove evok
   ```

3. Install both packages with one command:

   ```sh
   sudo apt-get install ./kapsle_*_all.deb ./kapsle-unipi_*_all.deb
   ```

The service starts at once. **Its setup page has no login:** install only on a network you trust, then [create the first WS API](../02-Getting-started.md#1-create-the-first-ws-api).

## 2. Check the hardware configuration

`kapsle-unipi` contains `autogen`. It finds out which controller this is and writes:

| File in `/etc/kapsle/` | Used by |
|---|---|
| `autogen-onboard.yaml` | the inputs and outputs of the controller |
| `autogen-onewire.yaml` | 1-Wire; only if `owserver` is installed |

```sh
sudo cat /etc/kapsle/autogen-onboard.yaml
```

Unipi OS runs `autogen` after the installation and after every hardware change. Do not edit the files. Run it yourself when a file is missing, or when you installed `owserver` later:

```sh
sudo node /usr/lib/kapsle/plugins/node_modules/@kapsle/unipi/dist/autogen.js
```

It prints nothing when all went well, and restarts kapsle if it runs. If your system has neither `/opt/unipi/os-configurator/run.d` nor `/usr/lib/unipi/run.d`, run it after the installation and after every hardware change.

`autogen: refused, nothing written: …` says why it cannot describe the controller. Older files stay as they were. The usual reason is a model that is not [supported](#1-install), for example a Neuron M103 or a Unipi 1.1.

## 3. Use the hardware

Add the drivers to `/etc/kapsle/config.yaml`:

```yaml
main:
  dynamicConfig: true
  bootstrap: { enabled: auto }
drivers:
  PLC: { type: onboard, source: autogen }    # not useful on a Gate: it has no I/O of its own
  OW1: { type: onewire, source: autogen }    # only with autogen-onewire.yaml
```

```sh
sudo systemctl reload kapsle
```

Go on with [the I/O of the controller](../09-Built-in-drivers/09-04-Onboard.md) and [1-Wire sensors](../09-Built-in-drivers/09-02-Onewire.md).

## 4. Add another 1-Wire adapter

While `kapsle-unipi` is installed, `owserver` reads `/etc/kapsle/owserver.conf`, **not `/etc/owfs.conf`**, and listens only on the controller itself. The 1-Wire chip of the controller is already there. For a USB adapter add the last line:

```text
server: port = localhost:4304
server: w1
server: usb = all
```

```sh
sudo systemctl restart owserver.service
```

An update keeps your changes.

## 5. Remove it

Delete the drivers of section 3 from `config.yaml` and reload, then:

```sh
sudo apt-get remove kapsle-unipi    # kapsle stays
```

`owserver` goes back to `/etc/owfs.conf`. The `autogen-*.yaml` files stay; delete them by hand. To remove kapsle too, see [Linux](02-01-Linux.md#4-remove-it).
