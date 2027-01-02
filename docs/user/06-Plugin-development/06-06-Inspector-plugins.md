# 06.06 — Writing an Inspector plugin

> Not implemented yet: notifications and questions on the screen. The Inspector runs apps and extensions, but does not use an `inspector-driver` or `inspector-config` yet.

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

export interface SolarConfig {
  inverter: string;
}

export default {
  routes: [{ path: '', component: () => import('./Board.vue') }],
  background(host) {
    return host.client.subscribe(`${host.instance.config.inverter}:alarm`, ({ value }) => {
      if (value === true) host.notify({ mode: 'flash', tone: 'error', title: { en: 'Inverter alarm' } });
    });
  },
} satisfies InspectorAppModule<SolarConfig>;
```

`src/inspector/Board.vue`:

```vue
<script setup lang="ts">
import { type AppHost, PageBlock, useInspector, type Value, ValueCell } from '@kapsle/ui-sdk';
import { shallowRef } from 'vue';
import type { SolarConfig } from './entry';

const host = useInspector<AppHost<SolarConfig>>();
const power = shallowRef<Value>();

host.client.subscribe(`${host.instance.config.inverter}:power`, ({ value }) => {
  power.value = value;
});
</script>

<template>
  <PageBlock>
    <p>Power: <ValueCell :value="power" unit="W" /></p>
    <UButton class="mt-4" @click="power = undefined">Clear</UButton>
  </PageBlock>
</template>
```

- `background` is optional. It runs when the Inspector starts, once for each instance, also when the app is not open. It returns its cleanup, which runs when the instance is removed or changed.
- Call `useInspector()` in `setup`. The subscriptions of a view end when the view closes.
- The Inspector shows the title above your view, so the view needs no `<h1>`.
- Wrap each view in `PageBlock`: the Inspector puts no padding around it.
- While the connection to the node is lost, the Inspector disables the buttons and fields of your view, also in the panels of §4.1, which the user can still close. A banner at the top has **Retry**, which connects at once. `host.client.reconnect()` does nothing in a view or in `background`.
- Nuxt UI components need no import. `UChart` and the `UEditor` components are not available.
- Tailwind classes work, with the colors of the Inspector, light and dark.
- Put images next to the code: `new URL('./panel.svg', import.meta.url)`. Load nothing from the internet.

What the host gives you:

| `host.` | What it does |
|---|---|
| `client` | `get`, `set`, `call` and `subscribe` on every driver of the WS API |
| `instance` | `id`, `label` and the checked `config` |
| `nav.to('history?range=7d')` | opens another route of your app; it cannot leave the app |
| `can('inv1:limit', 'write')` | `false` when this user cannot do it, or the address does not exist |
| `data.user`, `data.shared` | small stored values, for this user or for everyone: `get`, `set`, `remove`, `list`. Without a login, `data.user` fails with `no-user` |
| `t(text)` | the text in the language of the browser |
| `menu.setLabel({ en: 'East roof' })` | changes the label of your own menu item |
| `page` | the header and the banner of your view, as below; not in `background` |
| `notify`, `confirm` | for now, a notification goes to the browser console, and `confirm` always answers `false` |

Set the header in `setup`, here in `Board.vue`:

```ts
host.page?.title({ en: 'Today' });
host.page?.crumbs([{ label: { en: 'History' }, to: 'history' }]);
host.page?.actions([
  { id: 'clear', label: { en: 'Clear' }, primary: true, run: () => { power.value = undefined; } },
]);
const banner = host.page?.banner({ tone: 'warning', text: { en: 'The inverter is off' } });
// when it is on again: banner?.cancel();
```

- A desktop shows `Roof > History > Today` and the button "Clear". The Inspector adds the menu label, here "Roof"; `to` is a route of your app.
- A phone shows a back arrow instead of the crumbs, and the actions under "⋯".
- Without a `title`, the menu label is the title.
- At most one action is `primary`: of several, the first.
- A view has one banner: a new one replaces it.
- When the view closes, its header and banner go too.

### 4.1. Use the components of the Inspector

With them your view looks like the rest of the Inspector. Import them from `@kapsle/ui-sdk`:

```vue
<ActionButton label="Save" :busy="saving ? 'Saving…' : undefined" @click="save" />
<ActionButton label="Reset" :disabled="{ kind: 'text', text: 'Nothing has changed' }" />
<ActionButton label="Set limit" :disabled="{ kind: 'privilege', privilege: 'manage' }" />

