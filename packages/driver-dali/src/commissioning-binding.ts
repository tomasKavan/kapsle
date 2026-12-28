import { driverKit, type DriverKit } from '@kapsle/driver-kit';
import { groupId, tail, type InstanceContext } from '@kapsle/module-sdk';

import { Commissioner } from './commissioner.js';
import type { DaliBus } from './dali-bus.js';
import { DALI_COMMISSIONING } from './dali-commissioning.js';
import type { GearRecords } from './gear-records.js';
import { inTurn } from './in-turn.js';

interface GearArgs {
  readonly busIndex: number;
  readonly shortAddr: number;
}

interface AddressArgs {
  readonly busIndex: number;
  readonly addr: number;
}

const done = { ok: true as const, result: undefined };

/** Binds the `commissioning` tail (18 §11). */
export function bindCommissioning(
  kit: DriverKit,
  buses: ReadonlyMap<number, DaliBus>,
  records: GearRecords,
  { clock, log }: Pick<InstanceContext, 'clock' | 'log'>,
): void {
  const group = groupId('driver');
  // Shown last (09 §3.8).
  kit.defineGroup(group, { label: { en: 'Driver' }, order: Number.MAX_SAFE_INTEGER });

  const commissioners = new Map(
    [...buses].map(([index, bus]) => [index, new Commissioner(bus, clock)]),
  );
  const onBus = <T>(perBus: ReadonlyMap<number, T>, busIndex: number): T => {
    const found = perBus.get(busIndex);
    if (found === undefined) throw new driverKit.RejectedPayload(`no bus ${String(busIndex)}`);
    return found;
  };
  // The limits of method arguments are advisory (06 §5.1).
  const checkShortAddr = (shortAddr: number): void => {
    if (shortAddr > 63) {
      throw new driverKit.RejectedPayload(`no short address ${String(shortAddr)}`);
    }
  };
  const busOf = ({ busIndex, shortAddr }: GearArgs): DaliBus => {
    checkShortAddr(shortAddr);
    return onBus(buses, busIndex);
  };
  // One change at a time: two calls for one gear must not bind it twice.
  const changeInTurn = inTurn();

  kit.bindDevice(
    tail('commissioning'),
    DALI_COMMISSIONING,
    {
      discoverNextDevice: {
        onCall: async ({ busIndex }: { readonly busIndex: number }) =>
          onBus(commissioners, busIndex).discoverNextDevice(),
      },
      setShortAddress: {
        onCall: async ({ busIndex, addr }: AddressArgs) => {
          checkShortAddr(addr);
          return onBus(commissioners, busIndex).setShortAddress(addr);
        },
      },
      freeShortAddress: {
        onCall: async ({ busIndex, addr }: AddressArgs) => {
          checkShortAddr(addr);
          return onBus(commissioners, busIndex).freeShortAddress(addr);
        },
      },
      freeAllShortAddresses: {
        onCall: async ({ busIndex }: { readonly busIndex: number }) =>
          onBus(commissioners, busIndex).freeAllShortAddresses(),
      },
      saveDevice: {
        onCall: async (args: GearArgs & { readonly label: string | undefined }) => {
          const bus = busOf(args);
          await changeInTurn(async () => {
            const record = await records.save(args);
            const added = bus.saveGear(kit, args.shortAddr, record);
            // Not awaited: a gear without power can be saved (18 §11).
            added?.readGroups('poll').catch((error: unknown) => {
              log.error('the groups of a new gear were not read', error);
            });
          });
          return done;
        },
      },
      removeGear: {
        onCall: async (args: GearArgs) => {
          const bus = busOf(args);
          await changeInTurn(async () => {
            await records.delete(args.busIndex, args.shortAddr);
            bus.removeGear(kit, args.shortAddr);
          });
          return done;
        },
      },
    },
    { group },
  );
}
