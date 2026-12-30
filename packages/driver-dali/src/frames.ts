// Opcodes and bytes are recalled from IEC 62386-102, not checked against its text.
import { checkInteger } from './check-integer.js';
import { commandAddressByte } from './command-address-byte.js';
import type { DaliAddress, DaliFrame } from './frame-model.js';

function frame(addressByte: number, dataByte: number, sendTwice = false): DaliFrame {
  return { addressByte, dataByte, sendTwice };
}

function directArcPower(t: DaliAddress, level: number): DaliFrame {
  return frame(commandAddressByte(t) & 0xfe, level);
}

function command(t: DaliAddress, opcode: number): DaliFrame {
  return frame(commandAddressByte(t), opcode);
}

/** A configuration command, sent twice. */
function configuration(t: DaliAddress, opcode: number): DaliFrame {
  return frame(commandAddressByte(t), opcode, true);
}

function checkScene(scene: number): number {
  return checkInteger('scene', scene, 0, 15);
}

function checkGroup(group: number): number {
  return checkInteger('group', group, 0, 15);
}

function checkByte(byte: number): number {
  return checkInteger('byte', byte, 0, 255);
}

/** A short address as a data byte, `0AAAAAA1`. */
function shortAddressData(address: number): number {
  return commandAddressByte({ kind: 'short', address });
}

function initialiseData(scope: 'unaddressed' | 'all' | { readonly shortAddress: number }): number {
  if (scope === 'all') return 0x00;
  if (scope === 'unaddressed') return 0xff;
  return shortAddressData(scope.shortAddress);
}

/**
 * One constructor per command (18 §5.1). Each sets `sendTwice` itself; an argument out of range
 * throws.
 */
export const DaliFrames = {
  /** Direct arc power, level 1-254. Level 0 is `off`. */
  dapc(t: DaliAddress, level: number): DaliFrame {
    return directArcPower(t, checkInteger('level', level, 1, 254));
  },
  /** OFF at once; with `fade`, DAPC 0, which fades down first. */
  off(t: DaliAddress, opts?: { readonly fade?: boolean }): DaliFrame {
    return opts?.fade === true ? directArcPower(t, 0) : command(t, 0x00);
  },
  /** UP. */
  up(t: DaliAddress): DaliFrame {
    return command(t, 0x01);
  },
  /** DOWN. */
  down(t: DaliAddress): DaliFrame {
    return command(t, 0x02);
  },
  /** STEP UP. */
  stepUp(t: DaliAddress): DaliFrame {
    return command(t, 0x03);
  },
  /** STEP DOWN. */
  stepDown(t: DaliAddress): DaliFrame {
    return command(t, 0x04);
  },
  /** RECALL MAX LEVEL. */
  recallMaxLevel(t: DaliAddress): DaliFrame {
    return command(t, 0x05);
  },
  /** RECALL MIN LEVEL. */
  recallMinLevel(t: DaliAddress): DaliFrame {
    return command(t, 0x06);
  },
  /** ENABLE DAPC SEQUENCE: a 200 ms fade for the DAPC that follows. */
  enableDapcSequence(t: DaliAddress): DaliFrame {
    return command(t, 0x09);
  },
  /** GO TO SCENE, scene 0-15. */
  goToScene(t: DaliAddress, scene: number): DaliFrame {
    return command(t, 0x10 + checkScene(scene));
  },
  /** RESET. */
  reset(t: DaliAddress): DaliFrame {
    return configuration(t, 0x20);
  },
  /** STORE DTR AS FADE TIME. */
  storeDtrAsFadeTime(t: DaliAddress): DaliFrame {
    return configuration(t, 0x2e);
  },
  /** STORE DTR AS FADE RATE. */
  storeDtrAsFadeRate(t: DaliAddress): DaliFrame {
    return configuration(t, 0x2f);
  },
  /** STORE DTR AS MIN LEVEL. */
  storeDtrAsMinLevel(t: DaliAddress): DaliFrame {
    return configuration(t, 0x2b);
  },
  /** STORE DTR AS MAX LEVEL. */
  storeDtrAsMaxLevel(t: DaliAddress): DaliFrame {
    return configuration(t, 0x2a);
  },
  /** STORE DTR AS POWER ON LEVEL. */
  storeDtrAsPowerOnLevel(t: DaliAddress): DaliFrame {
    return configuration(t, 0x2d);
  },
  /** STORE DTR AS SYSTEM FAILURE LEVEL. */
  storeDtrAsSystemFailureLevel(t: DaliAddress): DaliFrame {
    return configuration(t, 0x2c);
  },
  /** STORE DTR AS SHORT ADDRESS. */
  storeDtrAsShortAddress(t: DaliAddress): DaliFrame {
    return configuration(t, 0x80);
  },
  /** STORE DTR AS SCENE, scene 0-15. */
  storeDtrAsScene(t: DaliAddress, scene: number): DaliFrame {
    return configuration(t, 0x40 + checkScene(scene));
  },
  /** REMOVE FROM SCENE, scene 0-15. */
  removeFromScene(t: DaliAddress, scene: number): DaliFrame {
    return configuration(t, 0x50 + checkScene(scene));
  },
  /** ADD TO GROUP, group 0-15. */
  addToGroup(t: DaliAddress, group: number): DaliFrame {
    return configuration(t, 0x60 + checkGroup(group));
  },
  /** REMOVE FROM GROUP, group 0-15. */
  removeFromGroup(t: DaliAddress, group: number): DaliFrame {
    return configuration(t, 0x70 + checkGroup(group));
  },
  /** Loads the DTR of every gear. */
  setDtr(value: number): DaliFrame {
    return frame(0xa3, checkByte(value));
  },
  /** INITIALISE. */
  initialise(scope: 'unaddressed' | 'all' | { readonly shortAddress: number }): DaliFrame {
    return frame(0xa5, initialiseData(scope), true);
  },
  /** RANDOMISE. */
  randomise(): DaliFrame {
    return frame(0xa7, 0x00, true);
  },
  /** COMPARE. */
  compare(): DaliFrame {
    return frame(0xa9, 0x00);
  },
  /** WITHDRAW. */
  withdraw(): DaliFrame {
    return frame(0xab, 0x00);
  },
  /** TERMINATE. */
  terminate(): DaliFrame {
    return frame(0xa1, 0x00);
  },
  /** SEARCHADDRH. */
  searchAddrH(byte: number): DaliFrame {
    return frame(0xb1, checkByte(byte));
  },
  /** SEARCHADDRM. */
  searchAddrM(byte: number): DaliFrame {
    return frame(0xb3, checkByte(byte));
  },
  /** SEARCHADDRL. */
  searchAddrL(byte: number): DaliFrame {
    return frame(0xb5, checkByte(byte));
  },
  /** PROGRAM SHORT ADDRESS, address 0-63. */
  programShortAddress(addr: number): DaliFrame {
    return frame(0xb7, shortAddressData(addr), true);
  },
  /** VERIFY SHORT ADDRESS, address 0-63. */
  verifyShortAddress(addr: number): DaliFrame {
    return frame(0xb9, shortAddressData(addr));
  },
  /** QUERY SHORT ADDRESS. */
  queryShortAddress(): DaliFrame {
    return frame(0xbb, 0x00);
  },
};
