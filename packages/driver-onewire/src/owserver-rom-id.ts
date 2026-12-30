/** The ROM id of 16 §5 as `owserver` writes it: `28.67C6697351FF`. */
export function owserverRomId(romId: string): string {
  return `${romId.slice(0, 2)}.${romId.slice(2)}`;
}
