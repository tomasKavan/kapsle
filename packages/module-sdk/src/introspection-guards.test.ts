import { describe, expect, it } from 'vitest';

import {
  isDeviceRef,
  isDriverKitChange,
  isDriverKitIntrospection,
  isFieldEntry,
  Values,
  type Value,
} from './index.js';
import { toValue } from './to-value.js';

type Body = Readonly<Record<string, Value>>;

const without = (body: Body, key: string): Body =>
  Object.fromEntries(Object.entries(body).filter(([name]) => name !== key));

const generation: Body = { epoch: 'k3f9q2', n: 42 };

// Schemas cross the wire as JSON, so they are written here as JSON.
const boolSchema: Body = { type: 'primitive', format: 'bool' };
const uint16Schema: Body = { type: 'primitive', format: 'uint16', unit: 'ms' };

const readingEntry: Body = {
  shape: 'reading',
  subscribe: true,
  schema: { type: 'struct', fields: { value: boolSchema } },
};
const channelEntry: Body = {
  shape: 'channel',
  subscribe: false,
  schema: uint16Schema,
  setSchema: uint16Schema,
  access: { read: 'view', write: 'manage', proof: true, inClients: 'forbidden' },
};
const methodEntry: Body = {
  shape: 'method',
  subscribe: false,
  effect: 'mutates',
  schema: { type: 'void' },
  argsSchema: uint16Schema,
  access: { call: 'operate', inClients: 'allowed' },
};

const kindEntry: Body = {
  fields: { '@': readingEntry, debounce: channelEntry, reset: methodEntry },
};

const deviceRef: Body = {
  tail: 'DI.01',
  kind: 'DI',
  label: 'DI1',
  group: '2/di',
  unbound: ['reset'],
};
const bareRef: Body = { tail: 'DI.02', kind: 'DI' };

const groups: Body = {
  '2': { label: 'Section 2' },
  '2/di': { label: { en: 'Inputs' }, parent: '2', order: 1 },
};

const full: Body = {
  driverId: 'ext1',
  driverTypeName: 'modbus-io',
  type: 'driver-kit',
  form: 'full',
  generation,
  kinds: { DI: kindEntry },
  devices: [deviceRef, bareRef],
};

const change: Body = {
  driverId: 'ext1',
  type: 'driver-kit',
  form: 'change',
  from: generation,
  to: { epoch: 'k3f9q2', n: 44 },
  devices: { 'DI.03': { tail: 'DI.03', kind: 'DI' }, 'DI.02': null },
};

/** What is no object at all. */
const notObjects: readonly (readonly [string, Value])[] = [
  ['null', null],
  ['a number', 42],
  ['a boolean', true],
  ['a string', 'driver-kit'],
  ['an empty array', []],
  ['an array of bodies', [full]],
  ['an empty object', {}],
];

const badRefs: readonly (readonly [string, Value])[] = [
  ['no tail', without(deviceRef, 'tail')],
  ['a number as tail', { ...deviceRef, tail: 1 }],
  ['no kind', without(deviceRef, 'kind')],
  ['a number as kind', { ...deviceRef, kind: 1 }],
  ['a number as label', { ...deviceRef, label: 1 }],
  ['a number as group', { ...deviceRef, group: 1 }],
  ['a string as unbound', { ...deviceRef, unbound: 'reset' }],
  ['a number in unbound', { ...deviceRef, unbound: [1] }],
];

const badEntries: readonly (readonly [string, Value])[] = [
  ['no shape', without(channelEntry, 'shape')],
  ['an unknown shape', { ...channelEntry, shape: 'stream' }],
  ['no subscribe', without(channelEntry, 'subscribe')],
  ['a string as subscribe', { ...channelEntry, subscribe: 'yes' }],
  ['an unknown effect', { ...methodEntry, effect: 'sometimes' }],
  ['no schema', without(channelEntry, 'schema')],
  ['a string as schema', { ...channelEntry, schema: 'uint16' }],
  ['an unknown schema type', { ...channelEntry, schema: { type: 'tuple' } }],
  ['a malformed setSchema', { ...channelEntry, setSchema: { type: 'primitive' } }],
  ['a malformed argsSchema', { ...methodEntry, argsSchema: null }],
  ['a string as access', { ...channelEntry, access: 'manage' }],
  ['an unknown privilege', { ...channelEntry, access: { read: 'root' } }],
  ['a string as proof', { ...channelEntry, access: { proof: 'yes' } }],
  ['an unknown inClients', { ...channelEntry, access: { inClients: 'maybe' } }],
];

const badKinds: readonly (readonly [string, Value])[] = [
  ['a kind that is null', { DI: null }],
  ['a kind with no fields', { DI: {} }],
  ['a kind with an array as fields', { DI: { fields: [readingEntry] } }],
  ['a kind with a malformed field', { DI: { fields: { '@': { shape: 'reading' } } } }],
];

const badGenerations: readonly (readonly [string, Value])[] = [
  ['null', null],
  ['a number', 42],
  ['no epoch', { n: 42 }],
  ['no n', { epoch: 'k3f9q2' }],
  ['a string as n', { epoch: 'k3f9q2', n: '42' }],
];

