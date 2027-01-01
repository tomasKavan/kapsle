# 06.01 — Writing a plugin

> Not implemented yet, except the package, its types and the install below. `kapsle` is not released on npm yet.

A plugin is an npm package with a manifest and a **factory**: a function that gets a **kit** from kapsle and returns the plugin. This one is a driver that writes one line to the log.

## 1. Create the package

`package.json`; the `kapsle` part is the manifest:

```json
{
  "name": "@acme/kapsle-hello",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "build": "tsc",
    "test": "npm run build && node --test"
  },
  "kapsle": {
    "manifest": 2,
    "namespaces": ["acme"],
    "contributes": [{ "kind": "driver", "id": "acme.hello", "path": "./dist/index.js" }]
  }
}
```

- `id` starts with one of your `namespaces`. It is the `type` in `config.yaml`.
- `path` is the built JavaScript, not the source.

`tsconfig.json`; the types of `kapsle` need the types of Node:

```json
{
  "compilerOptions": {
    "target": "ES2023",
    "module": "NodeNext",
    "strict": true,
    "types": ["node"],
    "rootDir": "src",
    "outDir": "dist"
  },
  "include": ["src"]
}
```

## 2. Install the types

Until the release, build `kapsle` in a clone of its repository. You need Node 24 or newer.

```sh
npm ci
npm run pack:kapsle
npm pack --workspace @kapsle/client --pack-destination dist
```

Then in your package:

```sh
npm install --save-dev <clone>/dist/kapsle-0.0.0.tgz <clone>/dist/kapsle-client-0.0.0.tgz typescript @types/node@24
```

## 3. Write the factory

`src/index.ts`:

```ts
import type { DriverPlugin } from 'kapsle';

interface Config {
  name: string;
}

const hello: DriverPlugin<Config> = ({ Values }) => ({
  meta: { label: { en: 'Hello' } },
  config: Values.struct({ name: Values.string({ label: 'Name', default: 'world' }) }),
  isConfigEqual: (a, b) => a.name === b.name,
  createInstance: (ctx) => {
    let name = '';
    return {
      configure: async (config) => {
        name = config.name;
      },
      start: async () => ctx.log.info(`Hello, ${name}`),
      drain: async () => {},
      stop: async () => {},
    };
  },
});
export default hello;
```

Build it with `npm run build`, then [test it](06-02-Testing.md).

**Always `import type` from `kapsle`, never a plain `import`.** On a node your plugin cannot load `kapsle`. Everything it needs at runtime is in the kit:

| Kind | Type of the factory | In the kit, besides `Values` and `plugins` |
|---|---|---|
| `driver` | `DriverPlugin<Config>` | `driverKit`, `modbus`, `line` |
| `api` | `ApiPlugin<Config>` | `ws` |
| `device` | `DevicePlugin<any>`, with `satisfies` | `device`, `reading`, `channel`, `method`, `optional`, `polled` |
| `ws-extension` | `WsExtensionPlugin<Config>` | `ws` |
| `hw-definition` | `HwDefinitionPlugin` | nothing |

The `inspector-*` kinds have their types in another package: see [Writing an Inspector plugin](06-06-Inspector-plugins.md).

## 4. Install it on a node

Run `npm pack` in your package, then [install the `.tgz`](../05-Plugins.md#2-install-or-update).

**Source:** [04](../../dev/design/kapsle/04-Plugins.md), [09](../../dev/design/kapsle/09-Driver-kit.md)
