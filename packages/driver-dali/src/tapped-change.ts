import type { DaliAddress, DaliFrame } from './frame-model.js';
import { DaliFrames } from './frames.js';
import type { GroupChange } from './group-change.js';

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

/** What a frame seen on the bus changes in the cache (18 §10). */
export type TappedChange =
  | { readonly kind: 'dtr'; readonly value: number }
  | { readonly kind: 'level'; readonly target: DaliAddress; readonly intensity: number }
  | { readonly kind: 'setting'; readonly target: DaliAddress; readonly setting: GearSetting }
  | ({ readonly kind: 'group'; readonly target: DaliAddress } & GroupChange);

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

// The group number is the low four bits of the opcode.
const ADD_TO_GROUP = DaliFrames.addToGroup({ kind: 'broadcast' }, 0).dataByte;
const REMOVE_FROM_GROUP = DaliFrames.removeFromGroup({ kind: 'broadcast' }, 0).dataByte;

/** `undefined` for a special command. */
function targetOf(addressByte: number): DaliAddress | undefined {
  if ((addressByte | 0x01) === 0xff) return { kind: 'broadcast' };
  if ((addressByte & 0x80) === 0) return { kind: 'short', address: (addressByte >> 1) & 0x3f };
  // 100GGGGS
  if ((addressByte & 0xe0) === 0x80) return { kind: 'group', group: (addressByte >> 1) & 0x0f };
  return undefined;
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
  const opcode = dataByte & 0xf0;
  if (opcode === ADD_TO_GROUP || opcode === REMOVE_FROM_GROUP) {
    return { kind: 'group', target, group: dataByte & 0x0f, member: opcode === ADD_TO_GROUP };
  }
  const setting = settingByOpcode.get(dataByte);
  return setting === undefined ? undefined : { kind: 'setting', target, setting };
}
