import { describe, expect, it } from 'vitest';

import {
  channel,
  device,
  optional,
  reading,
  Values,
  type EndpointType,
  type OptionalEndpointType,
  type PluginMeta,
} from './index.js';

type Fields = Record<string, EndpointType | OptionalEndpointType>;

/** A rejection by the rule, which the stub's `NotImplemented` must not count as. */
const rejects = (fields: Fields): void => {
  const build = (): unknown => device('X', fields);
  expect(build).toThrow(Error);
  expect(build).not.toThrow('NotImplemented');
};

const sibling = () => channel(Values.uint16({ unit: 'ms' }));
const struct = () => reading(Values.struct({ value: Values.bool() }));

describe('device(): a scalar or array `@` has no siblings', () => {
  it.each([
    ['reading', () => reading(Values.bool())],
    ['channel', () => channel(Values.uint16())],
  ])('[09 §3.4] [09 §8] a primitive `@` %s with a sibling is rejected', (_shape, root) => {
    rejects({ '@': root(), debounce: sibling() });
  });

  it('[09 §3.4] [09 §8] an array `@` with a sibling is rejected', () => {
    rejects({ '@': reading(Values.array(Values.bool())), debounce: sibling() });
  });

  it('[09 §3.4] [09 §8] a primitive `@` with only an optional() sibling is rejected', () => {
    rejects({ '@': reading(Values.bool()), debounce: optional(sibling()) });
  });

  it('[09 §3.4] [09 §8] an optional() primitive `@` with a sibling is rejected', () => {
    rejects({ '@': optional(reading(Values.bool())), debounce: sibling() });
  });

  it.each([
    ['primitive', () => reading(Values.bool())],
    ['array', () => reading(Values.array(Values.bool()))],
  ])('[09 §3.4] a %s `@` alone is accepted', (_form, root) => {
    const fields = { '@': root() };

    expect(device('AO', fields).fields).toEqual(fields);
  });

  it('[09 §3.4] a struct `@` with siblings is accepted', () => {
    const fields = { '@': struct(), debounce: sibling(), directSwitch: optional(sibling()) };

    expect(device('DI', fields).fields).toEqual(fields);
  });

  it('[09 §3.4] siblings without a `@` are accepted', () => {
    const fields = { coil: reading(Values.bool()), debounce: sibling() };

    expect(device('RAW', fields).fields).toEqual(fields);
  });
});

describe('device() and optional()', () => {
  it('[09 §3.4] device() keeps the kind and every field, optional ones included', () => {
    const root = struct();
    const directSwitch = optional(channel(Values.bool()));

    const type = device('DI', { '@': root, directSwitch });

    expect(type.kind).toBe('DI');
    expect(Object.keys(type.fields)).toEqual(['@', 'directSwitch']);
    expect(type.fields['@']).toEqual(root);
    expect(type.fields.directSwitch).toEqual(directSwitch);
  });

  it('[09 §3.4] meta is kept when given', () => {
    const meta: PluginMeta = { label: { en: 'Digital input' } };

    expect(device('DI', { '@': struct() }, meta).meta).toEqual(meta);
  });

  it('[09 §3.4] there is no `meta` key when none is given', () => {
    expect(device('DI', { '@': struct() })).not.toHaveProperty('meta');
  });

  it('[09 §3.4] optional() marks the type and leaves the one passed in unchanged', () => {
    const type = sibling();
    const before = { ...type };

    expect(optional(type)).toEqual({ optional: true, type });
    expect(type).toEqual(before);
    expect(type).not.toHaveProperty('optional');
  });
});
