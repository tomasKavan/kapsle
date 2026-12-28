import type { ResolvedFeature } from '@kapsle/hw-definitions';
import type { ModbusKindBinder, WireBindCtx } from '@kapsle/modbus-kit';
import type { CallOutcome, Plugin, Request } from '@kapsle/module-sdk';

import type { UnipiSectionWatchdog } from './device-types.js';

/** The coil of a method field, as the definition gives it. */
function coilOf(feature: ResolvedFeature, field: 'saveConfig' | 'reset'): number {
  const node = feature.channels[0]?.fields[field];
  if (node?.type !== 'method') {
    throw new Error(`unipi.sectionWatchdog: the definition gives no coil for \`${field}\``);
  }
  return node.write.addr;
}

async function forceCoil(
  ctx: WireBindCtx,
  address: number,
  { deadline }: Request,
): Promise<CallOutcome<void>> {
  const { tx, unitId } = ctx;
  return ctx.outcomeOf(await tx.writeSingleCoil({ unitId, address, value: true, deadline }));
}

/** The binder of `unipi.sectionWatchdog` (12 §8): its two methods; the generic walk serves the rest. */
export const unipiSectionWatchdogBinder: Plugin<
  ModbusKindBinder<UnipiSectionWatchdog['fields']>
> = () => ({
  kind: 'unipi.sectionWatchdog',
  bind: (ctx, feature) => {
    const saveConfig = coilOf(feature, 'saveConfig');
    const reset = coilOf(feature, 'reset');
    return {
      saveConfig: { onCall: (_args, req) => forceCoil(ctx, saveConfig, req) },
      reset: { onCall: (_args, req) => forceCoil(ctx, reset, req) },
    };
  },
});
