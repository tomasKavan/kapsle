# 05 — Plugins

> Not implemented yet, except install and update from a script in sections 1 to 4.

**A plugin runs inside the daemon, with all its rights.** It can read your passwords and use every driver. Install only packages whose author you trust.

## 1. Prepare the script

You need a [WS API](04-Configuration/04-01-WS-API.md) that reaches `main`. The [setup page](02-Getting-started.md#1-create-the-first-ws-api) creates one. In a file, name `main`; `'*'` does not include it:

```yaml
apis:
  ws:
    type: ws
    drivers: ['*', main]
```

Whoever reaches this API can install code. It has no login, so allow only trusted hosts.

Save as `plugins.mjs`. It uses `@kapsle/client` (Node.js 24), which you [build yourself](06-Plugin-development/06-01-Writing-a-plugin.md#2-install-the-types) until the release:

```js
import { readFile } from 'node:fs/promises';
import { createClient } from '@kapsle/client';

const [method, name, version, integrity] = process.argv.slice(2);
const client = createClient({ url: 'ws://localhost:8401/ws' });

async function source() {
  if (!name.endsWith('.tgz')) return { npm: { name, version, integrity } };
  const body = await readFile(name);
  const { ref } = await client.call('$upload', { maxBytes: body.length });
  const headers = { 'X-Kapsle-Upload': ref };
  await fetch('http://localhost:8401/upload', { method: 'POST', headers, body });
  return { tarball: { $upload: ref } };
}

client.onState(async (state) => {
  if (state !== 'open') return;
  try {
    const answer =
      method === 'list'
        ? await client.get('main:packages')
        : await client.call(`main:${method}`, name && { source: await source() }, { timeoutMs: 600_000 });
    console.dir(answer, { depth: null });
  } catch (e) {
    console.dir(e.error ?? e, { depth: null });
  }
  client.close();
});
```

Keep the long `timeoutMs`: an install can take minutes, and a request has only 5 seconds by default.

## 2. Install or update

An update is an install of another version.

**1. Look first.** This changes nothing:

```sh
node plugins.mjs inspectPackage @acme/kapsle-hello 1.1.0
```

```js
{
  name: '@acme/kapsle-hello',
  version: '1.1.0',
  integrity: 'sha512-jXTafQXE…',
  publisher: 'acme-dev',        // the npm account; missing for a .tgz
  requires: {},                 // what it needs, and if that is met
  status: 'active',             // anything else: it cannot be installed, `detail` says why
  plugins: [ { kind: 'driver', id: 'acme.hello', status: 'unresolved' } ],
  changes: [ { name: '@acme/kapsle-hello', from: '1.0.0', to: '1.1.0' } ],
  usedBy: [ 'drivers.HELLO' ]
}
```

- `plugins`: the `id` of a driver or an API is the `type` in your config. `unresolved` is normal: it is not loaded yet.
- `changes`: every package that the restart adds, changes or removes, also dependencies.
- `usedBy`: config entries that use the package, or that lose their plugin. After the restart, a dynamic entry without its plugin does not run.

**2. Install** the same version. With the `integrity` from step 1 you get exactly what you looked at:

```sh
node plugins.mjs installPackage @acme/kapsle-hello 1.1.0 'sha512-jXTafQXE…'
```

The version can also be a range (`'^1.1.0'`). Without a version you get the latest.

**3. Restart the daemon.** Until then the old version runs:

```sh
node plugins.mjs restartDaemon
```

This stops every driver and API for a moment. The Debian service starts again by itself. If you started `kapsle run` yourself, start it again.

**From a file:** give the path of a `.tgz` instead of the name, with no version:

```sh
node plugins.mjs inspectPackage ./acme-kapsle-hello-1.1.0.tgz
node plugins.mjs installPackage ./acme-kapsle-hello-1.1.0.tgz
```

## 3. See what is installed

```sh
node plugins.mjs list
```

A package with `pending: 'install'` or `'update'` waits for the restart; `next` is its new version.

## 4. Settings, and when it does not work

```yaml
main:
  plugins:
    registry: https://npm.example.com    # default: https://registry.npmjs.org
    locked: true                         # no installs through the API; default: false
```

After an error nothing new is installed; what waited for the restart still waits.

| `domainErrorKind` | What to do |
|---|---|
| `not-active` | read `detail`: the package is not a valid plugin, conflicts with another one, or needs something you do not have |
| `in-use` | an entry in `config.yaml` would lose its plugin: change that entry first |
| `integrity-mismatch` | the registry has other bytes than you looked at: inspect again |
| `npm-failed` | read `detail`, the message of npm: no network, no such version, or not made for this machine |
| `bad-source` | correct the name or the version |
| `busy` | another install or inspect runs: try again later |
| `plugins-locked` | `main.plugins.locked` is set |

After `timeout` or `deadline-exceeded` the install goes on. Run `list` to see if it is there.

**Will cover:** remove, disable, roll back; install with `kapsle plugins sync`.

**Source:** [04 §9](../dev/design/kapsle/04-Plugins.md), [03 §2.5](../dev/design/kapsle/03-Main-driver-and-bootstrap.md)
