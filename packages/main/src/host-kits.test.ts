import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { driverKit } from '@kapsle/driver-kit';
import { loadDefinition } from '@kapsle/hw-definitions';
import { createLineTransport } from '@kapsle/line-kit';
import { createHwModbusKit, createModbusTransport, type ModbusLib } from '@kapsle/modbus-kit';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import { ws, wsExtensionKind } from '@kapsle/ws-kit';
import { describe, expect, it } from 'vitest';

import { checkConfig } from './check-config.js';
import * as kapsle from './index.js';
import {
  createKit,
  hostKits,
  isModuleDescriptor,
  type ApiPlugin,
  type ApiPluginKit,
  type DriverPlugin,
  type DriverPluginKit,
  type ModuleInstance,
} from './index.js';
import { createConfigDir } from './testing/config-fixtures.js';
import { installModules } from './testing/module-fixtures.js';
import { block, createPluginRootFixture } from './testing/plugin-root-fixtures.js';

describe('hostKits', () => {
  it('[04 §5.1a] `driver` holds driverKit, modbus and line; `api` holds ws', () => {
    expect(Object.keys(hostKits.driver).sort()).toEqual(['driverKit', 'line', 'modbus']);
    expect(Object.keys(hostKits.api)).toEqual(['ws']);
  });

  it('[04 §5.1a] `driver.driverKit` is the driverKit object of driver-kit', () => {
    const namespaces = new Map<string, unknown>(Object.entries(hostKits.driver));

    expect(namespaces.get('driverKit')).toBe(driverKit);
  });

  it('[04 §5.1a] `api.ws` is the library of ws-kit, with refusal', () => {
    const namespaces = new Map<string, unknown>(Object.entries(hostKits.api));

    expect(namespaces.get('ws')).toBe(ws);
    expect(ws.refusal(4401, 'no auth')).toMatchObject({ code: 4401, reason: 'no auth' });
  });

  it('[04 §5.1a] `driver.line` gives createLineTransport', () => {
    const namespaces = new Map<string, unknown>(Object.entries(hostKits.driver));

    expect(namespaces.get('line')).toHaveProperty('createLineTransport', createLineTransport);
  });

  it('[04 §5.1a] `driver.modbus` gives createModbusTransport and createHwModbusKit', () => {
    const namespace = new Map<string, unknown>(Object.entries(hostKits.driver)).get('modbus');

    expect(namespace).toHaveProperty('createModbusTransport', createModbusTransport);
    expect(namespace).toHaveProperty('createHwModbusKit', createHwModbusKit);
  });

  it('[12 §14] `driver.modbus` has every member of ModbusLib', () => {
    const namespace = new Map<string, unknown>(Object.entries(hostKits.driver)).get('modbus');
    // the type makes this list follow ModbusLib
    const members: Record<keyof ModbusLib, true> = {
      createModbusTransport: true,
      createHwModbusKit: true,
      loadDefinition: true,
    };

    expect(Object.keys(namespace ?? {}).sort()).toEqual(Object.keys(members).sort());
    expect(namespace).toHaveProperty('createModbusTransport', createModbusTransport);
    expect(namespace).toHaveProperty('createHwModbusKit', createHwModbusKit);
  });

  it('[12 §14] `driver.modbus.loadDefinition` is the function of hw-definitions', () => {
    const namespace = new Map<string, unknown>(Object.entries(hostKits.driver)).get('modbus');

    expect(namespace).toHaveProperty('loadDefinition', loadDefinition);
  });

  it('[04 §5.1a] a module that `main` resolves gets those namespaces in its factory', async () => {
    const roots = await createPluginRootFixture();
    const config = await createConfigDir();
    try {
      const { builtInRoot } = roots.input();
      await installModules(builtInRoot, ['module-host', 'module-kv-store']);
      const dist = join(builtInRoot, 'module-kit', 'dist');
      await mkdir(dist, { recursive: true });
      await writeFile(
        join(dist, '..', 'package.json'),
        JSON.stringify({
          name: 'module-kit',
          version: '1.0.0',
          type: 'module',
          kapsle: block({
            contributes: ['driver', 'api'].map((kind) => ({
              kind,
              id: 'module-kit',
              path: './dist/index.js',
            })),
          }),
        }),
      );
      // its rule tells which of the namespaces the factory got
      await writeFile(
        join(dist, 'index.js'),
        `export default (kit) => {
          const got = ['driverKit', 'modbus', 'line', 'ws'].filter((n) => typeof kit[n] === 'object');
          return {
            meta: { label: { en: 'Kit' } },
            config: kit.Values.struct({}),
            rules: () => [{ path: [], code: 'rule', rule: got.join('+'), message: { en: 'kit' } }],
            isConfigEqual: () => true,
            createInstance: () => ({}),
          };
        };`,
      );
      await config.writeStatic(
        'drivers:\n  A: { type: module-kit }\napis:\n  B: { type: module-kit }\n',
      );

      const issues = await checkConfig({
        ...roots.input(),
        files: config.files,
        log: new FakeLogger(),
      });

      expect(issues.map((issue) => [issue.path[0], issue.rule]).sort()).toEqual([
        ['apis', 'ws'],
        ['drivers', 'driverKit+modbus+line'],
      ]);
    } finally {
      await roots.remove();
      await config.remove();
    }
  });
});

