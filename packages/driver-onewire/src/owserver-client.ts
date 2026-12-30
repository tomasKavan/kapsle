/** All the driver asks of `owserver` (16 §10.1). ROM ids are in its form: `28.67C6697351FF`. */
export interface OwserverClient {
  /** Every ROM id on the bus. */
  dir(): Promise<readonly string[]>;
  /** One attribute, already decoded by `owserver`. */
  read(romId: string, attribute: string): Promise<number | string>;
  close(): void;
}
