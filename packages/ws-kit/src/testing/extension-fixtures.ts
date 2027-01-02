/** A session host with extensions that have a context, for the cases of 33 §13 (33 §7). */
import type { Limits, Value, WireEvent, WireResponse } from '@kapsle/client';
import {
  address,
  apiId,
  createKit,
  driverId,
  tail,
  type Address,
  type DriverId,
} from '@kapsle/module-sdk';
import { FakeKv, FakeLogger, FakePluginRegistry } from '@kapsle/module-sdk/testing';

import { createExtensionContexts } from '../create-extension-contexts.js';
import { createSessionHost } from '../create-session-host.js';
import type { ExtensionContext } from '../extension-context.js';
import type { WsExtensionDescriptor } from '../ws-extension-descriptor.js';
import type { WsExtension } from '../ws-extension.js';
import { asking, linkDrivers, type LinkSetup, type RelayRig } from './relay-fixtures.js';
import { drive, type Backpressure } from './session-host-fixtures.js';

const { Values } = createKit('device');

export const PUBLIC_URL = 'https://node.example:8401';

/** One entry of the api's list. */
export interface ExtensionSpec {
  readonly id: string;
  /** Its `declaredLinks`. */
  readonly declared?: readonly string[];
  /** Absent: an extension with no hooks. */
  readonly create?: (ctx: ExtensionContext) => WsExtension;
}

export interface ExtensionRigSetup {
  /** The links that only an extension declares, not `drivers:` (05 §4). */
  readonly privateLinks?: readonly string[];
  readonly limits?: Partial<Limits>;
  readonly backpressure?: Backpressure;
}

export interface ExtensionRig<K extends string> extends RelayRig<K> {
  readonly kv: FakeKv;
  readonly plugins: FakePluginRegistry;
  /** The context the extension `id` was created with. */
  context(id: string): ExtensionContext;
}

/** The descriptor of a fixture extension with no config. */
export function descriptor(
  create: (ctx: ExtensionContext) => WsExtension,
  declared: readonly string[] = [],
): WsExtensionDescriptor<object> {
  return {
    meta: { label: { en: 'Fixture' } },
    config: Values.struct({}),
    declaredLinks: () => ({ drivers: declared.map((id) => driverId(id)) }),
    create: (ctx) => create(ctx),
  };
}

/**
 * The host of the api `ws` over the fixture drivers and a `kv`, its extensions created in list
 * order.
 */
export function extensionRig<K extends string>(
  setups: Readonly<Record<K, LinkSetup>>,
  specs: readonly ExtensionSpec[],
  setup: ExtensionRigSetup = {},
): ExtensionRig<K> {
  const { clock, messaging, links } = linkDrivers(setups);
  const kv = new FakeKv();
  messaging.peer(driverId('kv'), { onRequest: (req) => kv.onRequest(req) });
  messaging.privateLinks(...(setup.privateLinks ?? []).map((id) => driverId(id)));
  const log = new FakeLogger();
  const plugins = new FakePluginRegistry();
  const contexts = createExtensionContexts({
    apiId: apiId('ws'),
    publicUrl: PUBLIC_URL,
    extensions: specs.map(({ id }) => id),
    messaging,
    plugins,
    clock,
    log,
  });
  const made = new Map<string, ExtensionContext>();
  const extensions = specs.map(({ id, declared, create = () => ({}) }) =>
    contexts.create(
      id,
      descriptor((ctx) => {
        made.set(id, ctx);
        return create(ctx);
      }, declared),
      {},
    ),
  );
  const host = createSessionHost({
    apiId: apiId('ws'),
    kapsleVersion: '1.2.3',
    messaging,
    extensions,
    contexts,
    ...(setup.limits === undefined ? {} : { limits: setup.limits }),
    ...setup.backpressure,
    clock,
    log,
  });
  const r = drive(host, clock, log);
  const context = (id: string): ExtensionContext => {
    const found = made.get(id);
    if (found === undefined) throw new Error(`the extension '${id}' was not created`);
    return found;
  };
  return { ...r, messaging, links, kv, plugins, context, ask: asking(r) };
}

/** The address of the tail `path` of the driver `id`. */
export function at(id: string, path: string): Address {
  return address(driverId(id), tail(path));
}

/** `'ok'`, or the kind of the error. */
export function outcome(res: { ok: true } | { ok: false; error: { kind: string } }): string {
  return res.ok ? 'ok' : res.error.kind;
}

/** The body of an ok response. */
export function body(res: { ok: true; body: Value } | { ok: false }): Value {
  if (!res.ok) throw new Error('the request failed');
  return res.body;
}

/** Keeps what a subscription of an extension got. */
export function listener(): { readonly got: WireEvent[]; readonly on: (e: WireEvent) => void } {
  const got: WireEvent[] = [];
  return { got, on: (e) => got.push(e) };
}

/** Keeps what an `onLink` got. */
export function linkListener(): {
  readonly got: (readonly [string, boolean])[];
  readonly on: (driver: DriverId, up: boolean) => void;
} {
  const got: (readonly [string, boolean])[] = [];
  return { got, on: (driver, up) => got.push([driver, up]) };
}

/** Whether one log entry holds `detail` and, when given, `ref`. */
export function logged(log: FakeLogger, detail: string, ref = ''): boolean {
  return log.entries.some(({ msg, fields, err }) => {
    const cause = err instanceof Error ? err.message : err;
    const text = JSON.stringify([msg, fields, cause]);
    return text.includes(ref) && text.includes(detail);
  });
}

/** The `ref` of an `internal-error` response (29 §8). */
export function refOf(res: WireResponse): string {
  if (res.ok || !('ref' in res.error) || typeof res.error.ref !== 'string') {
    throw new Error('not an internal-error with a ref');
  }
  return res.error.ref;
}
