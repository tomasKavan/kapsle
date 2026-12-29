import { driverKit, type DriverKit } from '@kapsle/driver-kit';
import type { ChipDefinition } from '@kapsle/hw-definitions';
import {
  groupId,
  kvClient,
  millis,
  reservedTails,
  scheduleRepeating,
  tail,
  type CallOutcome,
  type InstanceContext,
  type ModuleInstance,
  type RepeatingTask,
  type Request,
  type ValueSchema,
} from '@kapsle/module-sdk';

import { AdoptedDevices } from './adopted-devices.js';
import type {
  AdoptedOnewireDevice,
  OnewireRemoveArgs,
  OnewireStoreArgs,
} from './adopted-onewire-device.js';
import { AdoptedRecords } from './adopted-records.js';
import type { DiscoverDevice } from './discover-device.js';
import { isFeatureEnabled } from './is-feature-enabled.js';
import { loadChipCatalog, type ChipCatalog } from './load-chip-catalog.js';
import { netOwserverClient } from './net-owserver-client.js';
import type { OnewireCandidate } from './onewire-candidate.js';
import type { OnewireConfig } from './onewire-config.js';
import type { OnewireDeps } from './onewire-deps.js';
import { OnewireHealth } from './onewire-health.js';
import type { OwserverClient } from './owserver-client.js';
import { readAutogen } from './read-autogen.js';
import type { RemoveDevice } from './remove-device.js';
import { ScanLoop } from './scan-loop.js';
import type { StoreDevice } from './store-device.js';
import { withMember } from './with-member.js';

/** 16 §5. */
const DISCOVERY_INTERVAL_MS = 60_000;
/** 16 §7. */
const SCAN_INTERVAL_MS = 60_000;
/** For a request to the real `owserver` without a `timeoutMs`; the design names no value. */
const TIMEOUT_MS = 5_000;

type Scan = { readonly ok: true } | { readonly ok: false; readonly detail: string };

/** One `onewire` driver instance. */
export class OnewireDriver implements ModuleInstance<OnewireConfig> {
  readonly #ctx: InstanceContext;
  readonly #deps: OnewireDeps;
  readonly #kit: DriverKit;
  readonly #health: OnewireHealth;
  readonly #adopted: AdoptedDevices;
  /** The last `store` or `remove`; one change at a time, or a merge could lose one. */
  #changes: Promise<unknown> = Promise.resolve();
  #catalog: ChipCatalog = new Map();
  #client: OwserverClient | undefined;
  #endpoint = '';
  #interval = DISCOVERY_INTERVAL_MS;
  #scanInterval = SCAN_INTERVAL_MS;
  #timeout = TIMEOUT_MS;
  #loop: ScanLoop | undefined;
  /** The ROM ids of the last scan, as 16 §5 writes them. */
  #present: readonly string[] = [];
  #discovery: RepeatingTask | undefined;
  /** Scans are numbered, so that a slow one never replaces the answer of a later one. */
  #asked = 0;
  #answered = 0;
  #stopped = false;

