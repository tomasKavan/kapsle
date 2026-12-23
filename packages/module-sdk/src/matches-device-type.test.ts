import { describe, expect, it } from 'vitest';

import {
  channel,
  device,
  matchesDeviceType,
  method,
  optional,
  reading,
  tail,
  Values,
  type DeviceRef,
  type EndpointType,
  type FieldEntry,
  type KindEntry,
  type LocalizedText,
  type ValueSchema,
  type ValueType,
} from './index.js';

/** The entry a driver puts on the wire for a field of `type` (09 §4). */
function entry(type: EndpointType<unknown, unknown, string>): FieldEntry {
  const common = {
    shape: type.shape,
    subscribe: type.shape !== 'method' && type.subscribe,
    ...(type.access === undefined ? {} : { access: type.access }),
  };
  if (type.shape === 'method') {
    return {
      ...common,
      effect: type.effect,
      schema: type.resultSchema,
      ...(type.argsSchema === undefined ? {} : { argsSchema: type.argsSchema }),
    };
  }
  const set = type.shape === 'channel' ? type.setSchema : undefined;
  return { ...common, schema: type.schema, ...(set === undefined ? {} : { setSchema: set }) };
}

const kindOf = (fields: Record<string, EndpointType<unknown, unknown, string>>): KindEntry => ({
  fields: Object.fromEntries(Object.entries(fields).map(([name, type]) => [name, entry(type)])),
});

const ref = (unbound?: readonly string[], kind = 'DI'): DeviceRef => ({
  tail: tail('DI.01'),
  kind,
  ...(unbound === undefined ? {} : { unbound }),
});

/** Whether a far field matches ours, on a device with that one field. */
const matches = (
  ours: EndpointType<unknown, unknown, string>,
  far: EndpointType<unknown, unknown, string>,
): boolean => matchesDeviceType(ref(), kindOf({ '@': far }), device('DI', { '@': ours }));

const root = reading(Values.struct({ value: Values.bool() }), { subscribe: true });
const debounce = channel(Values.uint16({ unit: 'ms' }));
const threshold = channel(Values.uint16());
const DI = device('DI', { '@': root, debounce, threshold: optional(threshold) });
const all = { '@': root, debounce, threshold };

describe('matchesDeviceType: fields and kind', () => {
  it('[09 §5] a device of the same type matches', () => {
    expect(matchesDeviceType(ref(), kindOf(all), DI)).toBe(true);
  });

  it('[09 §8] another kind is no match', () => {
    expect(matchesDeviceType(ref(undefined, 'DO'), kindOf(all), DI)).toBe(false);
  });

  it('[09 §8] a required field in unbound is no match', () => {
    expect(matchesDeviceType(ref(['debounce']), kindOf(all), DI)).toBe(false);
  });

  it('[09 §5] a required field missing on the other side is no match', () => {
    expect(matchesDeviceType(ref(), kindOf({ '@': root, threshold }), DI)).toBe(false);
  });

  it('[09 §8] an optional() field that is missing is a match', () => {
    expect(matchesDeviceType(ref(), kindOf({ '@': root, debounce }), DI)).toBe(true);
  });

  it('[09 §8] an optional() field in unbound is a match', () => {
    expect(matchesDeviceType(ref(['threshold']), kindOf(all), DI)).toBe(true);
  });

  it.each([
    ['another schema', channel(Values.uint32())],
    ['another shape', reading(Values.uint16())],
  ])('[09 §8] an optional() field with %s is no match', (_name, far) => {
    expect(matchesDeviceType(ref(), kindOf({ ...all, threshold: far }), DI)).toBe(false);
  });

  it('[09 §5] fields our type does not ask for do not matter', () => {
    const kind = kindOf({ ...all, extra: method('mutates', Values.void) });

    expect(matchesDeviceType(ref(['extra']), kind, DI)).toBe(true);
  });
});

