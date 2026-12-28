import type { DaliAddress, DaliFrame } from './frame-model.js';
import { DaliFrames } from './frames.js';

/** A setting of a gear that `STORE DTR AS …` writes. */
export type GearSetting =
  'fadeTime' | 'fadeRate' | 'minLevel' | 'maxLevel' | 'powerOnLevel' | 'systemFailureLevel';

/** The store command of each setting. */
export const STORE_SETTING: Readonly<Record<GearSetting, (t: DaliAddress) => DaliFrame>> = {
  fadeTime: (t) => DaliFrames.storeDtrAsFadeTime(t),
  fadeRate: (t) => DaliFrames.storeDtrAsFadeRate(t),
  minLevel: (t) => DaliFrames.storeDtrAsMinLevel(t),
  maxLevel: (t) => DaliFrames.storeDtrAsMaxLevel(t),
  powerOnLevel: (t) => DaliFrames.storeDtrAsPowerOnLevel(t),
  systemFailureLevel: (t) => DaliFrames.storeDtrAsSystemFailureLevel(t),
};

/** The gears a frame names: one short address, or all. */
export type TappedTarget = number | 'all';

/** What a frame seen on the bus changes in the cache (18 §10). */
export type TappedChange =
  | { readonly kind: 'dtr'; readonly value: number }
  | { readonly kind: 'level'; readonly target: TappedTarget; readonly intensity: number }
  | { readonly kind: 'setting'; readonly target: TappedTarget; readonly setting: GearSetting };

const settings: readonly GearSetting[] = [
  'fadeTime',
  'fadeRate',
  'minLevel',
  'maxLevel',
  'powerOnLevel',
  'systemFailureLevel',
];

// The data byte of a store command does not depend on the address.
const settingByOpcode = new Map(
  settings.map((setting) => [STORE_SETTING[setting]({ kind: 'broadcast' }).dataByte, setting]),
);

/** `undefined` for a group address and for a special command. */
function targetOf(addressByte: number): TappedTarget | undefined {
  if ((addressByte | 0x01) === 0xff) return 'all';
  return (addressByte & 0x80) === 0 ? (addressByte >> 1) & 0x3f : undefined;
}

export function tappedChange({ addressByte, dataByte }: DaliFrame): TappedChange | undefined {
  if (addressByte === DaliFrames.setDtr(0).addressByte) return { kind: 'dtr', value: dataByte };
  const target = targetOf(addressByte);
  if (target === undefined) return undefined;
  // Direct arc power; 255 is MASK, which sets no level.
  if ((addressByte & 0x01) === 0) {
    return dataByte === 255 ? undefined : { kind: 'level', target, intensity: dataByte };
  }
  // OFF
  if (dataByte === 0x00) return { kind: 'level', target, intensity: 0 };
  const setting = settingByOpcode.get(dataByte);
  return setting === undefined ? undefined : { kind: 'setting', target, setting };
}
