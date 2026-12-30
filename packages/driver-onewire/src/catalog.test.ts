import { afterEach, describe, expect, it } from 'vitest';

import { FakeOwserver } from './testing/fake-owserver.js';
import {
  boot,
  chipFile,
  cleanUp,
  create,
  discover,
  DS18B20,
  DS2438,
  MANUAL,
  type Chip,
} from './testing/onewire-fixtures.js';

afterEach(cleanUp);

const bus = (): FakeOwserver => new FakeOwserver().device('28.67C6697351FF', {});
/** A candidate resolved to the definition `id`. */
const resolved = (id: string): unknown => {
  const definition: unknown = expect.objectContaining({ id });
  return expect.objectContaining({ definition });
};
const found = (id: string): unknown => [resolved(id)];

const OTHER: Chip = { id: 'onewire/acme/th-1', familyCode: '28' };
const custom = (device: string, familyCode = '28'): Chip => ({
  id: `custom/onewire/acme/${device}`,
  familyCode,
});

/** The message `configure()` rejects with. */
async function refusal(world: Parameters<typeof create>[0]): Promise<string> {
  const { instance } = await create(world);
  const error: unknown = await instance.configure(MANUAL).then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(Error);
  const message = error instanceof Error ? error.message : '';
  expect(message).not.toContain('NotImplemented');
  return message;
}

describe('the chip catalog', () => {
  it('[16 §4] plugin chips and a custom file are found by family code', async () => {
    const built = await boot({
      chips: [DS18B20, DS2438],
      custom: { 'acme/th-1.yaml': chipFile(custom('th-1', '3A')) },
      bus: bus().device('26.000000000001FF', {}).device('3A.112233445566FF', {}),
    });

    expect(await discover(built)).toEqual([
      resolved(DS2438.id),
      resolved(DS18B20.id),
      resolved('custom/onewire/acme/th-1'),
    ]);
  });

  it('[16 §4] a `hw-definition` plugin outside `onewire/` is not loaded', async () => {
    const built = await create();
    built.plugins.add('hw-definition', 'modbus/acme/wm-3f', {});

    await built.instance.configure(MANUAL);

    expect(built.plugins.loads.map(([, id]) => id).sort()).toEqual([DS18B20.id, DS2438.id]);
  });

  it('[16 §4] a custom chip replaces one plugin and the log names it', async () => {
    const built = await boot({
      chips: [DS18B20],
      custom: { 'acme/th-1.yaml': chipFile(custom('th-1')) },
      bus: bus(),
    });

    expect(await discover(built)).toEqual(found('custom/onewire/acme/th-1'));
    expect(JSON.stringify(built.ctx.log.entries)).toContain(DS18B20.id);
  });

  it('[16 §4] a custom chip replaces two plugins', async () => {
    const built = await boot({
      chips: [DS18B20, OTHER],
      custom: { 'acme/th-2.yaml': chipFile(custom('th-2')) },
      bus: bus(),
    });

    expect(await discover(built)).toEqual(found('custom/onewire/acme/th-2'));
    const log = JSON.stringify(built.ctx.log.entries);
    expect(log).toContain(DS18B20.id);
    expect(log).toContain(OTHER.id);
  });

  it('[16 §4] two plugins and no custom chip reject `configure()`, naming both', async () => {
    const message = await refusal({ chips: [DS18B20, OTHER] });

    expect(message).toContain(DS18B20.id);
    expect(message).toContain(OTHER.id);
  });

  it('[16 §4] two custom chips reject `configure()`, naming both', async () => {
    const message = await refusal({
      chips: [],
      custom: {
        'acme/th-1.yaml': chipFile(custom('th-1')),
        'acme/th-2.yaml': chipFile(custom('th-2')),
      },
    });

    expect(message).toContain('custom/onewire/acme/th-1');
    expect(message).toContain('custom/onewire/acme/th-2');
  });

  it('[16 §4] no `custom/onewire/` directory is no error', async () => {
    const built = await boot({ chips: [DS18B20], bus: bus() });

    expect(await discover(built)).toEqual(found(DS18B20.id));
  });

  it('[16 §4] a file whose path gives no valid id is skipped with a warning', async () => {
    const built = await boot({
      chips: [DS18B20],
      custom: { 'acme/TH 1.yaml': chipFile(custom('th-1')) },
      bus: bus(),
    });

    expect(await discover(built)).toEqual(found(DS18B20.id));
    const warnings = built.ctx.log.entries.filter((entry) => entry.level === 'warn');
    expect(JSON.stringify(warnings)).toContain('TH 1');
  });

  it('[16 §4] a chip with a load issue rejects, also when no device uses it', async () => {
    const message = await refusal({
      custom: { 'acme/bad.yaml': chipFile(custom('other', '99')) },
    });

    expect(message).toContain('custom/onewire/acme/bad');
  });
});
