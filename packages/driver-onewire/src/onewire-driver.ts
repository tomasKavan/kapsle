import { driverKit, type DriverKit } from '@kapsle/driver-kit';
import type { ChipDefinition } from '@kapsle/hw-definitions';
import {
  millis,
  reservedTails,
  scheduleRepeating,
  tail,
  type CallOutcome,
  type InstanceContext,
  type ModuleInstance,
  type RepeatingTask,
} from '@kapsle/module-sdk';

import type { OnewireRemoveArgs, OnewireStoreArgs } from './adopted-onewire-device.js';
import type { DiscoverDevice } from './discover-device.js';
import { loadChipCatalog, type ChipCatalog } from './load-chip-catalog.js';
import { netOwserverClient } from './net-owserver-client.js';
import type { OnewireCandidate } from './onewire-candidate.js';
import type { OnewireConfig } from './onewire-config.js';
import type { OnewireDeps } from './onewire-deps.js';
import { OnewireHealth } from './onewire-health.js';
import type { OwserverClient } from './owserver-client.js';
import { readAutogen } from './read-autogen.js';
import type { RemoveDevice } from './remove-device.js';
import type { StoreDevice } from './store-device.js';
import { withMember } from './with-member.js';

/** 16 §5. */
const DISCOVERY_INTERVAL_MS = 60_000;
/** For a request to the real `owserver` without a `timeoutMs`; the design names no value. */
const TIMEOUT_MS = 5_000;

type Scan = { readonly ok: true } | { readonly ok: false; readonly detail: string };

/** One `onewire` driver instance. */
export class OnewireDriver implements ModuleInstance<OnewireConfig> {
  readonly #ctx: InstanceContext;
  readonly #deps: OnewireDeps;
  readonly #kit: DriverKit;
  readonly #health: OnewireHealth;
  #catalog: ChipCatalog = new Map();
  #client: OwserverClient | undefined;
  #endpoint = '';
  #interval = DISCOVERY_INTERVAL_MS;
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
  }

  async configure(config: OnewireConfig): Promise<void> {
    const { host, port } =
      config.source === 'manual' ? config.transport : await readAutogen(this.#ctx.configDir);
    this.#catalog = await loadChipCatalog(this.#ctx);
    const given = config.source === 'manual' ? config.transport.timeoutMs : undefined;
    const real = (t: { readonly host: string; readonly port: number }): OwserverClient =>
      netOwserverClient(t, { clock: this.#ctx.clock, timeoutMs: millis(given ?? TIMEOUT_MS) });
    this.#interval = config.discovery?.intervalMs ?? DISCOVERY_INTERVAL_MS;
    this.#endpoint = `${host}:${String(port)}`;
    this.#client = (this.#deps.owserver ?? real)({ host, port });
  }

  async start(): Promise<void> {
    const type = await this.#kit.resolveDeviceKind<DiscoverDevice>('onewire.discover');
    const method = this.#kit.bindDevice(tail('discover'), type, { '@': {} }).fields['@'];
    if (method === undefined) throw new Error('discover is not bound');
    this.#kit.onCall(method, () => this.#discover());

    const storeType = await this.#kit.resolveDeviceKind<StoreDevice>('onewire.store');
    const store = this.#kit.bindDevice(tail('store'), storeType, { '@': {} }).fields['@'];
    if (store === undefined) throw new Error('store is not bound');
    this.#kit.onCall(store, (args: OnewireStoreArgs) => this.#store(args));

    const removeType = await this.#kit.resolveDeviceKind<RemoveDevice>('onewire.remove');
    const remove = this.#kit.bindDevice(tail('remove'), removeType, { '@': {} }).fields['@'];
    if (remove === undefined) throw new Error('remove is not bound');
    this.#kit.onCall(remove, (args: OnewireRemoveArgs) => this.#remove(args));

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

  #store({ romId }: OnewireStoreArgs): Promise<CallOutcome<void>> {
    return Promise.reject(new Error(`NotImplemented: store ${romId}`));
  }

  #remove({ romId }: OnewireRemoveArgs): Promise<CallOutcome<void>> {
    return Promise.reject(new Error(`NotImplemented: remove ${romId}`));
  }

  #candidates(): readonly OnewireCandidate[] {
    return this.#present.map((romId) => {
      const familyCode = romId.slice(0, 2);
      const chip = this.#catalog.get(familyCode);
      return {
        romId,
        familyCode,
        present: true,
        adopted: false,
        ...(chip === undefined ? {} : { definition: describeChip(chip) }),
      };
    });
  }
}

function describeChip({ id, name, features }: ChipDefinition): OnewireCandidate['definition'] {
  return {
    id,
    name,
    features: features.map(({ attribute, kind, disabled }) => ({
      attribute,
      kind,
      enabled: !disabled,
    })),
  };
}

/** Whether a `$refs` filter sets `key` (16 §5.1). */
function wants(filter: unknown, key: 'resolved' | 'adopted'): boolean {
  return typeof filter === 'object' && filter !== null && Reflect.get(filter, key) === true;
}
