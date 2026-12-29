import type { DriverKit } from '@kapsle/driver-kit';
import type { ChipDefinition } from '@kapsle/hw-definitions';
import { groupId, tail, type GroupId, type Logger, type Tail } from '@kapsle/module-sdk';

import type { AdoptedOnewireDevice } from './adopted-onewire-device.js';
import type { AdoptedRecords } from './adopted-records.js';
import { isFeatureEnabled } from './is-feature-enabled.js';
import type { ChipCatalog } from './load-chip-catalog.js';
import { mergeAdoptedDevice } from './merge-adopted-device.js';
import { ScannedDevice } from './scanned-device.js';
import { ScannedEndpoint } from './scanned-endpoint.js';

type Feature = ChipDefinition['features'][number];
type DeviceKind = Awaited<ReturnType<DriverKit['resolveDeviceKind']>>;

/** A feature of a chip with the `DeviceType` it is bound as. */
interface Typed {
  readonly feature: Feature;
  readonly type: DeviceKind;
}

/** What is bound of one adopted device. */
interface Bound {
  /** The label of its group. */
  readonly label: string;
  readonly device: ScannedDevice;
}

/** The adopted devices of one instance: their records, groups and endpoints (16 §5, §6). */
export class AdoptedDevices {
  readonly #kit: DriverKit;
  readonly #records: AdoptedRecords;
  readonly #adopted = new Map<string, AdoptedOnewireDevice>();
  readonly #bound = new Map<string, Bound>();
  readonly #log: Logger;
  #catalog: ChipCatalog = new Map();

  constructor(kit: DriverKit, records: AdoptedRecords, log: Logger) {
    this.#log = log;
    this.#kit = kit;
    this.#records = records;
  }

  /** Reads the records; binds nothing yet. */
  async load(catalog: ChipCatalog): Promise<void> {
    this.#catalog = catalog;
    for (const [romId, record] of await this.#records.list()) this.#adopted.set(romId, record);
  }

  /** Binds every record that has a definition; the others are kept. */
  async bindAll(): Promise<void> {
    for (const [romId, record] of this.#adopted) {
      const chip = this.#catalog.get(romId.slice(0, 2));
      if (chip !== undefined) this.#apply(romId, chip, record, await this.#types(chip));
    }
  }

  romIds(): readonly string[] {
    return [...this.#adopted.keys()];
  }

  record(romId: string): AdoptedOnewireDevice | undefined {
    return this.#adopted.get(romId);
  }

  /** The bound devices, as the scan loop reads them. */
  scanned(): readonly ScannedDevice[] {
    return [...this.#bound.values()].map(({ device }) => device);
  }

  /** Adopts `romId` or merges into its record, then binds what is now enabled. */
  async store(romId: string, chip: ChipDefinition, given: AdoptedOnewireDevice): Promise<void> {
    const record = mergeAdoptedDevice(this.#adopted.get(romId), given);
    // Resolved before the write, so that nothing is stored that cannot be bound.
    const types = await this.#types(chip);
    await this.#records.set(romId, record);
    this.#adopted.set(romId, record);
    this.#apply(romId, chip, record, types);
  }

  async remove(romId: string): Promise<void> {
    await this.#records.delete(romId);
    this.#adopted.delete(romId);
    const bound = this.#bound.get(romId);
    if (bound === undefined) return;
    for (const { endpoint } of bound.device.endpoints.values()) {
      this.#kit.unbindDevice(endpoint.tail);
    }
    // A scan in progress sees that they are gone.
    bound.device.endpoints.clear();
    this.#kit.removeGroup(groupId(romId));
    this.#bound.delete(romId);
  }

  #types(chip: ChipDefinition): Promise<readonly Typed[]> {
    return Promise.all(
      chip.features.map(async (feature) => ({
        feature,
        type: await this.#kit.resolveDeviceKind(feature.kind),
      })),
    );
  }

  /** Brings the group and the endpoints of one device to what `record` says. */
  #apply(
    romId: string,
    chip: ChipDefinition,
    record: AdoptedOnewireDevice,
    types: readonly Typed[],
  ): void {
    const group = groupId(romId);
    const label = record.label ?? `${chip.device.toUpperCase()} · ${romId}`;
    const before = this.#bound.get(romId);
    const device = before?.device ?? new ScannedDevice(romId, this.#kit, this.#log);
    if (before?.label !== label) {
      this.#kit.defineGroup(group, { label: { en: label } });
      this.#bound.set(romId, { label, device });
    }
    for (const { feature, type } of types) {
      const { attribute } = feature;
      const endpoint = device.endpoints.get(attribute)?.endpoint;
      const enabled = isFeatureEnabled(record, feature);
      if (!enabled && endpoint !== undefined) {
        this.#kit.unbindDevice(endpoint.tail);
        device.endpoints.delete(attribute);
      }
      if (enabled && endpoint === undefined) {
        const at = chip.features.length === 1 ? tail(romId) : tail(romId, attribute);
        device.add(attribute, this.#bind(device, at, type, group));
      }
    }
  }

  #bind(device: ScannedDevice, at: Tail, type: DeviceKind, group: GroupId): ScannedEndpoint {
    const endpoint = this.#kit.bindDevice(at, type, { '@': {} }, { group }).fields['@'];
    if (endpoint === undefined) throw new Error(`${at} is not bound`);
    const scanned = new ScannedEndpoint(endpoint);
    this.#kit.onGet(endpoint, () => device.answer(scanned));
    return scanned;
  }
}
