import { checkValue, type Value } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { descriptor } from './testing/modbus-io-fixtures.js';

/** What the parse of a config finds: the schema, then `rules()` (06 §5). */
async function issues(wire: Value) {
  const driver = await descriptor();
  const shape = checkValue(driver.config.schema, wire, { limits: 'binding' });
  if (shape.length > 0) return shape;
  return driver.rules?.(driver.config.codec.decode(wire), []) ?? [];
}

/** Path and code of each issue, sorted. */
const found = async (wire: Value): Promise<readonly string[]> =>
  (await issues(wire)).map(({ path, code }) => `${path.join('.')} ${code}`).sort();

const TRANSPORT = { kind: 'modbus-rtu', path: '/dev/ttyNS0', baudRate: 19200, parity: 'none' };
const UNIT = { unit: 1, definition: 'modbus/unipi/xs11' };

describe('ModbusIoConfig', () => {
  it('[15 §2] the config of the example is accepted', async () => {
    expect(
      await found({
        transport: TRANSPORT,
        rates: { fast: 200, slow: 5000 },
        devices: [UNIT, { unit: 7, definition: 'custom/modbus/acme/wm-3f' }],
      }),
    ).toEqual([]);
  });

  it('[15 §2] a config without `devices` is not accepted', async () => {
    expect(await found({ transport: TRANSPORT })).toEqual(['devices required']);
  });

  it('[15 §11] `devices: []` is accepted', async () => {
    expect(await found({ transport: TRANSPORT, devices: [] })).toEqual([]);
  });

  it('[15 §11] two `devices:` entries with one `unit` are rejected, naming both', async () => {
    const rejected = await issues({
      transport: TRANSPORT,
      devices: [
        { unit: 7, definition: 'custom/modbus/acme/first' },
        { unit: 7, definition: 'custom/modbus/acme/second' },
      ],
    });

    expect(rejected).not.toEqual([]);
    const text = rejected
      .map(({ path, message }) => `${path.join('.')} ${JSON.stringify(message)}`)
      .join('\n');
    expect(text).toMatch(/devices[.[]0\b|acme\/first/);
    expect(text).toMatch(/devices[.[]1\b|acme\/second/);
  });

  it.each([
    ['the instance', { transport: TRANSPORT, devices: [UNIT], autogen: true }],
    ['a device entry', { transport: TRANSPORT, devices: [{ ...UNIT, autogen: true }] }],
    ['the transport', { transport: { ...TRANSPORT, autogen: true }, devices: [UNIT] }],
  ])('[15 §11] an `autogen` key on %s is a parse error', async (_, wire) => {
    const rejected = await found(wire);

    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatch(/autogen unknown-field$/);
  });
});
