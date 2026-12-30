// Which commands are sent twice (18 §5.1), for a frame that no constructor built.

/** INITIALISE, RANDOMISE and PROGRAM SHORT ADDRESS: the address bytes of these special commands. */
const SPECIAL_TWICE: readonly number[] = [0xa5, 0xa7, 0xb7];

/** A short or group address is below 0xA0, broadcast is 0xFC and up (IEC 62386-102). */
function isAddress(addressByte: number): boolean {
  return addressByte < 0xa0 || addressByte >= 0xfc;
}

/** The `sendTwice` of a received frame. */
export function isSentTwice(addressByte: number, dataByte: number): boolean {
  if (SPECIAL_TWICE.includes(addressByte)) return true;
  const isCommand = isAddress(addressByte) && (addressByte & 0x01) === 1;
  // The configuration commands, opcodes 0x20-0x80.
  return isCommand && dataByte >= 0x20 && dataByte <= 0x80;
}
