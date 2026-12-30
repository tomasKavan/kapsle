/** `modbus-serial` ships no types for its CRC. */
declare module 'modbus-serial/utils/crc16.js' {
  export default function crc16(bytes: Buffer): number;
}
