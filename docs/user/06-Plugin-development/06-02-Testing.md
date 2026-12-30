# 06.02 — Testing a plugin

> Not implemented yet, except unit tests in section 1.

**Will cover:** fakes, running against a node.

**Source:** [04 §5.1a](../../dev/design/kapsle/04-Plugins.md), [basics/03](../../dev/design/basics/03-Testing.md)

## 1. Unit tests

`createKit` builds the kit that kapsle gives your factory. This tests the driver of [Writing a plugin](06-01-Writing-a-plugin.md), in `test/index.test.js`:

```js
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createKit, hostKits, isModuleDescriptor } from 'kapsle';

import hello from '../dist/index.js';

test('kapsle accepts the driver', async () => {
  const driver = await hello(createKit('driver', { hostKits }));

  assert.ok(isModuleDescriptor(driver));
  assert.equal(driver.isConfigEqual({ name: 'a' }, { name: 'b' }), false);
});
```

```sh
npm test
```

A test may `import` from `kapsle`; the plugin itself may only `import type`.

`isModuleDescriptor` is the check kapsle does when it loads a driver or an API.

| Kind | Its kit |
|---|---|
| `driver`, `api` | `createKit('driver', { hostKits })`, `createKit('api', { hostKits })` |
| `device` | `createKit('device')` |
| `ws-extension` | `createKit('ws-extension', { definition: wsExtensionKind })` |
| `modbus-binder` | `createKit('modbus-binder', { definition: binderKind })` |
| `modbus-handshake` | `createKit('modbus-handshake', { definition: handshakeKind })` |
| `hw-definition` | `createKit('hw-definition', { definition: hwDefinitionKind })` |

The definitions come from `kapsle` too. In TypeScript name the kit of a driver or an API: `createKit<DriverPluginKit>('driver', { hostKits })`, `createKit<ApiPluginKit>('api', { hostKits })`.

`kit.plugins` finds no other plugin, unless you pass your own registry as `plugins`.