<KeyValue
  :items="[
    { key: 'address', label: 'Address', value: 'inv1:power', mono: true },
    { key: 'state', label: 'State' },
  ]"
>
  <template #state><StatusBadge word="running" /></template>
</KeyValue>
```

| Component | Shows |
|---|---|
| `ActionButton` | a button. `disabled` takes the reason, never `true`, and the user can read it. `busy` shows a spinner and blocks the click |
| `ValueCell` | a value with its `unit`: "—" when there is none yet, struck through when `stale` |
| `StatusBadge` | a status `word` in its color: `running`, `degraded`, `down`, `unreachable`, `stale`, `missing`, `disabled`, `staged`. Any other word is gray |
| `LiveDot` | a dot for a `state`: `live`, `stale`, `unreachable`, `never-read` |
| `GatingMarker` | what an action needs or does, `:gate="{ kind: 'pin' }"`; also `privilege`, `mutates`, `read-only` |
| `KeyValue` | facts of one object. A slot named as the `key` replaces the value |
| `ItemList` | `items` to open, each with `id`, `title` and optional `meta` and `state`. Emits `open` with the `id` |
| `CodeBlock` | a `text`, such as JSON, with a copy button |
| `ListDetail` | the slot `list`. While the prop `detail`, a title, is set, the slot `detail` opens in a panel from the right. Emits `close` |
| `SlideoverStack` | panels from the right, at most two. On a phone each is a full page |

A panel has an `id`. The slot `<id>` is its content, `<id>-footer` its buttons:

```vue
<script setup lang="ts">
import { ActionButton, openPanel, PageBlock, type SlideoverPanels, SlideoverStack } from '@kapsle/ui-sdk';
import { shallowRef } from 'vue';

const panels = shallowRef<SlideoverPanels>([]);

function openSettings() {
  const opened = openPanel(panels.value, { id: 'settings', title: 'Settings' });
  if (opened.ok) panels.value = opened.panels; // not ok: two are open already
}
</script>

<template>
  <PageBlock>
    <ActionButton label="Settings" look="outline" @click="openSettings" />
    <SlideoverStack v-model:panels="panels">
      <template #settings>The limit of the inverter</template>
      <template #settings-footer><ActionButton label="Close" @click="panels = []" /></template>
    </SlideoverStack>
  </PageBlock>
</template>
```

### 4.2. When something throws

**A wrong argument throws**, and the error names the call and the member:

```ts
host.menu.setLabel({ cs: 'Střecha' });
// Error: menu.setLabel: not a text with `en`

host.page?.actions([{ id: 'clear', label: { cs: 'Smazat' }, run: clear }]);
// Error: page.actions: [0].label: not a text with `en`

host.notify({ mode: 'flash', tone: 'info', title: { en: 'Saving' }, progress: 0.5 });
// Error: notify: progress: not allowed on a flash
```

- This is so for `menu.setLabel`, `notify`, `update` of a notification and every call of `page`. `confirm` rejects.
- What was shown before stays.
- A text is a string, or a record with `en`. `t` also takes a record without `en`, if it has a language of the user.
- `progress` is not allowed on a `flash`, and `actions` only on a `confirm`. An `update` to another `mode` drops what the new one may not have.

**An error in your code:**

| Where | What happens |
|---|---|
| `setup` or a render | the view is replaced by `This page of <package> failed: <error>`. The rest of the Inspector works, and the next navigation opens the view again |
| a callback: of `subscribe` or `onState`, `run`, an event handler, a watcher, `onMounted` | the error is in the browser console, and the view stays |

### 4.3. Ask for values with a form

Describe the values in a schema, and `SchemaForm` draws the inputs, checks them and gives you the result:

```vue
<script setup lang="ts">
import { type AppHost, PageBlock, SchemaForm, useInspector, type Value, type ValueSchema } from '@kapsle/ui-sdk';
import { shallowRef } from 'vue';
import type { SolarConfig } from './entry';

