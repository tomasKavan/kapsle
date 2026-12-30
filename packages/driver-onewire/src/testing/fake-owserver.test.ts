import { describe, expect, it } from 'vitest';

import { FakeOwserver } from './fake-owserver.js';

const A = '28.000000000001';
const B = '28.000000000002';

const bus = (): FakeOwserver =>
  new FakeOwserver().device(A, { temperature: 21 }).device(B, { temperature: 22 });

describe('FakeOwserver', () => {
  it('[16 §10.1] `dir` lists the bus, `read` answers set values, `remove` takes one off', async () => {
    const fake = bus();
    expect(await fake.dir()).toEqual([A, B]);

    fake.set(A, 'temperature', 30);
    expect(await fake.read(A, 'temperature')).toBe(30);

    fake.remove(A);
    expect(await fake.dir()).toEqual([B]);
    await expect(fake.read(A, 'temperature')).rejects.toThrow();
  });

  it('[16 §10.1] `fail` rejects the reads of one device only, and switches off', async () => {
    const fake = bus();

    fake.fail(A);
    await expect(fake.read(A, 'temperature')).rejects.toThrow();
    expect(await fake.read(B, 'temperature')).toBe(22);
    expect(await fake.dir()).toEqual([A, B]);

    fake.fail(A, false);
    expect(await fake.read(A, 'temperature')).toBe(21);
  });

  it('[16 §10.1] `down` rejects `dir` and `read`, and switches off', async () => {
    const fake = bus();

    fake.down();
    await expect(fake.dir()).rejects.toThrow();
    await expect(fake.read(A, 'temperature')).rejects.toThrow();

    fake.down(false);
    expect(await fake.dir()).toEqual([A, B]);
  });

  it('[16 §10.1] `reads` logs each read; an attribute nobody set throws', async () => {
    const fake = bus();

    await fake.read(A, 'temperature');
    await expect(fake.read(B, 'VDD')).rejects.toThrow('VDD');

    expect(fake.reads).toEqual([
      { romId: A, attribute: 'temperature' },
      { romId: B, attribute: 'VDD' },
    ]);
  });
});
