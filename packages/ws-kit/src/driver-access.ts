import type { WireEvent } from '@kapsle/client';
import type { Address, DriverId, MessagingHandle } from '@kapsle/module-sdk';

import type { Subscription } from './subscription.js';

/** An extension's way to drivers, without the hooks (33 §7). */
export interface DriverAccess extends Pick<MessagingHandle, 'get' | 'set' | 'call'> {
  subscribe(address: Address, cb: (e: WireEvent) => void): Subscription;
  unsubscribe(sub: Subscription): void;
  onLink(cb: (driver: DriverId, up: boolean) => void): void;
}
