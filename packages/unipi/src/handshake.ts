import type { Census, UnresolvedDefinition } from '@kapsle/hw-definitions';
import type { HandshakeFn, HandshakeResult, ModbusHandshake } from '@kapsle/modbus-kit';
import type { Plugin } from '@kapsle/module-sdk';

/** The identification block of a board: holding 1000–1009. */
const BLOCK = { address: 1000, count: 10 };

const run: HandshakeFn = async (tx, unitId, def) => {
  const read = await tx.readHoldingRegisters({ unitId, ...BLOCK });
  if (!read.ok) {
    if (read.kind !== 'domain-error') {
      return { ok: false, reason: read.kind, detail: read.detail };
    }
    // The board answered, with an exception: none of the reasons names that.
    return { ok: false, detail: `${read.domainErrorKind}: ${read.detail}` };
  }
  return check(read.result, def);
};

/** Firmware floor first, then `hardwareId` where known, else `census` (12 §10). */
function check(words: readonly number[], def: UnresolvedDefinition): HandshakeResult {
  const [firmware = 0, ios = 0, peripherals = 0, , hardwareId = 0] = words;
  const { identifies, census } = def;

  if (identifies.minFirmware !== undefined && firmware < identifies.minFirmware) {
    return refused('firmware-below-floor', firmware, identifies.minFirmware);
  }
  if (identifies.hardwareId !== undefined) {
    return hardwareId === identifies.hardwareId
      ? { ok: true }
      : refused('hardware-id-mismatch', hardwareId, identifies.hardwareId);
  }
  return census === undefined ? { ok: true } : checkCensus(ios, peripherals, census);
}

/** A count the census leaves out is 0. */
function checkCensus(
  ios: number,
  peripherals: number,
  { di = 0, do: dout = 0, ro = 0, ai = 0, ao = 0 }: Census,
): HandshakeResult {
  // 1001: DI in the low byte, DO and RO together in the high byte.
  // 1002: AO in bits 4–7, AI in bits 8–15.
  const found = [ios & 0xff, ios >> 8, peripherals >> 8, (peripherals >> 4) & 0xf];
  const wanted = [di, dout + ro, ai, ao];
  return found.every((count, i) => count === wanted[i])
    ? { ok: true }
    : refused('census-mismatch', `DI, DO+RO, AI, AO ${found.join()}`, wanted.join());
}

function refused(
  reason: NonNullable<HandshakeResult['reason']>,
  found: number | string,
  wanted: number | string,
): HandshakeResult {
  return { ok: false, reason, detail: `found ${String(found)}, wanted ${String(wanted)}` };
}

/** `unipi.handshake` (12 §10): is the board at this unit the one the definition describes. */
export const unipiHandshake: Plugin<ModbusHandshake> = () => ({
  name: 'unipi.handshake',
  run,
});
