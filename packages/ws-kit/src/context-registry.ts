import type { ApiAddress, Value, WireEvent } from '@kapsle/client';
import {
  kvClient,
  parseAddress,
  type Address,
  type DriverId,
  type DriverKitIntrospection,
} from '@kapsle/module-sdk';

import type { DriverAccess } from './driver-access.js';
import type { ExtensionContext } from './extension-context.js';
import type { ExtensionContextsOptions } from './extension-contexts-options.js';
import type { ExtensionContexts } from './extension-contexts.js';
import { extensionKv } from './extension-kv.js';
import { extensionPrefix } from './extension-prefix.js';
import type { Gate } from './gate.js';
import type { HostedExtension } from './hosted-extension.js';
import { privateRequests } from './private-requests.js';
import { refusedCall, refusedResponse } from './refused-access.js';
import type { Session } from './session.js';
import type { Listener } from './subscription-hub.js';
import type { Subscription } from './subscription.js';
import { viewRequests } from './view-requests.js';
import type { WsExtensionDescriptor } from './ws-extension-descriptor.js';

/** What the contexts reach of their session host. */
export interface ContextHost {
  readonly gate: Gate;
  publish(address: ApiAddress, value: Value, to?: (s: Session) => boolean): void;
  listen(listener: Listener): () => void;
}

type Requests = Pick<DriverAccess, 'get' | 'set' | 'call'>;
type LinkCallback = (driver: DriverId, up: boolean) => void;
type IntrospectionCallback = (
  driver: DriverId,
  introspection: DriverKitIntrospection | undefined,
) => void;

interface Held {
  readonly listener: Listener;
  /** Absent until the session host is built. */
  leave?: () => void;
}

const NOT_READY = { kind: 'not-ready', detail: 'the api has not started' } as const;

/**
 * The contexts of one api, which its session host attaches to, tells what changes and stops. What
 * an extension subscribes or listens to before that waits for the host.
 */
export class ContextRegistry implements ExtensionContexts {
  private host: ContextHost | undefined;
  private stopped = false;
  private readonly subscriptions = new Map<Subscription, Held>();
  /** Those of the api's view. */
  private readonly linkCallbacks: LinkCallback[] = [];
  private readonly privateCallbacks: { driver: DriverId; cb: LinkCallback }[] = [];
  private readonly introspectionCallbacks: IntrospectionCallback[] = [];
  /** The last of each relayed driver, kept while it is down (33 §7). */
  private readonly introspections = new Map<DriverId, DriverKitIntrospection>();
  /** `up` of each driver in `$links`, as the callbacks know it. */
  private links = new Map<DriverId, boolean>();

  constructor(private readonly options: ExtensionContextsOptions) {}

  create<C>(id: string, descriptor: WsExtensionDescriptor<C>, config: C): HostedExtension {
    const declared = new Set(descriptor.declaredLinks?.(config).drivers ?? []);
    return { id, extension: descriptor.create(this.context(id, declared), config) };
  }

  attach(host: ContextHost): void {
    this.host = host;
    this.links = new Map(host.gate.links().map(({ driver, up }) => [driver, up]));
    for (const held of this.subscriptions.values()) held.leave = host.listen(held.listener);
  }

  /** Before the extensions' own `stop()` (33 §7); the host ends the subscriptions. */
  stop(): void {
    this.stopped = true;
    this.host = undefined;
    this.subscriptions.clear();
    this.linkCallbacks.length = 0;
    this.privateCallbacks.length = 0;
    this.introspectionCallbacks.length = 0;
  }

  /** The drivers of `$links` may have changed. */
  linksChanged(): void {
    const now = new Map(this.host?.gate.links().map(({ driver, up }) => [driver, up]));
    const before = this.links;
    this.links = now;
    for (const [driver, up] of now) {
      if (before.get(driver) === up) continue;
      for (const cb of this.linkCallbacks) {
        this.safely(() => {
          cb(driver, up);
        });
      }
    }
  }

