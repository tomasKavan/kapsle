import { describe, expect, it } from 'vitest';

import { channel, method, reading, Values } from './index.js';

describe('reading() and channel()', () => {
  it('[09 §3.1] reading() has the shape, codec and schema of the value type', () => {
    const value = Values.uint16({ unit: 'mV' });

    const type = reading(value);

    expect(type.shape).toBe('reading');
    expect(type.codec).toBe(value.codec);
    expect(type.schema).toEqual(value.schema);
  });

  it('[09 §3.1] channel() without `set` has no setCodec and no setSchema', () => {
    const value = Values.bool();

    const type = channel(value);

    expect(type.shape).toBe('channel');
    expect(type.codec).toBe(value.codec);
    expect(type.schema).toEqual(value.schema);
    expect(type).not.toHaveProperty('setCodec');
    expect(type).not.toHaveProperty('setSchema');
  });

  it('[09 §3.3] channel() with `set` takes setCodec and setSchema from it', () => {
    const value = Values.uint16();
    const set = Values.string();

    const type = channel(value, { set });

    expect(type.codec).toBe(value.codec);
    expect(type.schema).toEqual(value.schema);
    expect(type.setCodec).toBe(set.codec);
    expect(type.setSchema).toEqual(set.schema);
  });
});

describe('method()', () => {
  it.each(['none', 'mutates'] as const)(
    '[09 §3.3] method() with effect `%s` has the shape and the result type',
    (effect) => {
      const result = Values.uint32();

      const type = method(effect, result);

      expect(type.shape).toBe('method');
      expect(type.effect).toBe(effect);
      expect(type.resultCodec).toBe(result.codec);
      expect(type.resultSchema).toEqual(result.schema);
    },
  );

  it('[09 §3.1] method() without args has no argsCodec and no argsSchema', () => {
    const type = method('mutates', Values.void);

    expect(type).not.toHaveProperty('argsCodec');
    expect(type).not.toHaveProperty('argsSchema');
  });

  it('[09 §3.1] method() with args has their codec and schema', () => {
    const args = Values.string();

    const type = method('mutates', Values.void, args);

    expect(type.argsCodec).toBe(args.codec);
    expect(type.argsSchema).toEqual(args.schema);
  });

  it('[09 §3.3] method() keeps errorKinds when given', () => {
    const type = method('mutates', Values.void, undefined, { errorKinds: ['busy', 'jammed'] });

    expect(type.errorKinds).toEqual(['busy', 'jammed']);
  });

  it('[09 §3.3] method() has no `errorKinds` key when none are given', () => {
    expect(method('mutates', Values.void)).not.toHaveProperty('errorKinds');
  });
});

describe('subscribe', () => {
  it('[09 §3.3] `subscribe` is true when asked', () => {
    expect(reading(Values.bool(), { subscribe: true }).subscribe).toBe(true);
    expect(channel(Values.bool(), { subscribe: true }).subscribe).toBe(true);
  });

  it('[09 §3.3] `subscribe` is false by default', () => {
    expect(reading(Values.bool()).subscribe).toBe(false);
    expect(channel(Values.bool()).subscribe).toBe(false);
  });
});

describe('access marks', () => {
  it('[09 §3.2] reading() keeps access as given, without filling in defaults', () => {
    const access = { read: 'manage', inClients: 'forbidden' } as const;

    expect(reading(Values.bool(), { access }).access).toEqual(access);
    expect(reading(Values.bool(), { access: {} }).access).toEqual({});
  });

  it('[09 §3.2] channel() keeps access as given, without filling in defaults', () => {
    const access = { write: 'manage', proof: true } as const;

    expect(channel(Values.bool(), { access }).access).toEqual(access);
  });

  it('[09 §3.2] method() keeps access as given, without filling in defaults', () => {
    const access = { call: 'administer', proof: true } as const;

    expect(method('mutates', Values.void, undefined, { access }).access).toEqual(access);
  });

  it('[09 §3.2] there is no `access` key when none is given', () => {
    expect(reading(Values.bool())).not.toHaveProperty('access');
    expect(channel(Values.bool())).not.toHaveProperty('access');
    expect(method('none', Values.void)).not.toHaveProperty('access');
  });
});
