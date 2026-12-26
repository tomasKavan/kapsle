import { addressCovers } from './address-covers.js';
import type { WireEvent } from './wire-event.js';

interface Handler {
  readonly on: (e: WireEvent) => void;
  /** Addresses it has an event of, so that a late start does not repeat one. */
  readonly heard: Set<string>;
}

/** The handlers of one subscribed address. */
interface Subscribed {
  readonly handlers: Set<Handler>;
  /** The newest event of each covered address on this connection: the current values. */
  readonly current: Map<string, WireEvent>;
}

/** Who hears which event, on the client's side of `SUBSCRIBE` (33 §3.1). Not exported. */
export class ClientSubscriptions {
  readonly #byAddress = new Map<string, Subscribed>();

  get addresses(): Iterable<string> {
    return this.#byAddress.keys();
  }

  /**
   * @returns `isFirst` when the api does not have the address yet, and `remove`, which returns
   *   whether the last handler of the address left.
   */
  add(address: string, on: (e: WireEvent) => void): { isFirst: boolean; remove: () => boolean } {
    const known = this.#byAddress.get(address);
    const subscribed: Subscribed = known ?? { handlers: new Set(), current: new Map() };
    this.#byAddress.set(address, subscribed);
    const handler: Handler = { on, heard: new Set() };
    subscribed.handlers.add(handler);
    if (known !== undefined) this.#start(subscribed, handler);
    return {
      isFirst: known === undefined,
      remove: () => {
        if (!subscribed.handlers.delete(handler) || subscribed.handlers.size > 0) return false;
        return this.#byAddress.delete(address);
      },
    };
  }

  /** An event to every handler whose address covers it. */
  deliver(event: WireEvent): void {
    for (const [address, subscribed] of this.#byAddress) {
      if (addressCovers(address, event.address)) this.#hand(subscribed, event);
    }
  }

  /** A refused `SUBSCRIBE`, only to the handlers of that address. */
  refuse(address: string, event: WireEvent): void {
    const subscribed = this.#byAddress.get(address);
    if (subscribed !== undefined) this.#hand(subscribed, event);
  }

  /** The values of a lost connection are not current any more. */
  forget(): void {
    for (const { current, handlers } of this.#byAddress.values()) {
      current.clear();
      for (const handler of handlers) handler.heard.clear();
    }
  }

  #hand(subscribed: Subscribed, event: WireEvent): void {
    subscribed.current.set(event.address, event);
    for (const handler of subscribed.handlers) {
      handler.heard.add(event.address);
      handler.on(event);
    }
  }

  /** A handler that joins starts with the current values (33 §13.1), after `subscribe` returned. */
  #start(subscribed: Subscribed, handler: Handler): void {
    void Promise.resolve().then(() => {
      for (const [address, event] of subscribed.current) {
        if (!subscribed.handlers.has(handler)) return;
        if (!handler.heard.has(address)) handler.on(event);
      }
    });
  }
}
