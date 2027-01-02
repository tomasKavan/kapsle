# 02 — Getting started

> Not implemented yet, except the setup page in section 1.

**Will cover:** setup common to every platform: first start, first login, first device. Platform pages below.

**Source:** [basics/01 §3](../dev/design/basics/01-Package.md), [03 Main and bootstrap](../dev/design/kapsle/03-Main-driver-and-bootstrap.md)

## 1. Create the first WS API

A setup page in the browser creates your first [WS API](04-Configuration/04-01-WS-API.md).

After an install of the [Debian package](02-Getting-started/02-01-Linux.md) the page is on.

In [user mode](12-Tools-and-reference.md#11-where-the-files-are) with no `config.yaml`, [`kapsle run`](12-Tools-and-reference.md#1-run-the-daemon) turns the page on itself. With a `config.yaml`, turn it on there:

```yaml
main:
  dynamicConfig: true
  bootstrap:
    enabled: auto
```

The page needs `dynamicConfig: true`. Without it the daemon does not start (`bootstrap-needs-dynamic`).

Open `http://<device>:8088/`, check the form and press **Create**. The new API reaches every driver and `main`.

**The setup page and the new API have no login.** Anyone on your network, and any website they open, can control the device. Use them only on a network you trust. The new API is open because the page gives it the extension [`public`](04-Configuration/04-01-WS-API.md#who-may-connect).

| Field | If you leave it as it is |
|---|---|
| Listen host | all network interfaces |
| Listen port | `8401` |
| Certificate file, Key file | no TLS. Fill in both or none |
| Public URL | made from the host and port |

The page waits until the new API answers, then opens the Inspector there. The Inspector does not show your drivers yet.

With a certificate the browser does not trust, for example a self-signed one, the page waits 30 seconds. Then the browser shows its warning: accept the certificate to go on.

| `main.bootstrap` key | What it does |
|---|---|
| `enabled: auto` | the page is there only while no `ws` API with `main` in its `drivers` is configured or still running |
| `enabled: always` | port 8088 stays open. It sends you to that API while it is configured, else it shows the page |
| `enabled: off` | no setup page; the default |
| `listen.host`, `listen.port` | where the page listens; `0.0.0.0`, `8088` |

| The page says | What to do |
|---|---|
| The configuration is being changed | press **Create** again |
| A WS API already exists | reload the page. If the form comes back, you removed a `ws` API from a file by hand and it still runs: reload the daemon |
