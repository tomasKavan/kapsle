# 06.06 — Writing an Inspector plugin

> Not implemented yet, except the descriptor, the types and the build below. A WS API with the `inspector` extension lists plugins and serves their files, but the Inspector does not load them yet.

An Inspector plugin has two parts: a **descriptor**, which kapsle loads on the node, and a **browser module**, which the Inspector loads in the browser. Start with [Writing a plugin](06-01-Writing-a-plugin.md); this page shows only what is different.

## 1. Write the descriptor

This one is an app, "Solar board". In `package.json`:

```json
"contributes": [
  { "kind": "inspector-app", "id": "acme.solar-board", "path": "./dist/plugin.js", "export": "solarBoard" }
]
```

`src/plugin.ts`:

```ts
import type { InspectorAppPlugin } from '@kapsle/ui-sdk/descriptor';

export const solarBoard: InspectorAppPlugin = ({ Values }) => ({
  meta: { label: { en: 'Solar board' } },
  module: './dist/inspector/entry.js',
  styles: ['./dist/inspector/entry.css'],
  app: {
    instances: 'multi',
    config: Values.struct({ inverter: Values.string({ label: 'Inverter driver' }) }),
    menu: { icon: 'sun' },
  },
});
```

- `module` and `styles` are built files, relative to the root of your package, without `..`.
- They must be in a subdirectory: `./entry.js` is refused. kapsle serves every file in their directories, **without a login**, so keep only browser files there.
- `instances` is `fixed`, `single` or `multi`. `fixed` must not have a `config`; the other two need one.
- The descriptor runs in Node: do not use `window`, `document` or Vue in it.

A descriptor that breaks a rule is refused, and the error names the field.

## 2. Choose the kind

| Kind | It is | `for` | Type of the factory | Type of the browser module |
|---|---|---|---|---|
| `inspector-app` | an app in the menu | not allowed | `InspectorAppPlugin` | `InspectorAppModule` |
| `inspector-driver` | the view of a driver type | the driver type, the `type` in `config.yaml` | `InspectorDriverPlugin` | `InspectorDriverModule` |
| `inspector-config` | a config editor | the id of what it edits | `InspectorConfigPlugin` | `InspectorConfigModule` |
| `inspector-extension` | the browser part of a `ws-extension` | the id of the extension | `InspectorExtensionPlugin` | `InspectorExtensionModule` |

Only an app has the `app` part. The factory types are in `@kapsle/ui-sdk/descriptor`, the module types in `@kapsle/ui-sdk`. The kit has only `Values` and `plugins`.

An `inspector-config` also needs `forKind`, because a driver and an extension can have the same id. It is `driver`, `api`, `inspector-app` or `ws-extension`:

```ts
for: 'auth', forKind: 'driver',
```

**One target, one plugin.** If two plugins of the same kind have the same `for` (and `forKind`), the one that comes with kapsle is used. If neither does, none is used. The log names them all.

## 3. Install the packages

Until the release, run this in a clone of the kapsle repository:

```sh
npm ci
npm run build
mkdir -p dist
npm pack --workspace @kapsle/client --pack-destination dist
npm pack --workspace @kapsle/module-sdk --pack-destination dist
npm pack --workspace @kapsle/ui-sdk --pack-destination dist
```

Then in your package:

```sh
npm install --save-dev <clone>/dist/kapsle-client-0.0.0.tgz <clone>/dist/kapsle-module-sdk-0.0.0.tgz <clone>/dist/kapsle-ui-sdk-0.0.0.tgz typescript @types/node@24
```

npm also installs Vite, Vue, Vue Router and Nuxt UI.

## 4. Write the browser module

`src/inspector/entry.ts`:

```ts
import type { InspectorAppModule } from '@kapsle/ui-sdk';

export default {
  routes: [{ path: '', component: () => import('./Board.vue') }],
} satisfies InspectorAppModule;
```

`src/inspector/Board.vue`:

```vue
<script setup lang="ts">
import { ref } from 'vue';

const count = ref(0);
</script>

<template>
  <UButton class="m-4" @click="count++">Clicked {{ count }} times</UButton>
</template>
```

- Nuxt UI components need no import. `UChart` and the `UEditor` components are not available.
- Tailwind classes work, with the colors of the Inspector, light and dark.
- Put images next to the code: `new URL('./panel.svg', import.meta.url)`. Load nothing from the internet.

## 5. Build

`vite.config.ts`:

```ts
import { inspectorPreset } from '@kapsle/ui-sdk/vite';

export default { plugins: [inspectorPreset()] };
```

In `tsconfig.json`, leave the browser code to Vite:

```json
"exclude": ["src/inspector"]
```

In `package.json`:

```json
"build": "tsc && vite build"
```

`npm run build` then writes:

```text
dist/plugin.js                    the descriptor
dist/inspector/entry.js           the browser module
dist/inspector/entry.css          its styles
dist/inspector/Board-<hash>.js    loaded when the page opens
```

- Vite does not check types.
- `vue`, `vue-router`, `@nuxt/ui`, `@kapsle/ui-sdk` and `@kapsle/client` are not in the output: the Inspector provides them.

**Source:** [34-02-03](../../dev/design/kapsle/34-Inspector-UI/34-02-Common-concepts/34-02-03-Plugins.md), [04](../../dev/design/kapsle/04-Plugins.md)
