import { describe, expect, it } from 'vitest';

import { polled, Values } from './index.js';

const fields = { value: Values.bool(), counter: Values.uint32() };
const struct = Values.struct({
  ...fields,
  polled: Values.struct({ readAt: Values.timestamp(), stale: Values.bool() }),
});
const value = { value: true, counter: 42, polled: { readAt: new Date(60_000), stale: false } };

describe('[09] polled', () => {
  it('[09 §3.3] is a `reading` of the fields plus `polled {readAt, stale}`', () => {
    const type = polled(fields);

    expect(type.shape).toBe('reading');
    expect(type.schema).toEqual(struct.schema);
  });

  it('[09 §3.3] a value round-trips, `readAt` as a Date', () => {
    const { codec } = polled(fields);

    const wire = codec.encode(value);

    expect(wire).toEqual(struct.codec.encode(value));
    expect(codec.validate(wire)).toBe(true);
    expect(codec.decode(wire)).toEqual(value);
  });

  it.each([
    ['`polled`', { value: true, counter: 42 }],
    ['`polled.readAt`', { value: true, counter: 42, polled: { stale: false } }],
  ])('[09 §3.3] a value without %s is invalid', (_name, wire) => {
    expect(polled(fields).codec.validate(wire)).toBe(false);
  });

  it('[09 §3.3] `subscribe` is false by default and true when asked', () => {
    expect(polled(fields).subscribe).toBe(false);
    expect(polled(fields, { subscribe: true }).subscribe).toBe(true);
  });

  it('[09 §3.3] has no `access`', () => {
    expect(polled(fields, { subscribe: true })).not.toHaveProperty('access');
  });
});