  constructor(ctx: InstanceContext, deps: OnewireDeps) {
    this.#ctx = ctx;
    this.#deps = deps;
    this.#health = new OnewireHealth(ctx);
    // driver-kit has no `$health`: its request handler is put behind ours (05 §3).
    const messaging = withMember(ctx.messaging, 'onRequest', (handler) => {
      ctx.messaging.onRequest((req) => {
        const at: string = req.address;
        return req.method === 'GET' && at === reservedTails.health
          ? Promise.resolve(this.#health.answer(req))
          : handler(req);
      });
    });
    this.#kit = driverKit.create(withMember(ctx, 'messaging', messaging));
    const records = new AdoptedRecords(kvClient(ctx.messaging), ctx.log);
    this.#adopted = new AdoptedDevices(this.#kit, records, ctx.log);
  }

  async configure(config: OnewireConfig): Promise<void> {
    const { host, port } =
      config.source === 'manual' ? config.transport : await readAutogen(this.#ctx.configDir);
    this.#catalog = await loadChipCatalog(this.#ctx);
    await this.#adopted.load(this.#catalog);
    const given = config.source === 'manual' ? config.transport.timeoutMs : undefined;
    this.#timeout = given ?? TIMEOUT_MS;
    this.#scanInterval = config.scan?.intervalMs ?? SCAN_INTERVAL_MS;
    const real = (t: { readonly host: string; readonly port: number }): OwserverClient =>
      netOwserverClient(t, { clock: this.#ctx.clock, timeoutMs: millis(this.#timeout) });
    this.#interval = config.discovery?.intervalMs ?? DISCOVERY_INTERVAL_MS;
    this.#endpoint = `${host}:${String(port)}`;
    this.#client = (this.#deps.owserver ?? real)({ host, port });
  }

  async start(): Promise<void> {
    const group = groupId('driver');
    // Shown last (09 §3.8).
    this.#kit.defineGroup(group, { label: { en: 'Driver' }, order: Number.MAX_SAFE_INTEGER });

    const discoverType = await this.#kit.resolveDeviceKind<DiscoverDevice>('onewire.discover');
    const discover = this.#kit.bindDevice(tail('discover'), discoverType, { '@': {} }, { group })
      .fields['@'];
    if (discover === undefined) throw new Error('discover is not bound');
    this.#kit.onCall(discover, () => this.#discover());

    const storeType = await this.#kit.resolveDeviceKind<StoreDevice>('onewire.store');
    const store = this.#kit.bindDevice(tail('store'), storeType, { '@': {} }, { group }).fields[
      '@'
    ];
    if (store === undefined) throw new Error('store is not bound');
    this.#kit.onCall(store, (args: OnewireStoreArgs, req) =>
      this.#inTurn(() => this.#store(args, storeType.fields['@'].argsSchema, req)),
    );

    const removeType = await this.#kit.resolveDeviceKind<RemoveDevice>('onewire.remove');
    const remove = this.#kit.bindDevice(tail('remove'), removeType, { '@': {} }, { group }).fields[
      '@'
    ];
    if (remove === undefined) throw new Error('remove is not bound');
    this.#kit.onCall(remove, (args: OnewireRemoveArgs, req) =>
      this.#inTurn(() => this.#remove(args, removeType.fields['@'].argsSchema, req)),
    );

    await this.#adopted.bindAll();

    this.#kit.registerRefType('onewire.candidate', {
      list: (filter) =>
        Promise.resolve(
          this.#candidates()
            .filter(
              ({ definition, adopted }) =>
                !(wants(filter, 'resolved') && definition === undefined) &&
                !(wants(filter, 'adopted') && !adopted),
            )
            .map(({ romId, definition }) => ({
              id: romId,
              label: { en: definition === undefined ? romId : `${definition.name} · ${romId}` },
            })),
        ),
    });
    this.#kit.attach();

    if (this.#client === undefined) throw new Error('started before configure');
    this.#loop = new ScanLoop(this.#ctx, {
      client: this.#client,
      adopted: this.#adopted,
      intervalMs: millis(this.#scanInterval),
      timeoutMs: millis(this.#timeout),
    });
    this.#loop.start();

    this.#discovery = scheduleRepeating(
      this.#ctx.clock,
      millis(this.#interval),
      'skip',
      async () => {
        await this.#scan();
      },
    );
    // Not awaited: the start does not wait for a peer.
    void this.#scan();
  }

  drain(): Promise<void> {
    this.#stopped = true;
    this.#discovery?.stop();
    this.#loop?.stop();
    return Promise.resolve();
  }

  async stop(): Promise<void> {
    await this.drain();
    this.#client?.close();
  }

  /** Asks `owserver` what is on the bus. Never rejects. */
  async #scan(): Promise<Scan> {
    const client = this.#client;
    if (client === undefined) return { ok: false, detail: 'the driver is not configured' };
    this.#asked += 1;
    const number = this.#asked;
    let found: readonly string[];
    try {
      found = await client.dir();
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      const detail = `owserver at ${this.#endpoint} does not answer: ${why}`;
      if (this.#isNewest(number)) this.#health.update(detail);
      return { ok: false, detail };
    }
    if (this.#isNewest(number)) {
      this.#present = found.map((id) => id.replace('.', ''));
      this.#health.update(undefined);
    }
    return { ok: true };
  }

  #isNewest(scan: number): boolean {
    if (this.#stopped || scan < this.#answered) return false;
    this.#answered = scan;
    return true;
  }

  async #discover(): Promise<CallOutcome<readonly OnewireCandidate[]>> {
    const scan = await this.#scan();
    if (!scan.ok) return { ok: false, kind: 'unreachable', detail: scan.detail };
    return { ok: true, result: this.#candidates() };
  }

  async #store(
    { romId, ...given }: OnewireStoreArgs,
    schema: ValueSchema | undefined,
    req: Request,
  ): Promise<CallOutcome<void>> {
    await this.#refuseUnknownRefs(schema, req);
    const chip = this.#catalog.get(romId.slice(0, 2));
    // `checkRefs` let only a resolved candidate through.
    if (chip === undefined) throw new Error(`no chip definition of ${romId}`);
    const attributes = new Set(chip.features.map(({ attribute }) => attribute));
    for (const [attribute, { scanFactor }] of Object.entries(given.endpoints ?? {})) {
      if (!attributes.has(attribute)) {
        throw new driverKit.RejectedPayload(`endpoints: ${chip.id} has no ${attribute}`);
      }
      // A method's args are checked without limits (06 §5.1).
      if (scanFactor !== undefined && scanFactor < 1) {
        throw new driverKit.RejectedPayload(`endpoints.${attribute}.scanFactor: at least 1`);
      }
    }
    await this.#adopted.store(romId, chip, given);
    return { ok: true, result: undefined };
  }

  async #remove(
    { romId }: OnewireRemoveArgs,
    schema: ValueSchema | undefined,
    req: Request,
  ): Promise<CallOutcome<void>> {
    await this.#refuseUnknownRefs(schema, req);
    await this.#adopted.remove(romId);
    return { ok: true, result: undefined };
  }

  /** `bad-payload` for a ref that names no candidate (09 §3.13); driver-kit leaves it to us. */
  async #refuseUnknownRefs(schema: ValueSchema | undefined, { payload }: Request): Promise<void> {
    if (schema === undefined || payload === undefined) throw new Error('a method without args');
    const failures = await this.#kit.checkRefs(schema, payload);
    if (failures.length === 0) return;
    const detail = failures.map((each) => `${each.path.join('.')}: ${each.detail}`).join('; ');
    throw new driverKit.RejectedPayload(detail);
  }

  #inTurn<T>(change: () => Promise<T>): Promise<T> {
    const done = this.#changes.then(change);
    this.#changes = done.catch(() => undefined);
    return done;
  }

  /** What the last scan saw, and every adopted device (16 §5.1). */
  #candidates(): readonly OnewireCandidate[] {
    const present = new Set(this.#present);
    return [...new Set([...present, ...this.#adopted.romIds()])].map((romId) => {
      const familyCode = romId.slice(0, 2);
      const chip = this.#catalog.get(familyCode);
      const record = this.#adopted.record(romId);
      return {
        romId,
        familyCode,
        present: present.has(romId),
        adopted: record !== undefined,
        ...(chip === undefined ? {} : { definition: describeChip(chip, record) }),
      };
    });
  }
}

function describeChip(
  { id, name, features }: ChipDefinition,
  record: AdoptedOnewireDevice | undefined,
): OnewireCandidate['definition'] {
  return {
    id,
    name,
    features: features.map((feature) => ({
      attribute: feature.attribute,
      kind: feature.kind,
      enabled: isFeatureEnabled(record, feature),
    })),
  };
}

/** Whether a `$refs` filter sets `key` (16 §5.1). */
function wants(filter: unknown, key: 'resolved' | 'adopted'): boolean {
  return typeof filter === 'object' && filter !== null && Reflect.get(filter, key) === true;
}