describe('introspection guards: well-formed bodies', () => {
  it.each([
    ['with a label, a group and unbound fields', full],
    ['with groups', { ...full, groups }],
    ['with nothing bound', { ...full, kinds: {}, devices: [] }],
    ['with a kind no device points to', { ...full, devices: [] }],
  ])('[09 §8] isDriverKitIntrospection accepts a full body %s', (_name, body) => {
    expect(isDriverKitIntrospection(body)).toBe(true);
  });

  it.each([
    ['of devices only', change],
    ['with new kinds', { ...change, kinds: { DI: kindEntry } }],
    [
      'with a group defined and one removed',
      { ...change, groups: { '2': { label: 'S' }, '3': null } },
    ],
    ['with no device', { ...change, devices: {} }],
  ])('[09 §8] isDriverKitChange accepts a change %s', (_name, body) => {
    expect(isDriverKitChange(body)).toBe(true);
  });

  it.each([
    ['with every member', deviceRef],
    ['with tail and kind only', bareRef],
  ])('[09 §8] isDeviceRef accepts a ref %s', (_name, value) => {
    expect(isDeviceRef(value)).toBe(true);
  });

  it.each([
    ['a reading', readingEntry],
    ['a channel', channelEntry],
    ['a method', methodEntry],
  ])('[09 §8] isFieldEntry accepts %s', (_name, value) => {
    expect(isFieldEntry(value)).toBe(true);
  });

  it('[09 §8] isFieldEntry accepts the schema a value type declares', () => {
    const variants = { dim: Values.struct({ level: Values.uint8() }) };
    const schema = Values.record(Values.array(Values.union('mode', variants))).schema;
    const entry = JSON.stringify({ shape: 'reading', subscribe: false, schema });

    expect(isFieldEntry(toValue(JSON.parse(entry)))).toBe(true);
  });
});

describe('isDriverKitIntrospection: malformed or foreign', () => {
  it.each<readonly [string, Value]>([
    ...notObjects,
    ['a change', change],
    ['another type', { ...full, type: 'modbus' }],
    ['no type', without(full, 'type')],
    ['another form', { ...full, form: 'change' }],
    ['no form', without(full, 'form')],
    ['no driverId', without(full, 'driverId')],
    ['a number as driverId', { ...full, driverId: 1 }],
    ['no driverTypeName', without(full, 'driverTypeName')],
    ['no generation', without(full, 'generation')],
    ...badGenerations.map(
      ([name, generation]) => [`generation: ${name}`, { ...full, generation }] as const,
    ),
    ['no kinds', without(full, 'kinds')],
    ['an array as kinds', { ...full, kinds: [kindEntry], devices: [] }],
    ...badKinds.map(([name, kinds]) => [name, { ...full, kinds }] as const),
    ['no devices', without(full, 'devices')],
    ['devices by tail', { ...full, devices: { 'DI.01': deviceRef } }],
    ['a null device', { ...full, devices: [null] }],
    ...badRefs.map(
      ([name, ref]) => [`a device with ${name}`, { ...full, devices: [bareRef, ref] }] as const,
    ),
    ['a string as groups', { ...full, groups: '2' }],
    ['a group with no label', { ...full, groups: { '2': { order: 1 } } }],
  ])('[09 §8] rejects %s without throwing', (_name, body) => {
    expect(isDriverKitIntrospection(body)).toBe(false);
  });

  it.each([
    ['another kind', 'DO'],
    ['a name every object inherits', 'toString'],
    ['__proto__', '__proto__'],
  ])('[09 §8] rejects a DeviceRef whose kind is not in kinds: %s', (_name, kind) => {
    const body = { ...full, devices: [bareRef, { tail: 'DO.01', kind }] };

    expect(isDriverKitIntrospection(body)).toBe(false);
  });
});

describe('isDriverKitChange: malformed or foreign', () => {
  it.each<readonly [string, Value]>([
    ...notObjects,
    ['a full body', full],
    ['another type', { ...change, type: 'modbus' }],
    ['no type', without(change, 'type')],
    ['another form', { ...change, form: 'full' }],
    ['no form', without(change, 'form')],
    ['no driverId', without(change, 'driverId')],
    ['no from', without(change, 'from')],
    ['no to', without(change, 'to')],
    ...badGenerations.map(([name, from]) => [`from: ${name}`, { ...change, from }] as const),
    ...badGenerations.map(([name, to]) => [`to: ${name}`, { ...change, to }] as const),
    ['no devices', without(change, 'devices')],
    ['a list of devices', { ...change, devices: [deviceRef] }],
    ...badRefs.map(
      ([name, ref]) => [`a device with ${name}`, { ...change, devices: { 'DI.01': ref } }] as const,
    ),
    ...badKinds.map(([name, kinds]) => [name, { ...change, kinds }] as const),
    ['a string as groups', { ...change, groups: '2' }],
    ['a group with no label', { ...change, groups: { '2': { order: 1 } } }],
  ])('[09 §8] rejects %s without throwing', (_name, body) => {
    expect(isDriverKitChange(body)).toBe(false);
  });
});

describe('isDeviceRef: malformed or foreign', () => {
  it.each<readonly [string, Value]>([...notObjects, ['a field entry', channelEntry], ...badRefs])(
    '[09 §8] rejects %s without throwing',
    (_name, value) => {
      expect(isDeviceRef(value)).toBe(false);
    },
  );
});

describe('isFieldEntry: malformed or foreign', () => {
  it.each<readonly [string, Value]>([...notObjects, ['a device ref', deviceRef], ...badEntries])(
    '[09 §8] rejects %s without throwing',
    (_name, value) => {
      expect(isFieldEntry(value)).toBe(false);
    },
  );
});