const host = useInspector<AppHost<SolarConfig>>();
const inverter = host.instance.config.inverter;
const calling = shallowRef(false);

const schema: ValueSchema = {
  type: 'struct',
  fields: {
    power: { type: 'primitive', format: 'uint16', label: 'Power', unit: 'W', max: 5000 },
    source: { type: 'primitive', format: 'string', label: 'Source', enumValues: ['grid', 'solar'] },
    note: { type: 'primitive', format: 'string', label: 'Note', optional: true },
  },
};

async function charge(value: Value) { // { power: 3000, source: 'solar' }
  calling.value = true;
  try {
    await host.client.call(`${inverter}:charge`, value);
  } catch (e) {
    console.error(e);
  } finally {
    calling.value = false;
  }
}
</script>

<template>
  <PageBlock>
    <SchemaForm
      :schema="schema"
      limits="advisory"
      submit-label="Charge"
      :busy="calling ? 'Charging…' : undefined"
      @submit="charge"
    />
  </PageBlock>
</template>
```

- The button or Enter submits. `submit` comes only with a value that has no errors. Errors show under their fields after the first try.
- `limits`: with `binding`, `min`, `max`, `maxLength`, `pattern`, `enumValues` and unknown fields are checked. With `advisory` they are not, because the device checks its own limits: use it for a `SET` or a `CALL` to a driver, and `binding` for a config.
- `value` fills the form at the start. A `sensitive` value is never shown.
- A field with a `ref` is a select. `:driver-id="inverter as DriverId"` names the driver that lists its choices; the type is in `@kapsle/module-sdk`.
- `issues` takes the errors that a server answered with, and shows each at its field.
- `disabled` takes a reason, as in `ActionButton`. The slot `actions` is for more buttons, such as Cancel.
- `isLongForm(schema)` is `true` when the form can have more than 5 fields. Then open it in a panel (§4.1), not in a modal.

For one value that acts at once, use `ValueControl`. A `bool` is a switch:

```vue
<ValueControl
  :schema="{ type: 'primitive', format: 'bool' }"
  :value="enabled"
  limits="advisory"
  label="Enabled"
  @change="(value) => host.client.set(`${inverter}:enabled`, value)"
/>
```

- A switch or a select emits `change` when the user picks. Typed text or a number is sent with Enter or the button **Set**.
- A switch or a select shows the old value until you pass the new one in `value`, for example from a subscription.
- It takes a single value. For a struct, a union, an array or a record use `SchemaForm`.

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

## 6. Open it

**1.** Turn on the Inspector in your [WS API](../04-Configuration/04-01-WS-API.md):

```yaml
apis:
  ws:
    type: ws
    drivers: ['*', main]
    extensions:
      - { use: public }       # no login
      - { use: inspector }
```

**2.** Run `npm pack` and [install the `.tgz`](../05-Plugins.md#2-install-or-update).

**3.** A `single` or `multi` app needs an instance. Save as `add-app.mjs` and run `node add-app.mjs`. Here `inv1` is the id of your inverter driver:

```js
import { createClient } from '@kapsle/client';

const APPS = '$ext.inspector.shared.apps';
const client = createClient({ url: 'ws://localhost:8401/ws' });
client.onState(async (state) => {
  if (state !== 'open') return;
  try {
    const apps = await client.get(APPS);    // keep the others: `set` replaces them all
    const roof = { app: 'acme.solar-board', label: 'Roof', config: { inverter: 'inv1' } };
    await client.set(APPS, { ...apps, roof });
  } catch (e) {
    console.error(e.error ?? e);
  }
  client.close();
});
```

**4.** Open `http://localhost:8401/ui/apps/acme.solar-board/roof`. The instance is in the path only for a `multi` app; the others open at `/ui/apps/<appId>`.

If the app fails to load, its page shows the error and the package. The browser console has the details, also of a failed extension or `background`.

**Source:** [34-02-03](../../dev/design/kapsle/34-Inspector-UI/34-02-Common-concepts/34-02-03-Plugins.md), [04](../../dev/design/kapsle/04-Plugins.md)
