import { driverKit, type DriverKit } from '@kapsle/driver-kit';
import { groupId, tail, type Logger } from '@kapsle/module-sdk';

import type { DaliBus } from './dali-bus.js';
import { DALI_COMMISSIONING } from './dali-commissioning.js';
import type { GearRecords } from './gear-records.js';

interface GearArgs {
  readonly busIndex: number;
  readonly shortAddr: number;
}

const done = { ok: true as const, result: undefined };

const notImplemented = (name: string) => (): never => {
  throw new Error(`NotImplemented: ${name}`);
};

/** Binds the `commissioning` tail (18 §11). */
export function bindCommissioning(
  kit: DriverKit,
  buses: ReadonlyMap<number, DaliBus>,
  records: GearRecords,
  log: Logger,
): void {
  const group = groupId('driver');
  // Shown last (09 §3.8).
  kit.defineGroup(group, { label: { en: 'Driver' }, order: Number.MAX_SAFE_INTEGER });

  const busOf = ({ busIndex, shortAddr }: GearArgs): DaliBus => {
    // The limits of method arguments are advisory (06 §5.1).
    if (shortAddr > 63) {
      throw new driverKit.RejectedPayload(`no short address ${String(shortAddr)}`);
    }
    const bus = buses.get(busIndex);
    if (bus === undefined) throw new driverKit.RejectedPayload(`no bus ${String(busIndex)}`);
    return bus;
  };
  // One change at a time: two calls for one gear must not bind it twice.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = (change: () => Promise<void>): Promise<typeof done> => {
    const next = last.then(change).then(() => done);
    // The caller of the failed change gets its error; the next one runs all the same.
    last = next.catch(() => undefined);
    return next;
  };

  kit.bindDevice(
    tail('commissioning'),
    DALI_COMMISSIONING,
    {
      discoverNextDevice: { onCall: notImplemented('discoverNextDevice') },
      setShortAddress: { onCall: notImplemented('setShortAddress') },
      freeShortAddress: { onCall: notImplemented('freeShortAddress') },
      freeAllShortAddresses: { onCall: notImplemented('freeAllShortAddresses') },
      saveDevice: {
        onCall: async (args: GearArgs & { readonly label: string | undefined }) => {
          const bus = busOf(args);
          return inTurn(async () => {
            const record = await records.save(args);
            const added = bus.saveGear(kit, args.shortAddr, record);
            // Not awaited: a gear without power can be saved (18 §11).
            added?.readGroups('poll').catch((error: unknown) => {
              log.error('the groups of a new gear were not read', error);
            });
          });
        },
      },
      removeGear: {
        onCall: async (args: GearArgs) => {
          const bus = busOf(args);
          return inTurn(async () => {
            await records.delete(args.busIndex, args.shortAddr);
            bus.removeGear(kit, args.shortAddr);
          });
        },
      },
    },
    { group },
  );
}
