import type { DeviceFields, DriverKit } from '@kapsle/driver-kit';
import { resolveDefinition } from '@kapsle/hw-definitions';
import {
  groupId,
  tail,
  type CalendarClock,
  type Clock,
  type DeviceType,
  type Logger,
  type PluginRegistry,
} from '@kapsle/module-sdk';

import type { ModbusTransport } from '../modbus-transport.js';
import { bindDefinition } from './bind-definition.js';
import type { HwModbusKit } from './hw-modbus-kit.js';
import type { ModbusHandshake } from './modbus-handshake.js';
import type { ModbusKindBinder } from './modbus-kind-binder.js';
import { typeInfoType } from './type-info-device.js';

/**
 * The binder of 12 §13. A driver creates one, binds every unit, then calls `kit.attach()` once.
 *
 * @param kit the owning driver's kit
 * @param tx the owning driver's transport
 * @param deps `plugins` is `ctx.plugins`
 */
export function createHwModbusKit(
  kit: DriverKit,
  tx: ModbusTransport,
  deps: {
    readonly clock: Clock;
    readonly calendar: CalendarClock;
    readonly log: Logger;
    readonly plugins: PluginRegistry;
  },
): HwModbusKit {
  const { plugins } = deps;
  // What `bindDefinition` needs and cannot wait for.
  const types = new Map<string, DeviceType<DeviceFields>>();
  const binders = new Map<string, ModbusKindBinder>();

  const resolveBinder = (kind: string): Promise<ModbusKindBinder> =>
    plugins.resolve('modbus-binder', kind);
  const resolveHandshake = (name: string): Promise<ModbusHandshake> =>
    plugins.resolve('modbus-handshake', name);

  return {
    resolveBinder,
    resolveHandshake,

    async resolveDefinition(def) {
      for (const kind of new Set(def.features.map((feature) => feature.kind))) {
        if (plugins.has('device', kind)) types.set(kind, await kit.resolveDeviceKind(kind));
        if (plugins.has('modbus-binder', kind)) binders.set(kind, await resolveBinder(kind));
      }
      return resolveDefinition(def, types);
    },

    async handshake(unitId, def) {
      if (def.handshake === 'none') return { ok: true };
      const handshake = await resolveHandshake(def.handshake);
      return handshake.run(tx, unitId, def);
    },

    bindDefinition(unitId, def, rates, unitLabel) {
      const kinds = new Map(
        [...types].map(([kind, type]) => [kind, { type, binder: binders.get(kind) }]),
      );
      return bindDefinition({ kit, tx, ...deps }, kinds, unitId, def, rates, unitLabel);
    },

    bindTypeInfo(unitId, { id, vendor, device, name }, unitLabel) {
      const unit = String(unitId);
      kit.defineGroup(groupId(unit), { label: unitLabel });
      const info = { definition: id, vendor, device, name };
      kit.bindDevice(
        tail(`${unit}.typeInfo`),
        typeInfoType,
        { '@': { onGet: () => info } },
        { group: groupId(unit) },
      );
    },
  };
}
