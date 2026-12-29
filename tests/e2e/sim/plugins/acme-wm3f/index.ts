/** A vendor's package as 15 §8 describes it: a definition, its kind, binder and handshake. */
import type { HwDefinitionPlugin } from '@kapsle/hw-definitions';
import type { ModbusHandshake, ModbusKindBinder } from '@kapsle/modbus-kit';
import {
  createKit,
  Values,
  type ChannelType,
  type DeviceType,
  type Plugin,
} from '@kapsle/module-sdk';

export function wmRelay(): DeviceType<{ readonly '@': ChannelType<number> }> {
  const { device, channel } = createKit('device');
  return device('acme.wm-relay', { '@': channel(Values.uint16()) });
}

/**
 * The layout the generic walk cannot express: the unit keeps twice the value, 100 registers past
 * the address the definition names.
 */
export const wmRelayBinder: Plugin<ModbusKindBinder> = () => ({
  kind: 'acme.wm-relay',
  bind: (ctx, feature) => {
    const node = feature.channels[0]?.fields['@'];
    if (node?.type !== 'value') throw new Error('acme.wm-relay: `@` is one value');
    const at = { unitId: ctx.unitId, address: node.read.addr + 100 };
    return {
      '@': {
        onGet: async () => {
          const read = await ctx.tx.readHoldingRegisters({ ...at, count: 1 });
          if (!read.ok) throw new Error(`read: ${read.kind}`);
          return (read.result[0] ?? 0) / 2;
        },
        onSet: async (value: number) => {
          const written = await ctx.tx.writeSingleRegister({ ...at, value: value * 2 });
          if (!written.ok) throw new Error(`write: ${written.kind}`);
          return value;
        },
      },
    };
  },
});

/** Passes a unit whose register 1 holds `0x3f`. */
export const wmHandshake: Plugin<ModbusHandshake> = () => ({
  name: 'acme.wm-handshake',
  run: async (tx, unitId) => {
    const read = await tx.readHoldingRegisters({ unitId, address: 1, count: 1 });
    if (!read.ok) return { ok: false, detail: read.kind };
    return read.result[0] === 0x3f ? { ok: true } : { ok: false, reason: 'hardware-id-mismatch' };
  },
});

export const wm3f: HwDefinitionPlugin = () => ({
  meta: { label: { en: 'Acme WM-3F' } },
  file: './definitions/modbus/acme/wm-3f.yaml',
});
