import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import {
  apiKind,
  channel,
  device,
  deviceKindDefinition,
  driverKind,
  method,
  optional,
  polled,
  reading,
  Values,
  type PluginRegistry,
} from './index.js';
import { kapsleBlock } from './kapsle-block.js';
import { memberOf } from './member-of.js';

const owned = [
  ['driver', driverKind],
  ['api', apiKind],
  ['device', deviceKindDefinition],
] as const;

const config = Values.struct({ name: Values.string() });
const descriptor = {
  meta: { label: { en: 'Example' } },
  config,
  isConfigEqual: () => true,
  createInstance: () => undefined,
};

describe('[04] the kinds of module-sdk', () => {
  it.each(owned)('[04 §3] package.json defines `%s` as its KindDefinition', async (kind, value) => {
    const json: unknown = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    );
    const block = kapsleBlock.parse(memberOf(json, 'kapsle'));

    const entry = block.defines?.find((d) => d.kind === kind);

    expect(entry?.path).toMatch(/^\.\/dist\/.+\.js$/);
    // the source of the built file: tests need no build
    const source = entry?.path.replace('./dist/', './').replace(/\.js$/, '.ts') ?? '';
    const url = new URL(source, import.meta.url).href;
    const loaded: unknown = await import(/* @vite-ignore */ url);
    expect(memberOf(loaded, entry?.export ?? 'default')).toBe(value);
  });

  it.each(owned)('[04 §5.1] `%s` names itself, has a label, is not nestable', (kind, value) => {
    expect(value.kind).toBe(kind);
    expect(value.meta.label).toBeDefined();
    expect(value).not.toHaveProperty('nestable');
  });
});

describe.each([
  ['driver', driverKind],
  ['api', apiKind],
] as const)('[02 §6] the guard of `%s`', (kind, definition) => {
  it('[02 §6] returns a ModuleDescriptor unchanged', () => {
    expect(definition.guard(descriptor, 'acme.thing')).toBe(descriptor);
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['an empty object', {}],
    ['one without createInstance', { ...descriptor, createInstance: undefined }],
  ])('[02 §6] rejects %s, naming the kind and the id', (_name, mod) => {
    expect(() => definition.guard(mod, 'acme.thing')).toThrow(
      `${kind} "acme.thing": not a valid ModuleDescriptor`,
    );
  });
});

describe('[04] the guard of `device`', () => {
  const relay = { kind: 'acme.relay', fields: { '@': channel(Values.bool()) } };

  it('[04 §5.1] returns a DeviceType whose `kind` equals the id', () => {
    expect(deviceKindDefinition.guard(relay, 'acme.relay')).toBe(relay);
  });

  it('[04 §5.1] rejects another `kind` than the id', () => {
    expect(() => deviceKindDefinition.guard(relay, 'acme.other')).toThrow(
      'type "acme.other": exported DeviceType.kind is "acme.relay"',
    );
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a string', 'acme.relay'],
    ['a function with both members', Object.assign(() => undefined, { fields: {} })],
    ['no `kind`', { fields: {} }],
    ['a `kind` that is no string', { kind: 1, fields: {} }],
    ['no `fields`', { kind: 'acme.relay' }],
    ['`fields` being null', { kind: 'acme.relay', fields: null }],
    ['`fields` that is no object', { kind: 'acme.relay', fields: 'x' }],
  ])('[04 §5.1] rejects %s', (_name, mod) => {
    expect(() => deviceKindDefinition.guard(mod, 'acme.relay')).toThrow(
      'type "acme.relay": not a valid DeviceType',
    );
  });
});

describe('[09] the `device` kind: meta', () => {
  it('[09 §3.4] a DeviceType without `meta` has its kind as label', () => {
    expect(deviceKindDefinition.metaOf?.(device('acme.relay', {}))).toEqual({
      label: 'acme.relay',
    });
  });

  it('[09 §3.4] a DeviceType with `meta` keeps it', () => {
    const meta = { label: { en: 'Relay' }, docsUrl: 'https://example.com' };

    expect(deviceKindDefinition.metaOf?.(device('acme.relay', {}, meta))).toEqual(meta);
  });
});

describe('[04] the owner kit of `device`', () => {
  const unused = (): never => {
    throw new Error('the device kit does not use the registry');
  };
  const plugins: PluginRegistry = {
    has: unused,
    list: unused,
    resolve: unused,
    describe: unused,
    locate: unused,
  };

  it('[04 §5.1a] is exactly the builders of module-sdk', () => {
    const kit = deviceKindDefinition.kit?.(plugins);

    expect(kit).toStrictEqual({ device, reading, channel, method, optional, polled });
  });
});
