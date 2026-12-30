/** Group 2 of bus 0 on scripted gears, for the tests of this package; not exported. */
import type { DaliAddress, DaliFrame } from '../frame-model.js';
import { DaliFrames } from '../frames.js';
import { bodyOf, gearRig, type GearBus, type GearRig, type Outcome } from './gear-fixtures.js';

export const GROUP = 'bus.0.group.2';
export const G2: DaliAddress = { kind: 'group', group: 2 };

export const gearTail = (shortAddr: number): string => `bus.0.gear.${String(shortAddr)}`;

export const FAILED: Outcome = { ok: false, kind: 'unreachable', detail: 'line down' };

export const same = (a: DaliFrame, b: DaliFrame): boolean =>
  a.addressByte === b.addressByte && a.dataByte === b.dataByte;

/** The value the DTR held each time `store` was sent. */
export function stored(bus: GearBus, store: DaliFrame): readonly (number | undefined)[] {
  const values: (number | undefined)[] = [];
  let dtr: number | undefined;
  for (const frame of bus.frames()) {
    if (frame.addressByte === DaliFrames.setDtr(0).addressByte) dtr = frame.dataByte;
    if (same(frame, store)) values.push(dtr);
  }
  return values;
}

/** QUERY GROUPS 0-7 or 8-15, to any address. */
export const isGroupsQuery = ({ dataByte, sendTwice }: DaliFrame): boolean =>
  !sendTwice && (dataByte === 0xc0 || dataByte === 0xc1);

/** Saved gears 5 and 7 in group 2 and gear 6 in group 3; the frames of start-up are forgotten. */
export async function groupRig(): Promise<GearRig> {
  const setup = await gearRig({
    records: { 'bus.0.gear.5': {}, 'bus.0.gear.6': {}, 'bus.0.gear.7': {} },
    prepare: (bus) => {
      bus.gear(5, [2]);
      bus.gear(6, [3]);
      bus.gear(7, [2]);
    },
  });
  setup.bus.clear();
  return setup;
}

/** SET that must succeed. */
export async function set(
  { rig }: GearRig,
  name: string,
  value: Parameters<GearRig['rig']['set']>[1],
): Promise<void> {
  bodyOf(await rig.set(name, value));
  await rig.settle();
}
