import type { ApiAddress, Value } from '@kapsle/client';
import type {
  ApiId,
  DriverId,
  DriverKitIntrospection,
  KvClient,
  Logger,
  PluginRegistry,
} from '@kapsle/module-sdk';

import type { DriverAccess } from './driver-access.js';
import type { Session } from './session.js';

/**
 * What an extension is created with (33 §7). Its own {@link DriverAccess} is the api's view: what
 * clients see, without the hooks.
 */
export interface ExtensionContext extends DriverAccess {
  readonly api: {
    readonly id: ApiId;
    readonly publicUrl: string;
    /** The id of every extension in the api's list, in its order, this one included. */
    readonly extensions: readonly string[];
  };
  /** The api process's own (04 §6.2). */
  readonly plugins: PluginRegistry;
  /** Every relayed driver whose introspection has come, without what clients do not see. */
  introspection(): ReadonlyMap<DriverId, DriverKitIntrospection>;
  /** New or changed; `undefined` when the driver is not relayed any more. */
  onIntrospection(
    cb: (driver: DriverId, introspection: DriverKitIntrospection | undefined) => void,
  ): void;
  /**
   * One of the extension's `declaredLinks`, forbidden fields included.
   *
   * @throws Error for any other id
   */
  private(driverId: DriverId): DriverAccess;
  /** Keys land as `ext.<id>.<key>` in the api's kv namespace. */
  readonly kv: KvClient;
  /** To the sessions subscribed to one of its addresses, those `to` selects. */
  publish(address: ApiAddress, value: Value, to?: (s: Session) => boolean): void;
  readonly log: Logger;
}
