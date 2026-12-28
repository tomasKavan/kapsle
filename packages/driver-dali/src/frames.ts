import type { DaliAddress, DaliFrame } from './frame-model.js';
import { notImplemented } from './not-implemented.js';

/**
 * One constructor per command (18 §5.1). Each sets `sendTwice` itself; an argument out of range
 * throws.
 */
export const DaliFrames = {
  /** Direct arc power, level 1-254. Level 0 is `off`. */
  dapc(t: DaliAddress, level: number): DaliFrame {
    return notImplemented('DaliFrames.dapc', t, level);
  },
  /** OFF at once; with `fade`, DAPC 0, which fades down first. */
  off(t: DaliAddress, opts?: { readonly fade?: boolean }): DaliFrame {
    return notImplemented('DaliFrames.off', t, opts);
  },
  /** UP. */
  up(t: DaliAddress): DaliFrame {
    return notImplemented('DaliFrames.up', t);
  },
  /** DOWN. */
  down(t: DaliAddress): DaliFrame {
    return notImplemented('DaliFrames.down', t);
  },
  /** STEP UP. */
  stepUp(t: DaliAddress): DaliFrame {
    return notImplemented('DaliFrames.stepUp', t);
  },
  /** STEP DOWN. */
  stepDown(t: DaliAddress): DaliFrame {
    return notImplemented('DaliFrames.stepDown', t);
  },
  /** RECALL MAX LEVEL. */
  recallMaxLevel(t: DaliAddress): DaliFrame {
    return notImplemented('DaliFrames.recallMaxLevel', t);
  },
  /** RECALL MIN LEVEL. */
  recallMinLevel(t: DaliAddress): DaliFrame {
    return notImplemented('DaliFrames.recallMinLevel', t);
  },
  /** ENABLE DAPC SEQUENCE: a 200 ms fade for the DAPC that follows. */
  enableDapcSequence(t: DaliAddress): DaliFrame {
    return notImplemented('DaliFrames.enableDapcSequence', t);
  },
  /** GO TO SCENE, scene 0-15. */
  goToScene(t: DaliAddress, scene: number): DaliFrame {
    return notImplemented('DaliFrames.goToScene', t, scene);
  },
  /** RESET. */
  reset(t: DaliAddress): DaliFrame {
    return notImplemented('DaliFrames.reset', t);
  },
  /** STORE DTR AS FADE TIME. */
  storeDtrAsFadeTime(t: DaliAddress): DaliFrame {
    return notImplemented('DaliFrames.storeDtrAsFadeTime', t);
  },
  /** STORE DTR AS FADE RATE. */
  storeDtrAsFadeRate(t: DaliAddress): DaliFrame {
    return notImplemented('DaliFrames.storeDtrAsFadeRate', t);
  },
  /** STORE DTR AS MIN LEVEL. */
  storeDtrAsMinLevel(t: DaliAddress): DaliFrame {
    return notImplemented('DaliFrames.storeDtrAsMinLevel', t);
  },
  /** STORE DTR AS MAX LEVEL. */
  storeDtrAsMaxLevel(t: DaliAddress): DaliFrame {
    return notImplemented('DaliFrames.storeDtrAsMaxLevel', t);
  },
  /** STORE DTR AS POWER ON LEVEL. */
  storeDtrAsPowerOnLevel(t: DaliAddress): DaliFrame {
    return notImplemented('DaliFrames.storeDtrAsPowerOnLevel', t);
  },
  /** STORE DTR AS SYSTEM FAILURE LEVEL. */
  storeDtrAsSystemFailureLevel(t: DaliAddress): DaliFrame {
    return notImplemented('DaliFrames.storeDtrAsSystemFailureLevel', t);
  },
  /** STORE DTR AS SHORT ADDRESS. */
  storeDtrAsShortAddress(t: DaliAddress): DaliFrame {
    return notImplemented('DaliFrames.storeDtrAsShortAddress', t);
  },
  /** STORE DTR AS SCENE, scene 0-15. */
  storeDtrAsScene(t: DaliAddress, scene: number): DaliFrame {
    return notImplemented('DaliFrames.storeDtrAsScene', t, scene);
  },
  /** REMOVE FROM SCENE, scene 0-15. */
  removeFromScene(t: DaliAddress, scene: number): DaliFrame {
    return notImplemented('DaliFrames.removeFromScene', t, scene);
  },
  /** ADD TO GROUP, group 0-15. */
  addToGroup(t: DaliAddress, group: number): DaliFrame {
    return notImplemented('DaliFrames.addToGroup', t, group);
  },
  /** REMOVE FROM GROUP, group 0-15. */
  removeFromGroup(t: DaliAddress, group: number): DaliFrame {
    return notImplemented('DaliFrames.removeFromGroup', t, group);
  },
  /** Loads the DTR of every gear. */
  setDtr(value: number): DaliFrame {
    return notImplemented('DaliFrames.setDtr', value);
  },
  /** INITIALISE. */
  initialise(scope: 'unaddressed' | 'all' | { readonly shortAddress: number }): DaliFrame {
    return notImplemented('DaliFrames.initialise', scope);
  },
  /** RANDOMISE. */
  randomise(): DaliFrame {
    return notImplemented('DaliFrames.randomise');
  },
  /** COMPARE. */
  compare(): DaliFrame {
    return notImplemented('DaliFrames.compare');
  },
  /** WITHDRAW. */
  withdraw(): DaliFrame {
    return notImplemented('DaliFrames.withdraw');
  },
  /** TERMINATE. */
  terminate(): DaliFrame {
    return notImplemented('DaliFrames.terminate');
  },
  /** SEARCHADDRH. */
  searchAddrH(byte: number): DaliFrame {
    return notImplemented('DaliFrames.searchAddrH', byte);
  },
  /** SEARCHADDRM. */
  searchAddrM(byte: number): DaliFrame {
    return notImplemented('DaliFrames.searchAddrM', byte);
  },
  /** SEARCHADDRL. */
  searchAddrL(byte: number): DaliFrame {
    return notImplemented('DaliFrames.searchAddrL', byte);
  },
  /** PROGRAM SHORT ADDRESS, address 0-63. */
  programShortAddress(addr: number): DaliFrame {
    return notImplemented('DaliFrames.programShortAddress', addr);
  },
  /** VERIFY SHORT ADDRESS, address 0-63. */
  verifyShortAddress(addr: number): DaliFrame {
    return notImplemented('DaliFrames.verifyShortAddress', addr);
  },
  /** QUERY SHORT ADDRESS. */
  queryShortAddress(): DaliFrame {
    return notImplemented('DaliFrames.queryShortAddress');
  },
};