  /** A link changed, for those who listen through a private link. */
  linkChanged(driver: DriverId, up: boolean): void {
    for (const own of this.privateCallbacks) {
      if (own.driver !== driver) continue;
      this.safely(() => {
        own.cb(driver, up);
      });
    }
  }

  /** `undefined`: the driver is not relayed any more. */
  introspected(driver: DriverId, introspection: DriverKitIntrospection | undefined): void {
    const before = this.introspections.get(driver);
    if (JSON.stringify(before) === JSON.stringify(introspection)) return;
    if (introspection === undefined) this.introspections.delete(driver);
    else this.introspections.set(driver, introspection);
    for (const cb of this.introspectionCallbacks) {
      this.safely(() => {
        cb(driver, introspection);
      });
    }
  }

  /** A callback of an extension that throws must not stop the others (02 §2.3). */
  private safely(run: () => void): void {
    try {
      run();
    } catch (error) {
      this.options.log.error('a callback of an extension failed', error);
    }
  }

  private subscribe(at: Address, own: boolean, cb: (e: WireEvent) => void): Subscription {
    const subscription: Subscription = { address: at };
    if (this.stopped) return subscription;
    const tell = (event: WireEvent): void => {
      this.safely(() => {
        cb(event);
      });
    };
    const held: Held = { listener: { address: at, private: own, tell } };
    this.subscriptions.set(subscription, held);
    if (this.host !== undefined) held.leave = this.host.listen(held.listener);
    return subscription;
  }

  private unsubscribe(subscription: Subscription): void {
    this.subscriptions.get(subscription)?.leave?.();
    this.subscriptions.delete(subscription);
  }

  /** The requests of the api's view, which need the gate of the host. */
  private view(): Requests {
    const requests = (): Requests | undefined =>
      this.host && viewRequests(this.host.gate, this.options.messaging);
    return {
      get: async (...args) => requests()?.get(...args) ?? refusedResponse(NOT_READY),
      set: async (...args) => requests()?.set(...args) ?? refusedResponse(NOT_READY),
      call: (...args) => requests()?.call(...args) ?? refusedCall(NOT_READY),
    };
  }

  private privateAccess(driver: DriverId): DriverAccess {
    return {
      ...privateRequests(driver, this.options.messaging),
      subscribe: (at, cb) => {
        if (parseAddress(at).driverId === driver) return this.subscribe(at, true, cb);
        queueMicrotask(() => {
          const error = { kind: 'unknown-address', detail: `nothing is at ${at}` } as const;
          this.safely(() => {
            cb({ address: at, error });
          });
        });
        return { address: at };
      },
      unsubscribe: (subscription) => {
        this.unsubscribe(subscription);
      },
      onLink: (cb) => {
        if (!this.stopped) this.privateCallbacks.push({ driver, cb });
      },
    };
  }

  private context(id: string, declared: ReadonlySet<DriverId>): ExtensionContext {
    const { apiId, publicUrl, messaging, plugins, log } = this.options;
    return {
      ...this.view(),
      api: {
        id: apiId,
        publicUrl,
        get extensions(): readonly string[] {
          throw new Error('NotImplemented: api.extensions');
        },
      },
      plugins,
      log,
      kv: extensionKv(kvClient(messaging), id),
      publish: (address, value, to) => {
        if (!address.startsWith(extensionPrefix(id))) {
          throw new Error(`extension '${id}' publishes on '${address}', which is not its own`);
        }
        this.host?.publish(address, value, to);
      },
      subscribe: (at, cb) => this.subscribe(at, false, cb),
      unsubscribe: (subscription) => {
        this.unsubscribe(subscription);
      },
      onLink: (cb) => {
        if (!this.stopped) this.linkCallbacks.push(cb);
      },
      introspection: () => new Map(this.introspections),
      onIntrospection: (cb) => {
        if (!this.stopped) this.introspectionCallbacks.push(cb);
      },
      private: (driver) => {
        if (!declared.has(driver)) {
          throw new Error(`extension '${id}' has no declared link '${driver}'`);
        }
        return this.privateAccess(driver);
      },
    };
  }
}