interface Config {
  scanMs: number;
}

const instance: ModuleInstance<Config> = {
  configure: () => Promise.resolve(),
  start: () => Promise.resolve(),
  drain: () => Promise.resolve(),
  stop: () => Promise.resolve(),
};

describe('what `kapsle` exports for the tests of a plugin', () => {
  it('[04 §5.1a] `createKit` of `driver` with `hostKits` gives driverKit, modbus and line', () => {
    const kit = createKit<DriverPluginKit>('driver', { hostKits });

    expect(Object.keys(kit).sort()).toEqual(['Values', 'driverKit', 'line', 'modbus', 'plugins']);
    expect(kit.driverKit).toBe(driverKit);
    expect(kit.modbus.createModbusTransport).toBe(createModbusTransport);
    expect(kit.line.createLineTransport).toBe(createLineTransport);
  });

  it('[04 §5.1a] `createKit` of `api` with `hostKits` gives ws', () => {
    const kit = createKit<ApiPluginKit>('api', { hostKits });

    expect(Object.keys(kit).sort()).toEqual(['Values', 'plugins', 'ws']);
    expect(kit.ws).toBe(ws);
  });

  it('[04 §5.1a] `createKit` with the exported `wsExtensionKind` gives the kit of a `ws-extension`', () => {
    // this kind needs `definition`, and an author can take it only from `kapsle`
    expect(kapsle).toHaveProperty('wsExtensionKind', wsExtensionKind);

    const kit = createKit('ws-extension', { definition: wsExtensionKind });

    expect(Object.keys(kit).sort()).toEqual(['Values', 'plugins', 'ws']);
    expect(kit.ws).toBe(ws);
  });

  it('[02 §6] `isModuleDescriptor` accepts what a driver and an api factory return', async () => {
    const driver: DriverPlugin<Config> = ({ Values }) => ({
      meta: { label: { en: 'Driver' } },
      config: Values.struct({ scanMs: Values.uint32() }),
      isConfigEqual: (a, b) => a.scanMs === b.scanMs,
      createInstance: () => instance,
    });
    const api: ApiPlugin<Config> = ({ Values }) => ({
      meta: { label: { en: 'Api' } },
      config: Values.struct({ scanMs: Values.uint32() }),
      isConfigEqual: (a, b) => a.scanMs === b.scanMs,
      createInstance: () => instance,
    });

    const ofDriver = await driver(createKit<DriverPluginKit>('driver', { hostKits }));
    const ofApi = await api(createKit<ApiPluginKit>('api', { hostKits }));

    expect(isModuleDescriptor(ofDriver)).toBe(true);
    expect(isModuleDescriptor(ofApi)).toBe(true);
    expect(isModuleDescriptor({ ...ofDriver, isConfigEqual: undefined })).toBe(false);
    // the factory itself is no descriptor
    expect(isModuleDescriptor(driver)).toBe(false);
  });
});