describe('matchesDeviceType: shape-compatible', () => {
  const uint16 = Values.uint16();
  const bool = Values.bool();

  it.each<readonly [string, EndpointType, EndpointType]>([
    ['primitive format', channel(uint16), channel(Values.uint32())],
    ['schema type', reading(uint16), reading(Values.array(uint16))],
    [
      'struct members',
      reading(Values.struct({ a: bool })),
      reading(Values.struct({ a: bool, b: bool })),
    ],
    ['array items', reading(Values.array(bool)), reading(Values.array(uint16))],
    ['record values', reading(Values.record(bool)), reading(Values.record(uint16))],
    [
      'union variant',
      reading(Values.union('mode', { a: Values.struct({ x: bool }) })),
      reading(Values.union('mode', { a: Values.struct({ x: uint16 }) })),
    ],
    [
      'union tag',
      reading(Values.union('mode', { a: Values.struct({ x: bool }) })),
      reading(Values.union('kind', { a: Values.struct({ x: bool }) })),
    ],
  ])('[09 §8] another field schema is no match: %s', (_name, ours, far) => {
    expect(matches(ours, far)).toBe(false);
  });

  it.each<readonly [string, EndpointType, EndpointType]>([
    ['setSchema', channel(uint16, { set: bool }), channel(uint16, { set: uint16 })],
    ['setSchema on their side only', channel(uint16), channel(uint16, { set: bool })],
    ['setSchema on our side only', channel(uint16, { set: bool }), channel(uint16)],
    ['argsSchema', method('mutates', bool, bool), method('mutates', bool, uint16)],
    ['argsSchema on their side only', method('mutates', bool), method('mutates', bool, uint16)],
    ['argsSchema on our side only', method('mutates', bool, uint16), method('mutates', bool)],
    ['result schema', method('mutates', bool), method('mutates', uint16)],
  ])('[09 §8] another %s is no match', (_name, ours, far) => {
    expect(matches(ours, far)).toBe(false);
  });

  it.each<readonly [string, EndpointType, EndpointType]>([
    ['reading for a channel', channel(uint16), reading(uint16)],
    ['channel for a reading', reading(uint16), channel(uint16)],
    ['reading for a method', method('none', uint16), reading(uint16)],
  ])('[09 §5] another shape is no match: %s', (_name, ours, far) => {
    expect(matches(ours, far)).toBe(false);
  });

  // The same type twice: `plain` has no text for people, `said` has them at every level.
  const texts = (language: string) => {
    const text: LocalizedText = { [language]: 'x' };
    return { label: text, hint: text, helpMd: text };
  };
  const built = (language?: string): ValueType<unknown> => {
    const a = language === undefined ? {} : texts(language);
    const mode = Values.string({
      enumValues: ['on'],
      ...(language === undefined ? {} : { enumLabels: { on: { [language]: 'On' } } }),
      ...a,
    });
    const variant = Values.struct({ mode }, a);
    return Values.struct(
      {
        list: Values.array(Values.record(mode, a), a),
        choice: Values.union('t', { a: variant }),
      },
      a,
    );
  };

  it.each<readonly [string, ValueType<unknown>, ValueType<unknown>]>([
    ['only the other side has them', built(), built('en')],
    ['only our side has them', built('en'), built()],
    ['they differ', built('en'), built('cs')],
  ])('[09 §8] texts for people are dropped at any depth: %s', (_name, ours, far) => {
    expect(matches(reading(ours), reading(far))).toBe(true);
    expect(matches(channel(uint16, { set: ours }), channel(uint16, { set: far }))).toBe(true);
    expect(matches(method('none', ours, ours), method('none', far, far))).toBe(true);
  });

  it('[09 §5] the order of the keys in a schema does not matter', () => {
    const far: ValueSchema = { unit: 'ms', format: 'uint16', type: 'primitive' };
    const kind: KindEntry = {
      fields: { '@': { shape: 'channel', subscribe: false, schema: far } },
    };

    expect(matchesDeviceType(ref(), kind, device('DI', { '@': debounce }))).toBe(true);
  });

  it.each([
    ['another unit', Values.uint16({ unit: 's' })],
    ['no unit', Values.uint16()],
  ])('[09 §8] %s is no match', (_name, far) => {
    expect(matches(debounce, channel(far))).toBe(false);
  });

  it.each<readonly [string, ValueType<unknown>, ValueType<unknown>]>([
    ['min', Values.uint16({ min: 0 }), Values.uint16({ min: 1 })],
    ['max', Values.uint16({ max: 10 }), Values.uint16({ max: 20 })],
    ['scaler', Values.uint16({ scaler: 0.1 }), Values.uint16()],
    ['enumValues', Values.string({ enumValues: ['a'] }), Values.string({ enumValues: ['b'] })],
    ['ref', Values.string({ ref: { type: 'a.b' } }), Values.string({ ref: { type: 'a.c' } })],
    ['an optional member', Values.struct({ a: bool }), Values.struct({ a: Values.optional(bool) })],
    [
      'a default that holds a `label` key',
      Values.json({ default: { label: 'a' } }),
      Values.json({ default: { label: 'b' } }),
    ],
  ])('[09 §5] only the texts for people are dropped: %s differs', (_name, ours, far) => {
    expect(matches(reading(ours), reading(far))).toBe(false);
  });

  const names = ['label', 'hint', 'helpMd', 'enumLabels'];

  it.each(names)('[09 §8] a struct member named %s differs: no match', (name) => {
    const ours = reading(Values.struct({ [name]: bool }));

    expect(matches(ours, reading(Values.struct({ [name]: uint16 })))).toBe(false);
    expect(matches(ours, reading(Values.struct({})))).toBe(false);
    expect(matches(reading(Values.struct({})), ours)).toBe(false);
  });

  it.each(names)('[09 §8] a union variant named %s is compared: no match', (name) => {
    const of = (x: ValueType<unknown>) =>
      reading(Values.union('t', { [name]: Values.struct({ x }) }));

    expect(matches(of(bool), of(uint16))).toBe(false);
  });

  it('[09 §8] we subscribe and the other side does not: no match', () => {
    expect(matches(reading(bool, { subscribe: true }), reading(bool))).toBe(false);
  });

  it('[09 §8] the other side subscribes and we do not: match', () => {
    expect(matches(reading(bool), reading(bool, { subscribe: true }))).toBe(true);
  });

  it.each<readonly [string, EndpointType, EndpointType]>([
    ['effect', method('none', bool), method('mutates', bool)],
    ['access of a reading', reading(bool), reading(bool, { access: { read: 'manage' } })],
    [
      'access of a channel',
      channel(bool, { access: { write: 'operate' } }),
      channel(bool, { access: { write: 'administer', proof: true } }),
    ],
    [
      'access of a method',
      method('none', bool, undefined, { access: { call: 'view' } }),
      method('none', bool),
    ],
  ])('[09 §5] %s is not compared', (_name, ours, far) => {
    expect(matches(ours, far)).toBe(true);
  });
});
